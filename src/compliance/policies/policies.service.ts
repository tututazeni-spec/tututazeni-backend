// src/compliance/policies/policies.service.ts
// Aba 17.2 — Gestão de políticas: RASCUNHO → REVISÃO → PUBLICADA → ARQUIVADA, com versões
// imutáveis depois de publicadas e novo aceite a cada versão publicada.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CompliancePolicy,
  CompliancePolicyStatus,
  CompliancePolicyVersionStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';
import { ComplianceAuditService } from '../compliance-audit.service';
import { assertCanWrite, pageParams } from '../compliance-access';
import { COMPLIANCE_AUDIT } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import {
  AcceptancesQueryDto,
  CreatePolicyDto,
  CreateVersionDto,
  PolicyQueryDto,
  UpdatePolicyDto,
  UpdateVersionDto,
} from './policies.dto';

const NOTIFY_CHUNK = 1000;

type Audience = Pick<CompliancePolicy, 'audienceDepartmentIds' | 'audienceRoles'>;

/** Utilizadores abrangidos: departamentos OU perfis indicados; vazio nos dois = todos os activos. */
export function audienceWhere(a: Audience): Prisma.UserWhereInput {
  const or: Prisma.UserWhereInput[] = [];
  if (a.audienceDepartmentIds.length) or.push({ departmentId: { in: a.audienceDepartmentIds } });
  if (a.audienceRoles.length) or.push({ role: { name: { in: a.audienceRoles } } });
  return {
    active: true,
    // O instrutor externo é convidado por tempo limitado: não é colaborador.
    NOT: { role: { name: Role.INSTRUCTOR_EXTERNO } },
    ...(or.length ? { OR: or } : {}),
  };
}

/** Estado da política a partir das versões: arquivada > publicada > estado da última versão. */
export function derivePolicyStatus(
  archived: boolean,
  versions: { version: number; status: CompliancePolicyVersionStatus }[],
): CompliancePolicyStatus {
  if (archived) return 'ARCHIVED';
  if (versions.some(v => v.status === 'PUBLISHED')) return 'PUBLISHED';
  const latest = [...versions].sort((a, b) => b.version - a.version)[0];
  return latest?.status === 'IN_REVIEW' ? 'IN_REVIEW' : 'DRAFT';
}

@Injectable()
export class PoliciesService {
  private readonly logger = new Logger(PoliciesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─── Gestão (RH/Admin/Auditor leitura) ───────────────────────────────────

  async list(query: PolicyQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.CompliancePolicyWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
    if (query.q) where.title = { contains: query.q, mode: 'insensitive' };

    const [rows, total] = await Promise.all([
      this.prisma.compliancePolicy.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
        include: {
          versions: { select: { id: true, version: true, status: true, publishedAt: true } },
        },
      }),
      this.prisma.compliancePolicy.count({ where }),
    ]);

