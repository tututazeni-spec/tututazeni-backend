// src/administration/custom-fields/adm-custom-fields.service.ts
// 20.8 Campos personalizados por entidade, sem alterar as tabelas existentes. A chave é imutável;
// o tipo só muda se não houver valores; campos sensíveis nunca vão para o Audit Trail (só o
// nome do campo) e só são devolvidos a quem gere.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ADM_AUDIT, CUSTOM_FIELD_ENTITIES, MAX_CUSTOM_FIELDS_PER_ENTITY } from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { AdmContextService } from '../adm-context.service';
import { CreateCustomFieldDto, UpdateCustomFieldDto } from '../adm.dto';

interface FieldDef {
  key: string;
  label: string;
  type: string;
  options: Prisma.JsonValue;
  required: boolean;
}

/** Valida e normaliza um valor segundo o tipo do campo. Devolve erro em texto ou o valor limpo. */
export function coerceFieldValue(
  def: FieldDef,
  raw: unknown,
): { value?: Prisma.InputJsonValue; error?: string } {
  switch (def.type) {
    case 'TEXT':
      return typeof raw === 'string' && raw.length <= 2000
        ? { value: raw.trim() }
        : { error: `«${def.label}» tem de ser texto (até 2000 caracteres).` };
    case 'NUMBER': {
      const n =
        typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
      return Number.isFinite(n) ? { value: n } : { error: `«${def.label}» tem de ser um número.` };
    }
    case 'DATE':
      return typeof raw === 'string' &&
        /^\d{4}-\d{2}-\d{2}/.test(raw) &&
        !Number.isNaN(Date.parse(raw))
        ? { value: raw.slice(0, 10) }
        : { error: `«${def.label}» tem de ser uma data válida.` };
    case 'BOOLEAN':
      return typeof raw === 'boolean'
        ? { value: raw }
        : { error: `«${def.label}» tem de ser sim ou não.` };
    case 'LIST': {
      const opts = Array.isArray(def.options) ? (def.options as unknown[]) : [];
      return typeof raw === 'string' && opts.includes(raw)
        ? { value: raw }
        : { error: `«${def.label}»: escolha uma das opções disponíveis.` };
    }
    default:
      return { error: `«${def.label}» tem um tipo desconhecido.` };
  }
}

