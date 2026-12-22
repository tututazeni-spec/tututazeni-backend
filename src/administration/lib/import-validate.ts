// src/administration/lib/import-validate.ts
// Validação PURA das linhas de importação (§20.10): sem BD. O serviço fornece o contexto
// (o que já existe) e recebe linhas normalizadas + erros por linha. Nunca grava.
import { isFormulaCell } from './csv';
import { createsCycle } from './hierarchy';
import type { TransferEntity } from '../adm.constants';

export interface ColumnSpec {
  key: string;
  required: boolean;
  label: string;
  example: string;
}

export const ENTITY_COLUMNS: Record<TransferEntity, readonly ColumnSpec[]> = {
  DEPARTMENTS: [
    { key: 'code', required: true, label: 'Código', example: 'RH' },
    { key: 'name', required: true, label: 'Nome', example: 'Recursos Humanos' },
    { key: 'acronym', required: false, label: 'Sigla', example: 'RH' },
    { key: 'parentcode', required: false, label: 'Código do departamento superior', example: '' },
    { key: 'costcenter', required: false, label: 'Centro de custo', example: 'CC-100' },
    { key: 'active', required: false, label: 'Ativo (sim/não)', example: 'sim' },
  ],
  UNITS: [
    { key: 'code', required: true, label: 'Código', example: 'BENG' },
    { key: 'name', required: true, label: 'Nome', example: 'Filial Benguela' },
    {
      key: 'type',
      required: false,
      label: 'Tipo (HEADQUARTERS, BRANCH, REMOTE, PROJECT)',
      example: 'BRANCH',
    },
    { key: 'parentcode', required: false, label: 'Código da unidade superior', example: '' },
    { key: 'province', required: false, label: 'Província', example: 'Benguela' },
    { key: 'city', required: false, label: 'Cidade', example: 'Benguela' },
    { key: 'country', required: false, label: 'País', example: 'Angola' },
    { key: 'address', required: false, label: 'Morada', example: '' },
    { key: 'phone', required: false, label: 'Telefone', example: '' },
    { key: 'email', required: false, label: 'E-mail', example: '' },
  ],
  FACILITIES: [
    { key: 'name', required: true, label: 'Nome', example: 'Escritório Central' },
    {
      key: 'type',
      required: false,
      label: 'Tipo (OFFICE, WAREHOUSE, FACTORY, TRAINING_ROOM, OTHER)',
      example: 'OFFICE',
    },
    { key: 'address', required: false, label: 'Morada', example: '' },
    { key: 'capacity', required: false, label: 'Capacidade', example: '120' },
    { key: 'latitude', required: false, label: 'Latitude', example: '-8.8383' },
    { key: 'longitude', required: false, label: 'Longitude', example: '13.2344' },
  ],
  USERS: [
    { key: 'fullname', required: true, label: 'Nome completo', example: 'Maria da Silva' },
    { key: 'email', required: true, label: 'E-mail', example: 'maria.silva@empresa.ao' },
    { key: 'employeenumber', required: false, label: 'Nº de funcionário', example: '1001' },
    { key: 'phone', required: false, label: 'Telefone', example: '' },
    {
      key: 'role',
      required: false,
      label: 'Perfil (por omissão COLABORADOR)',
      example: 'COLABORADOR',
    },
    { key: 'departmentcode', required: false, label: 'Código do departamento', example: 'RH' },
    { key: 'unitcode', required: false, label: 'Código da unidade', example: 'BENG' },
  ],
};

export interface RowError {
  line: number;
  field?: string;
  message: string;
}
export interface ValidRow {
  line: number;
  action: 'CREATE' | 'UPDATE' | 'SKIP';
  data: Record<string, string | number | boolean | null>;
}