    const data = await Promise.all(
      rows.map(async p => {
        const published = p.versions.find(v => v.status === 'PUBLISHED');
        const coverage = published ? await this.coverage(p, published.id) : null;
        return { ...p, coverage };
      }),
    );
    return buildPaginatedResponse(data, total, page, limit);
  }

  async findOne(id: string) {
    const p = await this.get(id);
    const full = await this.prisma.compliancePolicy.findUniqueOrThrow({
      where: { id: p.id },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    const published = full.versions.find(v => v.status === 'PUBLISHED');
    return { ...full, coverage: published ? await this.coverage(full, published.id) : null };
  }

  async create(user: CurrentUserData, dto: CreatePolicyDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    const { content, fileUrl, ...rest } = dto;
    const row = await this.prisma.compliancePolicy.create({
      data: {
        ...rest,
        tenantId,
        createdById: user.id,
        versions: {
          create: {
            tenantId,
            version: 1,
            content,
            fileUrl: fileUrl ?? null,
            createdById: user.id,
          },
        },
      },
      include: { versions: true },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.POLICY, row.id, {
      title: row.title,
      category: row.category,
    });
    return row;
  }

  async update(user: CurrentUserData, id: string, dto: UpdatePolicyDto) {
    assertCanWrite(user);
    const p = await this.get(id);
    if (p.status === 'ARCHIVED')
      throw new ConflictException('Restaure a política antes de a editar.');
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    const row = await this.prisma.compliancePolicy.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.POLICY, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  async remove(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const p = await this.get(id);
    const published = await this.prisma.compliancePolicyVersion.count({
      where: { policyId: id, status: { in: ['PUBLISHED', 'SUPERSEDED'] } },
    });
    if (published > 0) {
      throw new ConflictException(
        'Uma política que já foi publicada não se elimina (há aceites como prova): arquive-a.',
      );
    }
    await this.prisma.compliancePolicy.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', COMPLIANCE_AUDIT.POLICY, id, { title: p.title });
    return { deleted: true };
  }

  // ─── Versões ─────────────────────────────────────────────────────────────

  async createVersion(user: CurrentUserData, id: string, dto: CreateVersionDto) {
    assertCanWrite(user);
    const p = await this.get(id);
    if (p.status === 'ARCHIVED') throw new ConflictException('A política está arquivada.');
    const open = await this.prisma.compliancePolicyVersion.findFirst({
      where: { policyId: id, status: { in: ['DRAFT', 'IN_REVIEW'] } },
      select: { version: true },
    });
    if (open) {
      throw new ConflictException(
        `A versão ${open.version} ainda não foi publicada; publique-a ou edite-a em vez de criar outra.`,
      );
    }
    const last = await this.prisma.compliancePolicyVersion.aggregate({
      where: { policyId: id },
      _max: { version: true },
    });
    try {
      const row = await this.prisma.compliancePolicyVersion.create({
        data: {
          tenantId: p.tenantId,
          policyId: id,
          version: (last._max.version ?? 0) + 1,
          content: dto.content,
          changeNote: dto.changeNote ?? null,
          fileUrl: dto.fileUrl ?? null,
          createdById: user.id,
        },
      });
      await this.syncStatus(id);
      await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.POLICY_VERSION, row.id, {
        policyId: id,
        version: row.version,
      });
      return row;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Outra versão foi criada em simultâneo; tente de novo.');
      }
      throw e;
    }
  }

  async updateVersion(user: CurrentUserData, id: string, version: number, dto: UpdateVersionDto) {
    assertCanWrite(user);
    const v = await this.getVersion(id, version);
    if (v.status !== 'DRAFT') {
      throw new ConflictException(
        v.status === 'IN_REVIEW'
          ? 'A versão está em revisão: devolva-a a rascunho para a editar.'
          : 'Uma versão publicada é imutável: crie uma nova versão.',
      );
    }
    const row = await this.prisma.compliancePolicyVersion.update({
      where: { id: v.id },
      data: dto,
    });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.POLICY_VERSION, v.id, {
      policyId: id,
      version,
      changed: Object.keys(dto),
    });
    return row;
  }

  async submitForReview(user: CurrentUserData, id: string, version: number) {
    return this.transition(user, id, version, 'DRAFT', 'IN_REVIEW', 'SUBMIT_REVIEW');
  }

  async returnToDraft(user: CurrentUserData, id: string, version: number) {
    return this.transition(user, id, version, 'IN_REVIEW', 'DRAFT', 'RETURN_TO_DRAFT');
  }

  async publish(user: CurrentUserData, id: string, version?: number) {
    assertCanWrite(user);
    const p = await this.get(id);
    if (p.status === 'ARCHIVED') throw new ConflictException('A política está arquivada.');
    const target = version
      ? await this.getVersion(id, version)
      : await this.prisma.compliancePolicyVersion.findFirst({
          where: { policyId: id, status: 'IN_REVIEW' },
          orderBy: { version: 'desc' },
        });
    if (!target) throw new BadRequestException('Não há nenhuma versão em revisão para publicar.');
    if (target.status !== 'IN_REVIEW') {
      throw new ConflictException('Só uma versão em revisão pode ser publicada.');
    }

    await this.prisma.$transaction(async tx => {
      await tx.compliancePolicyVersion.updateMany({
        where: { policyId: id, status: 'PUBLISHED' },
        data: { status: 'SUPERSEDED' },
      });
      await tx.compliancePolicyVersion.update({
        where: { id: target.id },
        data: { status: 'PUBLISHED', publishedAt: new Date(), publishedById: user.id },
      });
      await tx.compliancePolicy.update({
        where: { id },
        data: { status: 'PUBLISHED', publishedVersion: target.version },
      });
    });
    await this.audit.log(user.id, 'PUBLISH', COMPLIANCE_AUDIT.POLICY_VERSION, target.id, {
      policyId: id,
      version: target.version,
      title: p.title,
    });
    if (p.requiresAcceptance)
      await this.notifyAudience(
        p,
        `A política «${p.title}» tem uma nova versão para ler e aceitar.`,
      );
    return this.findOne(id);
  }

  async archive(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const p = await this.get(id);
    if (p.status === 'ARCHIVED') return p;
    const row = await this.prisma.compliancePolicy.update({
      where: { id },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });
    await this.audit.log(user.id, 'ARCHIVE', COMPLIANCE_AUDIT.POLICY, id, { title: p.title });
    return row;
  }

  async restore(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const p = await this.get(id);
    if (p.status !== 'ARCHIVED') return p;
    await this.prisma.compliancePolicy.update({ where: { id }, data: { archivedAt: null } });
    const row = await this.syncStatus(id);
    await this.audit.log(user.id, 'RESTORE', COMPLIANCE_AUDIT.POLICY, id, { title: p.title });
    return row;
  }

  // ─── Aceites ─────────────────────────────────────────────────────────────

  /** Quem aceitou e quem falta (versão publicada). */
  async acceptances(id: string, query: AcceptancesQueryDto) {
    const p = await this.get(id);
    const published = await this.publishedVersion(id);
    if (!published) {
      return buildPaginatedResponse([], 0, 1, 20);
    }
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const accepted = await this.prisma.compliancePolicyAcceptance.findMany({
      where: { versionId: published.id },
      select: { userId: true, acceptedAt: true },
    });
    const acceptedAt = new Map(accepted.map(a => [a.userId, a.acceptedAt]));
    const where: Prisma.UserWhereInput = {
      AND: [
        audienceWhere(p),
        ...(query.pending === 'true' ? [{ id: { notIn: [...acceptedAt.keys()] } }] : []),
      ],
    };
    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          fullName: true,
          department: { select: { name: true } },
        },
        orderBy: { fullName: 'asc' },
        skip,
        take,
      }),
      this.prisma.user.count({ where }),
    ]);
    const data = users.map(u => ({
      userId: u.id,
      fullName: u.fullName,
      department: u.department?.name ?? null,
      acceptedAt: acceptedAt.get(u.id) ?? null,
    }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async remind(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const p = await this.get(id);
    const published = await this.publishedVersion(id);
    if (!published || !p.requiresAcceptance) {
      throw new BadRequestException('Não há nenhuma versão publicada a aguardar aceite.');
    }
    const accepted = await this.prisma.compliancePolicyAcceptance.findMany({
      where: { versionId: published.id },
      select: { userId: true },
    });
    const pending = await this.prisma.user.findMany({
      where: { AND: [audienceWhere(p), { id: { notIn: accepted.map(a => a.userId) } }] },
      select: { id: true },
    });
    const sent = await this.notifyUsers(
      pending.map(u => u.id),
      p.title,
      `Falta aceitar a política «${p.title}».`,
    );
    await this.audit.log(user.id, 'REMIND', COMPLIANCE_AUDIT.POLICY, id, {
      pending: pending.length,
    });
    return { pending: pending.length, sent };
  }

  // ─── Colaborador ─────────────────────────────────────────────────────────

  /** As minhas políticas: publicadas, dirigidas a mim, com o estado do meu aceite. */
  async mine(userId: number) {
    const tenantId = await this.settings.resolveTenantId();
    const me = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { departmentId: true, role: { select: { name: true } } },
    });
    const policies = await this.prisma.compliancePolicy.findMany({
      where: { tenantId, status: 'PUBLISHED', publishedVersion: { not: null } },
      orderBy: { title: 'asc' },
      include: {
        versions: {
          where: { status: 'PUBLISHED' },
          select: { id: true, version: true, publishedAt: true },
        },
      },
    });
    const visible = policies.filter(p => this.targets(p, me));
    const versionIds = visible.flatMap(p => p.versions.map(v => v.id));
    const mine = await this.prisma.compliancePolicyAcceptance.findMany({
      where: { userId, versionId: { in: versionIds } },
      select: { versionId: true, acceptedAt: true },
    });
    const byVersion = new Map(mine.map(a => [a.versionId, a.acceptedAt]));
    return visible.map(p => {
      const v = p.versions[0];
      return {
        id: p.id,
        title: p.title,
        description: p.description,
        category: p.category,
        requiresAcceptance: p.requiresAcceptance,
        version: v?.version ?? p.publishedVersion,
        publishedAt: v?.publishedAt ?? null,
        acceptedAt: v ? (byVersion.get(v.id) ?? null) : null,
      };
    });
  }

  async mineOne(user: CurrentUserData, id: string) {
    const list = await this.mine(user.id);
    const item = list.find(p => p.id === id);
    if (!item) throw new NotFoundException('Política não encontrada.');
    const v = await this.publishedVersion(id);
    return { ...item, content: v?.content ?? '', fileUrl: v?.fileUrl ?? null };
  }

  async accept(user: CurrentUserData, id: string, ip?: string, userAgent?: string) {
    const list = await this.mine(user.id);
    const item = list.find(p => p.id === id);
    if (!item) throw new ForbiddenException('Esta política não está dirigida a si.');
    if (!item.requiresAcceptance) {
      throw new BadRequestException('Esta política não exige aceite.');
    }
    const v = await this.publishedVersion(id);
    if (!v) throw new NotFoundException('Política sem versão publicada.');
    const existing = await this.prisma.compliancePolicyAcceptance.findUnique({
      where: { versionId_userId: { versionId: v.id, userId: user.id } },
    });
    if (existing) return existing;
    try {
      const row = await this.prisma.compliancePolicyAcceptance.create({
        data: {
          tenantId: v.tenantId,
          versionId: v.id,
          userId: user.id,
          ip: ip ?? null,
          userAgent: userAgent?.slice(0, 300) ?? null,
        },
      });
      await this.audit.log(user.id, 'ACCEPT', COMPLIANCE_AUDIT.POLICY_ACCEPTANCE, row.id, {
        policyId: id,
        version: v.version,
      });
      return row;
    } catch (e) {
      // Duplo clique em simultâneo: o aceite já existe.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.prisma.compliancePolicyAcceptance.findUniqueOrThrow({
          where: { versionId_userId: { versionId: v.id, userId: user.id } },
        });
      }
      throw e;
    }
  }

  /** Quantas políticas publicadas faltam aceitar (painel e dashboards). */
  async pendingCount(userId: number): Promise<number> {
    const list = await this.mine(userId);
    return list.filter(p => p.requiresAcceptance && !p.acceptedAt).length;
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private targets(
    p: Audience,
    me: { departmentId: number | null; role: { name: string } | null } | null,
  ): boolean {
    if (!me) return false;
    if (me.role?.name === Role.INSTRUCTOR_EXTERNO) return false;
    if (!p.audienceDepartmentIds.length && !p.audienceRoles.length) return true;
    return (
      (me.departmentId != null && p.audienceDepartmentIds.includes(me.departmentId)) ||
      (me.role != null && p.audienceRoles.includes(me.role.name))
    );
  }

  private async coverage(p: Audience, versionId: string) {
    const accepted = await this.prisma.compliancePolicyAcceptance.findMany({
      where: { versionId },
      select: { userId: true },
    });
    const [audience, acceptedInAudience] = await Promise.all([
      this.prisma.user.count({ where: audienceWhere(p) }),
      this.prisma.user.count({
        where: { AND: [audienceWhere(p), { id: { in: accepted.map(a => a.userId) } }] },
      }),
    ]);
    return { audience, accepted: acceptedInAudience, pending: audience - acceptedInAudience };
  }

  private async transition(
    user: CurrentUserData,
    id: string,
    version: number,
    from: CompliancePolicyVersionStatus,
    to: CompliancePolicyVersionStatus,
    action: string,
  ) {
    assertCanWrite(user);
    const v = await this.getVersion(id, version);
    if (v.status !== from) {
      throw new ConflictException(`A versão ${version} não está em ${from}.`);
    }
    const row = await this.prisma.compliancePolicyVersion.update({
      where: { id: v.id },
      data: { status: to },
    });
    await this.syncStatus(id);
    await this.audit.log(user.id, action, COMPLIANCE_AUDIT.POLICY_VERSION, v.id, {
      policyId: id,
      version,
      from,
      to,
    });
    return row;
  }

  private async syncStatus(id: string) {
    const p = await this.prisma.compliancePolicy.findUniqueOrThrow({
      where: { id },
      select: { archivedAt: true, versions: { select: { version: true, status: true } } },
    });
    return this.prisma.compliancePolicy.update({
      where: { id },
      data: { status: derivePolicyStatus(!!p.archivedAt, p.versions) },
    });
  }

  private async notifyAudience(p: CompliancePolicy, message: string) {
    const users = await this.prisma.user.findMany({
      where: audienceWhere(p),
      select: { id: true },
    });
    await this.notifyUsers(
      users.map(u => u.id),
      p.title,
      message,
    );
  }

  private async notifyUsers(userIds: number[], title: string, message: string): Promise<number> {
    let sent = 0;
    for (let i = 0; i < userIds.length; i += NOTIFY_CHUNK) {
      try {
        const r = await this.notifications.sendBulk({
          userIds: userIds.slice(i, i + NOTIFY_CHUNK),
          type: 'COMPLIANCE_POLICY',
          title: `Política: ${title}`,
          message,
          actionUrl: '/compliance',
        });
        sent += r.sent;
      } catch (e) {
        this.logger.warn(`Notificação de política falhou: ${e instanceof Error ? e.message : e}`);
      }
    }
    return sent;
  }

  private async publishedVersion(policyId: string) {
    return this.prisma.compliancePolicyVersion.findFirst({
      where: { policyId, status: 'PUBLISHED' },
    });
  }

  private async get(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.compliancePolicy.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Política não encontrada.');
    return row;
  }

  private async getVersion(policyId: string, version: number) {
    await this.get(policyId);
    const v = await this.prisma.compliancePolicyVersion.findUnique({
      where: { policyId_version: { policyId, version } },
    });
    if (!v) throw new NotFoundException('Versão não encontrada.');
    return v;
  }

  private async assertActiveUser(userId: number) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { active: true },
    });
    if (!u?.active)
      throw new BadRequestException('O responsável indicado não existe ou está inactivo.');
  }
}