@Injectable()
export class AdmCustomFieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly audit: AdmAuditService,
  ) {}

  async list(entity?: string, includeInactive = false) {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.read.admCustomFieldDefinition.findMany({
      where: {
        tenantId,
        ...(entity ? { entity } : {}),
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: [{ entity: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }],
    });
    return {
      data: rows,
      meta: { total: rows.length, limitPerEntity: MAX_CUSTOM_FIELDS_PER_ENTITY },
    };
  }

  async create(user: CurrentUserData, dto: CreateCustomFieldDto) {
    const tenantId = await this.ctx.tenantId();
    if (dto.type === 'LIST' && !(dto.options && dto.options.length)) {
      throw new BadRequestException('Um campo do tipo lista precisa de pelo menos uma opção.');
    }
    const count = await this.prisma.admCustomFieldDefinition.count({
      where: { tenantId, entity: dto.entity },
    });
    if (count >= MAX_CUSTOM_FIELDS_PER_ENTITY) {
      throw new ConflictException(
        `Limite de ${MAX_CUSTOM_FIELDS_PER_ENTITY} campos personalizados por entidade atingido.`,
      );
    }
    if (
      await this.prisma.admCustomFieldDefinition.findUnique({
        where: { tenantId_entity_key: { tenantId, entity: dto.entity, key: dto.key } },
      })
    ) {
      throw new ConflictException('Já existe um campo com este identificador nesta entidade.');
    }
    const created = await this.prisma.admCustomFieldDefinition.create({
      data: { ...dto, tenantId, options: dto.options },
    });
    await this.audit.log(user.id, 'ADM_CUSTOM_FIELD_CREATE', ADM_AUDIT.CUSTOM_FIELD, created.id, {
      entity: dto.entity,
      key: dto.key,
      type: dto.type,
      sensitive: !!dto.sensitive,
    });
    return created;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateCustomFieldDto) {
    const tenantId = await this.ctx.tenantId();
    const cur = await this.prisma.admCustomFieldDefinition.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Campo não encontrado.');
    if (dto.type && dto.type !== cur.type) {
      const values = await this.prisma.admCustomFieldValue.count({ where: { definitionId: id } });
      if (values > 0)
        throw new ConflictException(
          'O tipo não pode mudar: já existem valores guardados neste campo.',
        );
    }
    const nextType = dto.type ?? cur.type;
    if (nextType === 'LIST' && dto.options !== undefined && dto.options.length === 0) {
      throw new BadRequestException('Um campo do tipo lista precisa de pelo menos uma opção.');
    }
    const updated = await this.prisma.admCustomFieldDefinition.update({
      where: { id },
      data: { ...dto, options: dto.options },
    });
    await this.audit.log(user.id, 'ADM_CUSTOM_FIELD_UPDATE', ADM_AUDIT.CUSTOM_FIELD, id, {
      key: cur.key,
      changed: Object.keys(dto),
    });
    return updated;
  }

  /** Valores de uma entidade. Sensíveis só para quem gere. */
  async getValues(entity: string, entityId: string, canSeeSensitive: boolean) {
    this.assertEntity(entity);
    const tenantId = await this.ctx.tenantId();
    const defs = await this.prisma.read.admCustomFieldDefinition.findMany({
      where: { tenantId, entity, isActive: true, ...(canSeeSensitive ? {} : { sensitive: false }) },
      orderBy: { position: 'asc' },
    });
    const vals = await this.prisma.read.admCustomFieldValue.findMany({
      where: { tenantId, entityId, definitionId: { in: defs.map(d => d.id) } },
    });
    const byDef = new Map(vals.map(v => [v.definitionId, v.value]));
    return {
      fields: defs.map(d => ({
        id: d.id,
        key: d.key,
        label: d.label,
        type: d.type,
        options: d.options,
        required: d.required,
        sensitive: d.sensitive,
        value: byDef.get(d.id) ?? null,
      })),
    };
  }

  async setValues(
    user: CurrentUserData,
    entity: string,
    entityId: string,
    values: Record<string, unknown>,
  ) {
    this.assertEntity(entity);
    await this.assertEntityExists(entity, entityId);
    const tenantId = await this.ctx.tenantId();
    const defs = await this.prisma.admCustomFieldDefinition.findMany({
      where: { tenantId, entity, isActive: true },
    });
    const byKey = new Map(defs.map(d => [d.key, d]));
    const errors: string[] = [];
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    const touched: string[] = [];
    for (const [key, raw] of Object.entries(values)) {
      const def = byKey.get(key);
      if (!def) {
        errors.push(`O campo «${key}» não existe.`);
        continue;
      }
      if (raw === null || raw === '' || raw === undefined) {
        if (def.required) errors.push(`«${def.label}» é obrigatório.`);
        else
          ops.push(
            this.prisma.admCustomFieldValue.deleteMany({
              where: { definitionId: def.id, entityId },
            }),
          );
        touched.push(def.sensitive ? `${key} (sensível)` : key);
        continue;
      }
      const res = coerceFieldValue(def, raw);
      if (res.error !== undefined) {
        errors.push(res.error);
        continue;
      }
      ops.push(
        this.prisma.admCustomFieldValue.upsert({
          where: { definitionId_entityId: { definitionId: def.id, entityId } },
          update: { value: res.value },
          create: {
            tenantId,
            definitionId: def.id,
            entityId,
            value: res.value,
          },
        }),
      );
      touched.push(def.sensitive ? `${key} (sensível)` : key);
    }
    if (errors.length) throw new BadRequestException(`Há valores inválidos: ${errors.join(' ')}`);
    // Campos obrigatórios que ficariam sem valor numa 1.ª gravação não são verificados aqui:
    // o formulário do módulo de origem decide quando exigir (retrocompatibilidade).
    await this.prisma.$transaction(ops);
    // Nunca se registam os valores — só as chaves tocadas (sensíveis marcadas).
    await this.audit.log(
      user.id,
      'ADM_CUSTOM_FIELD_VALUES_SET',
      ADM_AUDIT.CUSTOM_FIELD_VALUE,
      `${entity}:${entityId}`,
      { fields: touched },
    );
    return this.getValues(entity, entityId, true);
  }

  private assertEntity(entity: string) {
    if (!(CUSTOM_FIELD_ENTITIES as readonly string[]).includes(entity))
      throw new BadRequestException('Entidade inválida.');
  }

  private async assertEntityExists(entity: string, entityId: string) {
    const id = Number(entityId);
    const numeric = Number.isInteger(id) && id > 0;
    let found = true;
    if (entity === 'USER') found = numeric && !!(await this.prisma.user.count({ where: { id } }));
    else if (entity === 'DEPARTMENT')
      found = numeric && !!(await this.prisma.department.count({ where: { id } }));
    else if (entity === 'UNIT')
      found = numeric && !!(await this.prisma.unit.count({ where: { id } }));
    else if (entity === 'COURSE')
      found = numeric && !!(await this.prisma.course.count({ where: { id } }));
    if (!found) throw new NotFoundException('O registo indicado não existe.');
  }
}
