// src/health-safety/settings/hs-settings.service.ts
// Definições por tenant: periodicidades, prazos, escalas, metas e entidades a notificar ficam em
// configuração, nunca no código (spec 0.3 ponto 8). Também gere equipa SST, prestadores e entidades.
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { HsSettings, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveDefaultTenantId } from '../../common/helpers/tenant.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT } from '../hs.constants';
import {
  CreateNotifiableEntityDto,
  CreateProviderDto,
  CreateStaffDto,
  UpdateHsSettingsDto,
  UpdateNotifiableEntityDto,
  UpdateProviderDto,
} from './hs-settings.dto';

@Injectable()
export class HsSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: HsAuditService,
  ) {}

  resolveTenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }

  /** Sem `upsert`: leituras paralelas na 1.ª vez causavam P2002 (mesmo padrão dos módulos 11/17). */
  async get(tenantId?: string): Promise<HsSettings> {
    const id = tenantId ?? (await this.resolveTenantId());
    const existing = await this.prisma.hsSettings.findUnique({ where: { tenantId: id } });
    if (existing) return existing;
    try {
      return await this.prisma.hsSettings.create({ data: { tenantId: id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.prisma.hsSettings.findUniqueOrThrow({ where: { tenantId: id } });
      }
      throw e;
    }
  }

  async update(user: CurrentUserData, dto: UpdateHsSettingsDto): Promise<HsSettings> {
    const tenantId = await this.resolveTenantId();
    const before = await this.get(tenantId);
    const { kpiTargets, ...rest } = dto;
    const data: Prisma.HsSettingsUpdateInput = {
      ...rest,
      ...(kpiTargets !== undefined ? { kpiTargets: kpiTargets as Prisma.InputJsonValue } : {}),
    };
    const after = await this.prisma.hsSettings.update({ where: { tenantId }, data });
    const changed = Object.keys(dto);
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.SETTINGS, after.id, {
      changed,
      before: Object.fromEntries(changed.map(k => [k, before[k as keyof HsSettings]])),
      after: Object.fromEntries(changed.map(k => [k, after[k as keyof HsSettings]])),
    });
    return after;
  }

  // ─── Equipa SST ────────────────────────────────────────────────────────────
  async listStaff() {
    const tenantId = await this.resolveTenantId();
    const rows = await this.prisma.hsStaff.findMany({
      where: { tenantId },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map(r => r.userId) } },
      select: { id: true, fullName: true },
    });
    const name = new Map(users.map(u => [u.id, u.fullName]));
    return rows.map(r => ({ ...r, userName: name.get(r.userId) ?? '—' }));
  }

  async addStaff(user: CurrentUserData, dto: CreateStaffDto) {
    const tenantId = await this.resolveTenantId();
    const target = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('Utilizador não encontrado.');
    const existing = await this.prisma.hsStaff.findUnique({
      where: { tenantId_userId_role: { tenantId, userId: dto.userId, role: dto.role } },
    });
    if (existing?.isActive) throw new ConflictException('Esta pessoa já tem esta função.');
    const row = existing
      ? await this.prisma.hsStaff.update({
          where: { id: existing.id },
          data: { isActive: true, licenceNo: dto.licenceNo ?? existing.licenceNo },
        })
      : await this.prisma.hsStaff.create({
          data: { tenantId, ...dto, createdById: user.id },
        });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.STAFF, row.id, {
      userId: dto.userId,
      role: dto.role,
    });
    return row;
  }

  async removeStaff(user: CurrentUserData, id: string) {
    const tenantId = await this.resolveTenantId();
    const row = await this.prisma.hsStaff.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Função não encontrada.');
    const out = await this.prisma.hsStaff.update({ where: { id }, data: { isActive: false } });
    await this.audit.log(user.id, 'DELETE', HS_AUDIT.STAFF, id, {
      userId: row.userId,
      role: row.role,
    });
    return out;
  }

  // ─── Prestadores externos ──────────────────────────────────────────────────
  async listProviders() {
    const tenantId = await this.resolveTenantId();
    return this.prisma.hsProvider.findMany({ where: { tenantId }, orderBy: { name: 'asc' } });
  }

  async createProvider(user: CurrentUserData, dto: CreateProviderDto) {
    const tenantId = await this.resolveTenantId();
    const row = await this.prisma.hsProvider.create({ data: { tenantId, ...dto } });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.PROVIDER, row.id, { name: row.name });
    return row;
  }

  async updateProvider(user: CurrentUserData, id: string, dto: UpdateProviderDto) {
    const tenantId = await this.resolveTenantId();
    const found = await this.prisma.hsProvider.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Prestador não encontrado.');
    const row = await this.prisma.hsProvider.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.PROVIDER, id, { changed: Object.keys(dto) });
    return row;
  }

  // ─── Entidades a notificar (seguro/INSS/autoridades) ───────────────────────
  async listEntities(includeInactive = false) {
    const tenantId = await this.resolveTenantId();
    return this.prisma.hsNotifiableEntity.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: { name: 'asc' },
    });
  }

  async createEntity(user: CurrentUserData, dto: CreateNotifiableEntityDto) {
    const tenantId = await this.resolveTenantId();
    const row = await this.prisma.hsNotifiableEntity.create({
      data: { tenantId, ...dto, incidentKinds: dto.incidentKinds ?? [] },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.NOTIFIABLE_ENTITY, row.id, { name: row.name });
    return row;
  }

  async updateEntity(user: CurrentUserData, id: string, dto: UpdateNotifiableEntityDto) {
    const tenantId = await this.resolveTenantId();
    const found = await this.prisma.hsNotifiableEntity.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Entidade não encontrada.');
    const row = await this.prisma.hsNotifiableEntity.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.NOTIFIABLE_ENTITY, id, {
      changed: Object.keys(dto),
    });
    return row;
  }
}
