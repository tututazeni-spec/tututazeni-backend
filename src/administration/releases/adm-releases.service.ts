// src/administration/releases/adm-releases.service.ts
// 20.11 Versões da plataforma, janelas de manutenção, versão mínima da app móvel e feature flags
// com lançamento gradual. Uma versão revertida nunca é apagada. Só Super Admin escreve.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ADM_AUDIT } from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { AdmContextService } from '../adm-context.service';
import { CreateReleaseDto, FeatureFlagDto, UpdateReleaseDto } from '../adm.dto';
import { compareSemver } from '../lib/semver';

/** Bucket estável 0-99 por (chave, empresa) para o lançamento gradual. */
export function rolloutBucket(key: string, scope: string): number {
  return createHash('sha256').update(`${key}:${scope}`).digest().readUInt16BE(0) % 100;
}

interface FlagRow {
  tenantId: string;
  enabled: boolean;
  rollout: number | null;
}

/** empresa → global → desligada; respeita o lançamento gradual. Lógica pura. */
export function evaluateFlag(rows: readonly FlagRow[], key: string, tenantId: string): boolean {
  const f = rows.find(r => r.tenantId === tenantId) ?? rows.find(r => r.tenantId === '');
  if (!f?.enabled) return false;
  if (f.rollout === null || f.rollout >= 100) return true;
  return rolloutBucket(key, tenantId) < f.rollout;
}

