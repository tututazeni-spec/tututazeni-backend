// src/health-safety/safety-policies/hs-policies.service.ts
// Aba 10.3 — Biblioteca de políticas e procedimentos com versões, ciclo de vida
// (rascunho → revisão → publicado → arquivado) e aceitação/leitura obrigatória por versão.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { HrStatus, HsPolicyStatus, HsSafetyPolicy, InstanceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { UploadsService } from '../../uploads/uploads.service';
import { ProcessStandardService } from '../../process-standard/process-standard.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT, HS_UPLOAD } from '../hs.constants';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  CreatePolicyDto,
  ListPoliciesQueryDto,
  NewPolicyVersionDto,
  UpdatePolicyDto,
} from './hs-policies.dto';

export const POLICY_VERSION_OWNER = 'HS_POLICY_VERSION';

/** A política aplica-se a este colaborador? Sem âmbito = toda a empresa. (puro; testável) */
export function policyApplies(
  p: Pick<HsSafetyPolicy, 'departmentIds' | 'positionIds'>,
  u: { departmentId: number | null; positionId: number | null },
): boolean {
  if (p.departmentIds.length === 0 && p.positionIds.length === 0) return true;
  if (u.departmentId !== null && p.departmentIds.includes(u.departmentId)) return true;
  return u.positionId !== null && p.positionIds.includes(u.positionId);
}

/** Transições do ciclo de vida. (puro; testável) */
export const POLICY_TRANSITIONS: Record<HsPolicyStatus, readonly HsPolicyStatus[]> = {
  DRAFT: ['IN_REVIEW', 'ARCHIVED'],
  IN_REVIEW: ['DRAFT', 'PUBLISHED', 'ARCHIVED'],
  PUBLISHED: ['IN_REVIEW', 'ARCHIVED'],
  ARCHIVED: ['DRAFT'],
};