/** Contexto fornecido pelo serviço (o que já existe na BD). */
export interface ImportContext {
  mode: 'SKIP' | 'UPDATE';
  /** Chaves existentes (código / nome / e-mail em minúsculas). */
  existing: ReadonlySet<string>;
  /** Para DEPARTMENTS/UNITS: código → código do pai atual. */
  parentOf?: ReadonlyMap<string, string | null>;
  /** UNITS: já existe uma sede ativa com este código (≠ o da linha)? */
  hqCode?: string | null;
  /** USERS: nomes de perfis, códigos de departamento/unidade e nº de funcionário existentes. */
  roles?: ReadonlySet<string>;
  departmentCodes?: ReadonlySet<string>;
  unitCodes?: ReadonlySet<string>;
  employeeNumbers?: ReadonlyMap<string, string>; // nº → e-mail do dono
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UNIT_TYPES = ['HEADQUARTERS', 'BRANCH', 'REMOTE', 'PROJECT'];
const FACILITY_TYPES = ['OFFICE', 'WAREHOUSE', 'FACTORY', 'TRAINING_ROOM', 'OTHER'];
const CODE = /^[A-Za-z0-9_-]{2,30}$/;

function parseBool(v: string): boolean | null {
  const s = v.trim().toLowerCase();
  if (['sim', 's', 'true', '1', 'yes', 'y'].includes(s)) return true;
  if (['nao', 'não', 'n', 'false', '0', 'no'].includes(s)) return false;
  return null;
}

export function validateRows(
  entity: TransferEntity,
  items: readonly Record<string, string>[],
  ctx: ImportContext,
): { rows: ValidRow[]; errors: RowError[] } {
  const rows: ValidRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  const keyField = entity === 'USERS' ? 'email' : entity === 'FACILITIES' ? 'name' : 'code';
  const parents = new Map(ctx.parentOf ?? []);
  const pending: { line: number; code: string; parent: string }[] = [];

  items.forEach((raw, idx) => {
    const line = idx + 2; // 1 = cabeçalho
    const errs: RowError[] = [];
    const err = (field: string, message: string) => errs.push({ line, field, message });

    // Injeção de fórmulas: nenhuma célula pode começar por =, +, -, @ (números com sinal passam).
    for (const [k, v] of Object.entries(raw)) {
      if (isFormulaCell(v)) err(k, 'Valor não permitido: não pode começar por =, +, - ou @.');
    }
    for (const col of ENTITY_COLUMNS[entity]) {
      if (col.required && !(raw[col.key] ?? '').trim())
        err(col.key, `«${col.label}» é obrigatório.`);
    }

    const data: ValidRow['data'] = {};
    const get = (k: string) => (raw[k] ?? '').trim();

    switch (entity) {
      case 'DEPARTMENTS': {
        if (get('code') && !CODE.test(get('code')))
          err('code', 'Código inválido (2 a 30 letras, números, - ou _).');
        data.code = get('code').toUpperCase();
        data.name = get('name');
        data.acronym = get('acronym') || null;
        data.costcenter = get('costcenter') || null;
        data.parentcode = get('parentcode').toUpperCase() || null;
        if (get('active')) {
          const b = parseBool(get('active'));
          if (b === null) err('active', 'Use sim ou não.');
          else data.active = b;
        }
        break;
      }
      case 'UNITS': {
        if (get('code') && !CODE.test(get('code')))
          err('code', 'Código inválido (2 a 30 letras, números, - ou _).');
        data.code = get('code').toUpperCase();
        data.name = get('name');
        const type = get('type').toUpperCase() || 'BRANCH';
        if (!UNIT_TYPES.includes(type))
          err('type', `Tipo inválido. Use: ${UNIT_TYPES.join(', ')}.`);
        data.type = type;
        if (type === 'HEADQUARTERS' && ctx.hqCode && ctx.hqCode !== data.code) {
          err('type', 'Já existe uma sede: só pode haver uma por empresa.');
        }
        if (get('email') && !EMAIL.test(get('email'))) err('email', 'E-mail inválido.');
        for (const f of ['province', 'city', 'country', 'address', 'phone', 'email'])
          data[f] = get(f) || null;
        data.parentcode = get('parentcode').toUpperCase() || null;
        break;
      }
      case 'FACILITIES': {
        data.name = get('name');
        const type = get('type').toUpperCase() || 'OFFICE';
        if (!FACILITY_TYPES.includes(type))
          err('type', `Tipo inválido. Use: ${FACILITY_TYPES.join(', ')}.`);
        data.type = type;
        data.address = get('address') || null;
        if (get('capacity')) {
          const n = Number(get('capacity'));
          if (!Number.isInteger(n) || n < 0)
            err('capacity', 'A capacidade tem de ser um número inteiro.');
          else data.capacity = n;
        }
        for (const [f, lim] of [
          ['latitude', 90],
          ['longitude', 180],
        ] as const) {
          if (get(f)) {
            const n = Number(get(f).replace(',', '.'));
            if (!Number.isFinite(n) || Math.abs(n) > lim)
              err(f, `${f === 'latitude' ? 'Latitude' : 'Longitude'} inválida.`);
            else data[f] = n;
          }
        }
        break;
      }
      case 'USERS': {
        data.fullname = get('fullname');
        data.email = get('email').toLowerCase();
        if (data.email && !EMAIL.test(String(data.email))) err('email', 'E-mail inválido.');
        data.employeenumber = get('employeenumber') || null;
        data.phone = get('phone') || null;
        const role = get('role').toUpperCase();
        if (role && !(ctx.roles ?? new Set()).has(role)) err('role', 'Perfil desconhecido.');
        data.role = role || null;
        const dep = get('departmentcode').toUpperCase();
        if (dep && !(ctx.departmentCodes ?? new Set()).has(dep))
          err('departmentcode', 'Departamento não encontrado.');
        data.departmentcode = dep || null;
        const unit = get('unitcode').toUpperCase();
        if (unit && !(ctx.unitCodes ?? new Set()).has(unit))
          err('unitcode', 'Unidade não encontrada.');
        data.unitcode = unit || null;
        const emp = data.employeenumber;
        const owner = emp ? ctx.employeeNumbers?.get(emp) : undefined;
        if (emp && owner && owner !== data.email)
          err('employeenumber', 'Este número de funcionário já pertence a outro utilizador.');
        break;
      }
    }

    const key = String(data[keyField] ?? '').toLowerCase();
    if (key) {
      if (seen.has(key)) err(keyField, 'Repetido no ficheiro.');
      seen.add(key);
    }
    if (
      (entity === 'DEPARTMENTS' || entity === 'UNITS') &&
      data.parentcode &&
      data.parentcode === data.code
    ) {
      err('parentcode', 'Não pode ser superior de si próprio.');
    }

    if (errs.length) {
      errors.push(...errs);
      return;
    }
    const exists = ctx.existing.has(key);
    const action: ValidRow['action'] = !exists
      ? 'CREATE'
      : ctx.mode === 'UPDATE'
        ? 'UPDATE'
        : 'SKIP';
    rows.push({ line, action, data });
    if ((entity === 'DEPARTMENTS' || entity === 'UNITS') && action !== 'SKIP' && data.parentcode) {
      pending.push({ line, code: String(data.code), parent: String(data.parentcode) });
    }
  });

  // Hierarquia: o pai tem de existir (na BD ou no ficheiro) e não pode haver ciclos.
  if (pending.length) {
    const known = new Set<string>([
      ...(ctx.parentOf?.keys() ?? []),
      ...rows.map(r => String(r.data.code)),
    ]);
    for (const p of pending) parents.set(p.code, p.parent);
    for (const p of pending) {
      let msg: string | null = null;
      if (!known.has(p.parent)) msg = `O superior «${p.parent}» não existe.`;
      else if (createsCycle(p.code, p.parent, x => parents.get(x as string) ?? null))
        msg = 'A hierarquia ficaria com um ciclo.';
      if (msg) {
        errors.push({ line: p.line, field: 'parentcode', message: msg });
        const i = rows.findIndex(r => r.line === p.line);
        if (i >= 0) rows.splice(i, 1);
      }
    }
  }
  errors.sort((a, b) => a.line - b.line);
  return { rows, errors };
}

/** Ficheiro de modelo (cabeçalho + 1 linha de exemplo) para descarregar. */
export function templateFor(entity: TransferEntity): { headers: string[]; example: string[] } {
  const cols = ENTITY_COLUMNS[entity];
  return { headers: cols.map(c => c.key), example: cols.map(c => c.example) };
}

/** Aplica o mapeamento coluna do ficheiro → coluna do modelo (sem mapeamento = nomes iguais). */
export function applyMapping(
  items: readonly Record<string, string>[],
  mapping?: Readonly<Record<string, string>>,
): Record<string, string>[] {
  if (!mapping || Object.keys(mapping).length === 0) return items.map(i => ({ ...i }));
  return items.map(i => {
    const o: Record<string, string> = {};
    for (const [from, to] of Object.entries(mapping))
      if (to) o[to.toLowerCase()] = i[from.toLowerCase()] ?? '';
    return o;
  });
}
