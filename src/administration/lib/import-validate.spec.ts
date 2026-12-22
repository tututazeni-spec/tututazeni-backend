import { applyMapping, ImportContext, validateRows } from './import-validate';

const ctx = (over: Partial<ImportContext> = {}): ImportContext => ({
  mode: 'SKIP',
  existing: new Set(),
  ...over,
});

describe('import-validate', () => {
  it('cria linhas novas e ignora existentes em modo SKIP', () => {
    const r = validateRows(
      'DEPARTMENTS',
      [
        { code: 'RH', name: 'RH' },
        { code: 'TI', name: 'TI' },
      ],
      ctx({ existing: new Set(['ti']) }),
    );
    expect(r.errors).toEqual([]);
    expect(r.rows.map(x => x.action)).toEqual(['CREATE', 'SKIP']);
  });

  it('atualiza existentes em modo UPDATE', () => {
    const r = validateRows(
      'DEPARTMENTS',
      [{ code: 'TI', name: 'Tec' }],
      ctx({ mode: 'UPDATE', existing: new Set(['ti']) }),
    );
    expect(r.rows[0].action).toBe('UPDATE');
  });

  it('recusa fórmulas, obrigatórios em falta e repetidos no ficheiro', () => {
    const r = validateRows(
      'DEPARTMENTS',
      [
        { code: 'A1', name: '=cmd|calc' },
        { code: '', name: 'x' },
        { code: 'A2', name: 'a' },
        { code: 'a2', name: 'b' },
      ],
      ctx(),
    );
    const msgs = r.errors.map(e => `${e.line}:${e.field}`);
    expect(msgs).toContain('2:name');
    expect(msgs).toContain('3:code');
    expect(msgs).toContain('5:code');
    expect(r.rows).toHaveLength(1);
  });

  it('valida a hierarquia: pai inexistente e ciclo', () => {
    const r = validateRows(
      'DEPARTMENTS',
      [
        { code: 'AA', name: 'a', parentcode: 'BB' },
        { code: 'BB', name: 'b', parentcode: 'AA' },
        { code: 'CC', name: 'c', parentcode: 'NAO' },
      ],
      ctx(),
    );
    expect(r.errors.some(e => /ciclo/.test(e.message))).toBe(true);
    expect(r.errors.some(e => /não existe/.test(e.message))).toBe(true);
  });

  it('só permite uma sede', () => {
    const r = validateRows(
      'UNITS',
      [{ code: 'HQ2', name: 'Outra', type: 'HEADQUARTERS' }],
      ctx({ hqCode: 'HQ1' }),
    );
    expect(r.errors[0].field).toBe('type');
  });

  it('valida utilizadores: perfil, departamento e nº de funcionário alheio', () => {
    const c = ctx({
      roles: new Set(['COLABORADOR']),
      departmentCodes: new Set(['RH']),
      unitCodes: new Set(),
      employeeNumbers: new Map([['1001', 'outro@x.ao']]),
    });
    const r = validateRows(
      'USERS',
      [
        {
          fullname: 'Ana',
          email: 'ana@x.ao',
          role: 'ADMINX',
          departmentcode: 'FIN',
          employeenumber: '1001',
        },
        { fullname: 'Rui', email: 'rui@x.ao', role: 'colaborador', departmentcode: 'rh' },
      ],
      c,
    );
    expect(r.errors.map(e => e.field).sort()).toEqual(['departmentcode', 'employeenumber', 'role']);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].data.email).toBe('rui@x.ao');
  });

  it('aplica o mapeamento de colunas', () => {
    expect(applyMapping([{ codigo: 'RH', nome: 'RH' }], { codigo: 'code', nome: 'name' })).toEqual([
      { code: 'RH', name: 'RH' },
    ]);
    expect(applyMapping([{ a: '1' }])).toEqual([{ a: '1' }]);
  });
});