@Injectable()
export class HsPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly uploads: UploadsService,
    private readonly processes: ProcessStandardService,
  ) {}

  private canManage(p: HsProfile): boolean {
    return p.isAdmin || p.isTechnician;
  }

  private canSeeAll(p: HsProfile): boolean {
    return p.isAdmin || p.isTechnician || p.isReader || p.isCommittee;
  }

  private async me(userId: number) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { departmentId: true, positionId: true },
    });
  }

  /** Última versão publicada de uma política. */
  private latestPublished(policyId: string) {
    return this.prisma.hsSafetyPolicyVersion.findFirst({
      where: { policyId, publishedAt: { not: null } },
      orderBy: { version: 'desc' },
    });
  }

  // ─── Biblioteca ────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, q: ListPoliciesQueryDto) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const seeAll = this.canSeeAll(p);
    const where: Prisma.HsSafetyPolicyWhereInput = {
      tenantId,
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(seeAll ? (q.status ? { status: q.status } : {}) : { status: HsPolicyStatus.PUBLISHED }),
    };
    const rows = await this.prisma.hsSafetyPolicy.findMany({
      where,
      orderBy: [{ status: 'asc' }, { title: 'asc' }],
    });
    let list = rows;
    let mine = new Set<string>();
    if (!seeAll) {
      const u = await this.me(user.id);
      list = rows.filter(r => u && policyApplies(r, u));
    }
    const acks = await this.prisma.hsPolicyAcknowledgement.findMany({
      where: { tenantId, userId: user.id, policyId: { in: list.map(r => r.id) } },
      select: { policyId: true, versionId: true },
    });
    mine = new Set(acks.map(a => a.versionId));
    const slice = list.slice(skip, skip + take);
    const latest = await Promise.all(slice.map(r => this.latestPublished(r.id)));
    const data = slice.map((r, i) => ({
      ...r,
      publishedVersion: latest[i]?.version ?? null,
      acknowledged: latest[i] ? mine.has(latest[i]!.id) : false,
    }));
    return buildPaginatedResponse(data, list.length, page, limit);
  }

  async findOne(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsSafetyPolicy.findFirst({
      where: { id, tenantId },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (!row) throw new NotFoundException('Política não encontrada.');
    if (!this.canSeeAll(p)) {
      const u = await this.me(user.id);
      if (row.status !== HsPolicyStatus.PUBLISHED || !u || !policyApplies(row, u)) {
        throw new NotFoundException('Política não encontrada.');
      }
      const v = row.versions.find(x => x.publishedAt !== null);
      const ack = v
        ? await this.prisma.hsPolicyAcknowledgement.findUnique({
            where: { versionId_userId: { versionId: v.id, userId: user.id } },
          })
        : null;
      return { ...row, versions: v ? [v] : [], acknowledged: Boolean(ack) };
    }
    return {
      ...row,
      acknowledged: undefined as boolean | undefined,
      approval: await this.approvalOf(row),
    };
  }

  /** Estado da aprovação no motor de Processos (só quando a política passou por lá). */
  private async approvalOf(
    row: Pick<HsSafetyPolicy, 'approvalInstanceId'>,
  ): Promise<{ instanceId: number; code: string | null; status: InstanceStatus } | null> {
    if (row.approvalInstanceId === null) return null;
    const inst = await this.prisma.processInstance.findUnique({
      where: { id: row.approvalInstanceId },
      select: { id: true, code: true, status: true },
    });
    return inst ? { instanceId: inst.id, code: inst.code, status: inst.status } : null;
  }

  async create(user: CurrentUserData, dto: CreatePolicyDto) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const dup = await this.prisma.hsSafetyPolicy.findUnique({
      where: { tenantId_code: { tenantId, code: dto.code } },
    });
    if (dup) throw new ConflictException('Já existe uma política com este código.');
    const { content, fileId, ...rest } = dto;
    const row = await this.prisma.hsSafetyPolicy.create({
      data: {
        tenantId,
        ...rest,
        departmentIds: dto.departmentIds ?? [],
        positionIds: dto.positionIds ?? [],
        createdById: user.id,
      },
    });
    const version = await this.addVersionRow(user, row.id, 1, content, fileId, 'Versão inicial');
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.POLICY, row.id, { code: row.code });
    return { ...row, versions: [version] };
  }

  private async addVersionRow(
    user: CurrentUserData,
    policyId: string,
    version: number,
    content: string,
    fileId: string | undefined,
    changeNote: string | undefined,
  ) {
    if (fileId) {
      await this.uploads.claim(fileId, user.id, {
        type: POLICY_VERSION_OWNER,
        id: `${policyId}:${version}`,
        purpose: HS_UPLOAD.POLICY,
      });
    }
    try {
      return await this.prisma.hsSafetyPolicyVersion.create({
        data: { policyId, version, content, fileId, changeNote, createdById: user.id },
      });
    } catch (e) {
      if (fileId) await this.uploads.release(fileId);
      throw e;
    }
  }

  async update(user: CurrentUserData, id: string, dto: UpdatePolicyDto) {
    this.access.assertManage(await this.access.profile(user));
    await this.mustFind(id);
    const row = await this.prisma.hsSafetyPolicy.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.POLICY, id, { changed: Object.keys(dto) });
    return row;
  }

  /** Nova versão (histórico): fica por publicar e a política volta a «em revisão» se estava publicada. */
  async newVersion(user: CurrentUserData, id: string, dto: NewPolicyVersionDto) {
    this.access.assertManage(await this.access.profile(user));
    const cur = await this.mustFind(id);
    const next = cur.currentVersion + 1;
    const version = await this.addVersionRow(
      user,
      id,
      next,
      dto.content,
      dto.fileId,
      dto.changeNote,
    );
    await this.prisma.hsSafetyPolicy.update({
      where: { id },
      data: { currentVersion: next },
    });
    await this.audit.log(user.id, 'NEW_VERSION', HS_AUDIT.POLICY, id, { version: next });
    return version;
  }

  async transition(user: CurrentUserData, id: string, to: HsPolicyStatus) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const cur = await this.mustFind(id);
    if (!POLICY_TRANSITIONS[cur.status].includes(to)) {
      throw new BadRequestException('Mudança de estado não permitida.');
    }
    // A aprovação/publicação é uma decisão de gestão (Admin/RH), não do técnico que redigiu.
    if (to === HsPolicyStatus.PUBLISHED && !p.isAdmin) {
      throw new ForbiddenException('A publicação exige a aprovação de Admin/RH.');
    }
    let approvalInstanceId: number | null | undefined;
    if (to === HsPolicyStatus.IN_REVIEW) {
      approvalInstanceId = await this.startApproval(user, cur);
    }
    if (to === HsPolicyStatus.PUBLISHED) {
      await this.assertApproved(cur);
    }
    if (to === HsPolicyStatus.DRAFT || to === HsPolicyStatus.ARCHIVED) {
      await this.cancelPendingApproval(user, cur);
    }
    if (to === HsPolicyStatus.PUBLISHED) {
      await this.prisma.hsSafetyPolicyVersion.updateMany({
        where: { policyId: id, version: cur.currentVersion, publishedAt: null },
        data: { publishedAt: new Date() },
      });
    }
    const row = await this.prisma.hsSafetyPolicy.update({
      where: { id },
      data: { status: to, ...(approvalInstanceId !== undefined ? { approvalInstanceId } : {}) },
    });
    await this.audit.log(user.id, 'TRANSITION', HS_AUDIT.POLICY, id, { from: cur.status, to });
    return row;
  }

  // ─── Aprovação pelo motor de Processos ─────────────────────────────────────

  /**
   * Ao submeter a revisão, abre a instância do modelo configurado em Configuração. Sem modelo
   * configurado mantém-se a aprovação direta por Admin/RH. Devolve o id da instância (ou undefined).
   */
  private async startApproval(
    user: CurrentUserData,
    pol: HsSafetyPolicy,
  ): Promise<number | undefined> {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    if (cfg.policyApprovalProcessId === null) return undefined;
    if (pol.approvalInstanceId !== null) {
      const live = await this.prisma.processInstance.findUnique({
        where: { id: pol.approvalInstanceId },
        select: { status: true },
      });
      if (live && (live.status === 'IN_PROGRESS' || live.status === 'ON_HOLD')) {
        return pol.approvalInstanceId;
      }
    }
    const inst = await this.processes.startInstance(
      cfg.policyApprovalProcessId,
      user.id,
      {
        title: `Aprovação da política ${pol.code} — ${pol.title}`,
        sourceModule: 'HEALTH_SAFETY',
        sourceEntityType: 'HsSafetyPolicy',
        sourceEntityId: `${pol.id}:${pol.currentVersion}`,
      },
      user,
    );
    return inst.id;
  }

  /** Com aprovação configurada, só se publica depois de o processo estar concluído. */
  private async assertApproved(pol: HsSafetyPolicy): Promise<void> {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    if (cfg.policyApprovalProcessId === null) return;
    const a = await this.approvalOf(pol);
    if (!a) {
      throw new BadRequestException(
        'Submeta primeiro a política a revisão: a aprovação é feita pelo módulo de Processos.',
      );
    }
    if (a.status !== 'COMPLETED') {
      throw new BadRequestException(
        `A aprovação ${a.code ?? `#${a.instanceId}`} ainda não está concluída (${a.status}).`,
      );
    }
  }

  /** Se a política sai da revisão sem ser publicada, cancela a aprovação em curso. */
  private async cancelPendingApproval(user: CurrentUserData, pol: HsSafetyPolicy): Promise<void> {
    if (pol.approvalInstanceId === null) return;
    const inst = await this.prisma.processInstance.findUnique({
      where: { id: pol.approvalInstanceId },
      select: { status: true },
    });
    if (inst && (inst.status === 'IN_PROGRESS' || inst.status === 'ON_HOLD')) {
      await this.processes
        .cancelInstance(pol.approvalInstanceId, user.id, 'A política saiu de revisão.')
        .catch((): undefined => undefined);
    }
  }

  async downloadVersionFile(user: CurrentUserData, id: string, version: number) {
    const detail = await this.findOne(user, id);
    const v = detail.versions.find(x => x.version === version);
    if (!v?.fileId) throw new NotFoundException('Sem anexo.');
    return this.uploads.readForOwner(v.fileId, {
      type: POLICY_VERSION_OWNER,
      id: `${id}:${version}`,
    });
  }

  // ─── Aceitação ─────────────────────────────────────────────────────────────

  async acknowledge(user: CurrentUserData, id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const policy = await this.prisma.hsSafetyPolicy.findFirst({
      where: { id, tenantId, status: HsPolicyStatus.PUBLISHED },
    });
    const u = await this.me(user.id);
    if (!policy || !u || !policyApplies(policy, u))
      throw new NotFoundException('Política não encontrada.');
    const v = await this.latestPublished(id);
    if (!v) throw new BadRequestException('Esta política ainda não tem uma versão publicada.');
    const existing = await this.prisma.hsPolicyAcknowledgement.findUnique({
      where: { versionId_userId: { versionId: v.id, userId: user.id } },
    });
    if (existing) return existing;
    const row = await this.prisma.hsPolicyAcknowledgement.create({
      data: { tenantId, policyId: id, versionId: v.id, userId: user.id },
    });
    await this.audit.log(user.id, 'ACKNOWLEDGE', HS_AUDIT.POLICY_ACK, row.id, {
      policyId: id,
      version: v.version,
    });
    return row;
  }

  /** O que tenho por ler e aceitar (inclui reaceitação de novas versões). */
  pendingForMe(user: CurrentUserData) {
    return this.pendingFor(user.id);
  }

  /** Políticas publicadas por ler e aceitar por um colaborador (também usado no checklist de integração). */
  async pendingFor(userId: number) {
    const tenantId = await this.settings.resolveTenantId();
    const u = await this.me(userId);
    if (!u) return [];
    const policies = await this.prisma.hsSafetyPolicy.findMany({
      where: { tenantId, status: HsPolicyStatus.PUBLISHED },
    });
    const out: { id: string; title: string; kind: string; version: number }[] = [];
    for (const pol of policies.filter(x => policyApplies(x, u))) {
      const v = await this.latestPublished(pol.id);
      if (!v) continue;
      const ack = await this.prisma.hsPolicyAcknowledgement.findUnique({
        where: { versionId_userId: { versionId: v.id, userId } },
      });
      if (!ack) out.push({ id: pol.id, title: pol.title, kind: pol.kind, version: v.version });
    }
    return out;
  }

  /** Quem leu e quem falta ler a versão publicada. */
  async acknowledgementReport(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    if (!(this.canManage(p) || p.isReader)) this.access.assertManage(p);
    const policy = await this.mustFind(id);
    const v = await this.latestPublished(id);
    if (!v) return { version: null, applicable: 0, acknowledged: 0, ratePct: null, missing: [] };
    const [users, acks] = await Promise.all([
      this.prisma.user.findMany({
        where: { hrStatus: HrStatus.ACTIVE },
        select: { id: true, fullName: true, departmentId: true, positionId: true },
      }),
      this.prisma.hsPolicyAcknowledgement.findMany({
        where: { versionId: v.id },
        select: { userId: true },
      }),
    ]);
    const done = new Set(acks.map(a => a.userId));
    const applicable = users.filter(x => policyApplies(policy, x));
    const missing = applicable.filter(x => !done.has(x.id));
    return {
      version: v.version,
      applicable: applicable.length,
      acknowledged: applicable.length - missing.length,
      ratePct:
        applicable.length === 0
          ? null
          : Math.round(((applicable.length - missing.length) / applicable.length) * 100),
      missing: missing.slice(0, 200).map(m => ({ userId: m.id, fullName: m.fullName })),
    };
  }

  /** Percentagem média de aceitação das políticas publicadas (para KPIs/indicadores). */
  async acceptanceRate(tenantId: string): Promise<{ active: number; ratePct: number | null }> {
    const policies = await this.prisma.hsSafetyPolicy.findMany({
      where: { tenantId, status: HsPolicyStatus.PUBLISHED },
    });
    if (policies.length === 0) return { active: 0, ratePct: null };
    const users = await this.prisma.user.findMany({
      where: { hrStatus: HrStatus.ACTIVE },
      select: { departmentId: true, positionId: true },
    });
    let applicable = 0;
    let done = 0;
    for (const pol of policies) {
      const v = await this.latestPublished(pol.id);
      if (!v) continue;
      const n = users.filter(x => policyApplies(pol, x)).length;
      const a = await this.prisma.hsPolicyAcknowledgement.count({ where: { versionId: v.id } });
      applicable += n;
      done += Math.min(a, n);
    }
    return {
      active: policies.length,
      ratePct: applicable === 0 ? null : Math.round((done / applicable) * 100),
    };
  }

  private async mustFind(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsSafetyPolicy.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Política não encontrada.');
    return row;
  }
}