@Injectable()
export class AdmReleasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly audit: AdmAuditService,
  ) {}

  async list() {
    const rows = await this.prisma.read.admRelease.findMany();
    rows.sort((a, b) => compareSemver(b.version, a.version));
    const current = rows.find(r => r.status === 'PUBLISHED' && r.channel === 'STABLE') ?? null;
    return { data: rows, current: current?.version ?? null };
  }

  async create(user: CurrentUserData, dto: CreateReleaseDto) {
    this.ctx.assertSuperAdmin(user);
    if (await this.prisma.admRelease.findUnique({ where: { version: dto.version } })) {
      throw new ConflictException('Esta versão já existe.');
    }
    this.assertWindow(dto.maintenanceStart, dto.maintenanceEnd);
    const r = await this.prisma.admRelease.create({
      data: {
        version: dto.version,
        channel: dto.channel ?? 'STABLE',
        notes: dto.notes as Prisma.InputJsonValue,
        minAppVersion: dto.minAppVersion,
        maintenanceStart: dto.maintenanceStart ? new Date(dto.maintenanceStart) : undefined,
        maintenanceEnd: dto.maintenanceEnd ? new Date(dto.maintenanceEnd) : undefined,
      },
    });
    await this.audit.log(user.id, 'ADM_RELEASE_CREATE', ADM_AUDIT.RELEASE, r.id, {
      version: r.version,
      channel: r.channel,
    });
    return r;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateReleaseDto) {
    this.ctx.assertSuperAdmin(user);
    const cur = await this.mustGet(id);
    const start =
      dto.maintenanceStart === undefined
        ? cur.maintenanceStart?.toISOString()
        : (dto.maintenanceStart ?? undefined);
    const end =
      dto.maintenanceEnd === undefined
        ? cur.maintenanceEnd?.toISOString()
        : (dto.maintenanceEnd ?? undefined);
    this.assertWindow(start, end);
    const r = await this.prisma.admRelease.update({
      where: { id },
      data: {
        notes: dto.notes as Prisma.InputJsonValue | undefined,
        minAppVersion: dto.minAppVersion,
        ...(dto.maintenanceStart !== undefined
          ? { maintenanceStart: dto.maintenanceStart ? new Date(dto.maintenanceStart) : null }
          : {}),
        ...(dto.maintenanceEnd !== undefined
          ? { maintenanceEnd: dto.maintenanceEnd ? new Date(dto.maintenanceEnd) : null }
          : {}),
      },
    });
    await this.audit.log(user.id, 'ADM_RELEASE_UPDATE', ADM_AUDIT.RELEASE, id, {
      version: cur.version,
      changed: Object.keys(dto),
    });
    return r;
  }

  async publish(user: CurrentUserData, id: string) {
    this.ctx.assertSuperAdmin(user);
    const cur = await this.mustGet(id);
    if (cur.status === 'PUBLISHED') throw new ConflictException('A versão já está publicada.');
    const r = await this.prisma.admRelease.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    await this.audit.log(user.id, 'ADM_RELEASE_PUBLISH', ADM_AUDIT.RELEASE, id, {
      version: cur.version,
    });
    return r;
  }

  /** Marca como revertida sem apagar. */
  async revert(user: CurrentUserData, id: string) {
    this.ctx.assertSuperAdmin(user);
    const cur = await this.mustGet(id);
    if (cur.status !== 'PUBLISHED')
      throw new ConflictException('Só uma versão publicada pode ser revertida.');
    const r = await this.prisma.admRelease.update({ where: { id }, data: { status: 'REVERTED' } });
    await this.audit.log(user.id, 'ADM_RELEASE_REVERT', ADM_AUDIT.RELEASE, id, {
      version: cur.version,
    });
    return r;
  }

  /** Endpoint público da app móvel: versão atual, mínima exigida e manutenção em curso/agendada. */
  async versionCheck(appVersion?: string) {
    const rows = await this.prisma.read.admRelease.findMany({
      where: { status: 'PUBLISHED', channel: 'STABLE' },
    });
    rows.sort((a, b) => compareSemver(b.version, a.version));
    const latest = rows[0] ?? null;
    const minimum =
      rows
        .map(r => r.minAppVersion)
        .filter((v): v is string => !!v)
        .sort(compareSemver)
        .pop() ?? null;
    const now = new Date();
    const maint = await this.prisma.read.admRelease.findFirst({
      where: { maintenanceEnd: { gte: now }, maintenanceStart: { not: null } },
      orderBy: { maintenanceStart: 'asc' },
      select: { maintenanceStart: true, maintenanceEnd: true },
    });
    const forceUpdate = !!(appVersion && minimum && compareSemver(appVersion, minimum) < 0);
    return {
      latestVersion: latest?.version ?? null,
      minAppVersion: minimum,
      forceUpdate,
      maintenance: maint
        ? {
            start: maint.maintenanceStart,
            end: maint.maintenanceEnd,
            active: !!maint.maintenanceStart && maint.maintenanceStart <= now,
          }
        : null,
    };
  }

  // ── Feature flags ───────────────────────────────────────────────────────
  async flags() {
    const rows = await this.prisma.read.admFeatureFlag.findMany({
      orderBy: [{ key: 'asc' }, { tenantId: 'asc' }],
    });
    return { data: rows.map(r => ({ ...r, scope: r.tenantId === '' ? 'GLOBAL' : 'COMPANY' })) };
  }

  async setFlag(user: CurrentUserData, dto: FeatureFlagDto) {
    this.ctx.assertSuperAdmin(user);
    const tenantId = dto.tenantId ?? '';
    if (tenantId && !(await this.prisma.tenantConfig.count({ where: { id: tenantId } }))) {
      throw new BadRequestException('A empresa indicada não existe.');
    }
    const before = await this.prisma.admFeatureFlag.findUnique({
      where: { key_tenantId: { key: dto.key, tenantId } },
    });
    const flag = await this.prisma.admFeatureFlag.upsert({
      where: { key_tenantId: { key: dto.key, tenantId } },
      update: { enabled: dto.enabled, rollout: dto.rollout ?? null },
      create: { key: dto.key, tenantId, enabled: dto.enabled, rollout: dto.rollout ?? null },
    });
    await this.audit.log(
      user.id,
      'ADM_FEATURE_FLAG_SET',
      ADM_AUDIT.FEATURE_FLAG,
      `${dto.key}@${tenantId || 'global'}`,
      {
        before: before ? { enabled: before.enabled, rollout: before.rollout } : null,
        after: { enabled: flag.enabled, rollout: flag.rollout },
      },
    );
    return flag;
  }

  async removeFlag(user: CurrentUserData, id: string) {
    this.ctx.assertSuperAdmin(user);
    const f = await this.prisma.admFeatureFlag.findUnique({ where: { id } });
    if (!f) throw new NotFoundException('Flag não encontrada.');
    await this.prisma.admFeatureFlag.delete({ where: { id } });
    await this.audit.log(
      user.id,
      'ADM_FEATURE_FLAG_DELETE',
      ADM_AUDIT.FEATURE_FLAG,
      `${f.key}@${f.tenantId || 'global'}`,
    );
    return { ok: true };
  }

  /** Avalia uma flag para uma empresa: empresa → global → desligada; respeita o lançamento gradual. */
  async isEnabled(key: string, tenantId: string): Promise<boolean> {
    const rows = await this.prisma.read.admFeatureFlag.findMany({
      where: { key, tenantId: { in: [tenantId, ''] } },
    });
    return evaluateFlag(rows, key, tenantId);
  }

  /** Para o FeatureFlagGuard (ADM_FEATURE_FLAG_RESOLVER): a empresa de trabalho do pedido. */
  async isEnabledHere(key: string): Promise<boolean> {
    return this.isEnabled(key, await this.ctx.tenantId());
  }

  /** Todas as flags avaliadas para a empresa do pedido — o que o frontend e a app móvel consultam. */
  async enabledFlags(): Promise<Record<string, boolean>> {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.read.admFeatureFlag.findMany({
      where: { tenantId: { in: [tenantId, ''] } },
    });
    const out: Record<string, boolean> = {};
    for (const key of new Set(rows.map(r => r.key))) {
      out[key] = evaluateFlag(
        rows.filter(r => r.key === key),
        key,
        tenantId,
      );
    }
    return out;
  }

  private assertWindow(start?: string, end?: string) {
    if (!start && !end) return;
    if (!start || !end)
      throw new BadRequestException('A janela de manutenção precisa de início e fim.');
    if (new Date(end) <= new Date(start))
      throw new BadRequestException('O fim da manutenção tem de ser depois do início.');
  }

  private async mustGet(id: string) {
    const r = await this.prisma.admRelease.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Versão não encontrada.');
    return r;
  }
}
