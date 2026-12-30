// src/recruitment/talent-pool/talent-pool.service.ts
// Aba 2.9 — Banco de talentos: pools por área/competência/projeto, entrada manual e
// automática, pesquisa, programa de referral, campanhas de reengajamento e gestão de
// consentimento/retenção (alerta de expiração; renovar ou anonimizar).
import { platformCurrency } from '../../common/utils/money-format.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, RecruitmentPoolEntrySource, RecruitmentReferralStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { CandidatesService } from '../candidates/candidates.service';
import { RECRUITMENT_ADMIN_ROLES, RECRUITMENT_AUDIT } from '../recruitment.constants';
import { assertCanWrite, isRecruitmentAdmin, pageParams } from '../recruitment-access';
import {
  AddMemberDto,
  CampaignDto,
  CreatePoolDto,
  MemberQueryDto,
  ReferralDto,
  UpdatePoolDto,
} from './talent-pool.dto';

const DAY_MS = 86_400_000;
const DEFAULT_POOL = 'Banco geral de talentos';
const REFERRAL_POOL = 'Indicações internas';
const MAX_CAMPAIGN = 200;
const EXPIRING_DAYS = 30;

const validConsent = (): Prisma.CandidateConsentWhereInput => ({
  revokedAt: null,
  OR: [{ retentionUntil: null }, { retentionUntil: { gt: new Date() } }],
});

@Injectable()
export class TalentPoolService {
  private readonly logger = new Logger(TalentPoolService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
    // Ciclo candidatos → candidaturas → banco de talentos: resolvido em diferido.
    @Inject(forwardRef(() => CandidatesService))
    private readonly candidates: CandidatesService,
  ) {}

  // ─── Pools ───────────────────────────────────────────────────────────────

  async createPool(user: CurrentUserData, dto: CreatePoolDto) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    try {
      const pool = await this.prisma.recruitmentTalentPool.create({
        data: { ...dto, tenantId, createdById: user.id },
      });
      await this.audit.log(user.id, 'CREATE', RECRUITMENT_AUDIT.talentPool, pool.id, {});
      return pool;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Já existe um banco com esse nome.');
      }
      throw e;
    }
  }

  async listPools(user: CurrentUserData) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.recruitmentTalentPool.findMany({
      where: { tenantId },
      include: { _count: { select: { members: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async updatePool(user: CurrentUserData, id: string, dto: UpdatePoolDto) {
    this.assertAdmin(user);
    await this.findPool(id);
    const pool = await this.prisma.recruitmentTalentPool.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', RECRUITMENT_AUDIT.talentPool, id, {
      changed: Object.keys(dto),
    });
    return pool;
  }

  async deletePool(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    await this.findPool(id);
    await this.prisma.recruitmentTalentPool.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', RECRUITMENT_AUDIT.talentPool, id, {});
    return { removed: true };
  }

  // ─── Membros ─────────────────────────────────────────────────────────────

  async listMembers(user: CurrentUserData, poolId: string, query: MemberQueryDto) {
    this.assertAdmin(user);
    const pool = await this.findPool(poolId);
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const candidate: Prisma.CandidateWhereInput = { anonymizedAt: null };
    if (query.q) candidate.fullName = { contains: query.q, mode: 'insensitive' };
    const skills = query.skills
      ?.split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (skills?.length) candidate.skills = { hasSome: skills };
    if (query.location) candidate.residence = { contains: query.location, mode: 'insensitive' };
    const where: Prisma.TalentPoolMemberWhereInput = {
      tenantId: pool.tenantId,
      poolId,
      candidate,
    };
    const [rows, total] = await Promise.all([
      this.prisma.talentPoolMember.findMany({
        where,
        include: {
          candidate: {
            select: {
              id: true,
              fullName: true,
              email: true,
              headline: true,
              photoUrl: true,
              skills: true,
              residence: true,
            },
          },
        },
        orderBy: { addedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.talentPoolMember.count({ where }),
    ]);
    return buildPaginatedResponse(rows, total, page, limit);
  }

  /** Opções do filtro: catálogo de competências da plataforma + as escritas nos candidatos. */
  async listSkills(user: CurrentUserData, poolId: string) {
    this.assertAdmin(user);
    const pool = await this.findPool(poolId);
    const [catalog, rows] = await Promise.all([
      this.prisma.competency.findMany({
        where: {
          isActive: true,
          status: 'ACTIVE',
          OR: [{ isGlobal: true }, { tenantId: pool.tenantId }],
        },
        select: { name: true },
      }),
      this.prisma.talentPoolMember.findMany({
        where: { tenantId: pool.tenantId, poolId, candidate: { anonymizedAt: null } },
        select: { candidate: { select: { skills: true } } },
      }),
    ]);
    // Sem repetidos por maiúsculas; fica a grafia do candidato, que é a que o filtro compara.
    const names = [...catalog.map(c => c.name), ...rows.flatMap(r => r.candidate.skills)];
    const unique = new Map(names.map(n => [n.toLocaleLowerCase('pt'), n]));
    return [...unique.values()].sort((a, b) => a.localeCompare(b, 'pt'));
  }

  async addMember(user: CurrentUserData, poolId: string, dto: AddMemberDto) {
    this.assertAdmin(user);
    const pool = await this.findPool(poolId);
    const cand = await this.prisma.candidate.findFirst({
      where: { id: dto.candidateId, tenantId: pool.tenantId, anonymizedAt: null },
      select: { id: true, consents: { where: validConsent(), select: { retentionUntil: true } } },
    });
    if (!cand) throw new NotFoundException('Candidato não encontrado.');
    if (cand.consents.length === 0) {
      throw new ConflictException(
        'O candidato não tem consentimento válido para o banco de talentos.',
      );
    }
    const member = await this.upsertMember(
      pool.id,
      pool.tenantId,
      cand.id,
      'MANUAL',
      user.id,
      dto.notes,
    );
    await this.audit.log(user.id, 'ADD_MEMBER', RECRUITMENT_AUDIT.talentPool, poolId, {
      candidateId: cand.id,
    });
    return member;
  }

  async removeMember(user: CurrentUserData, poolId: string, memberId: string) {
    this.assertAdmin(user);
    const pool = await this.findPool(poolId);
    const { count } = await this.prisma.talentPoolMember.deleteMany({
      where: { id: memberId, poolId, tenantId: pool.tenantId },
    });
    if (count === 0) throw new NotFoundException('Membro não encontrado.');
    await this.audit.log(user.id, 'REMOVE_MEMBER', RECRUITMENT_AUDIT.talentPool, poolId, {
      memberId,
    });
    return { removed: true };
  }

  /** Entrada automática (candidatura espontânea, movida para o banco, fim de processo). */
  async addToDefaultPool(
    candidateId: string,
    source: RecruitmentPoolEntrySource,
    actorId?: number,
  ): Promise<void> {
    try {
      const tenantId = await this.settings.resolveTenantId();
      const pool = await this.ensurePool(tenantId, DEFAULT_POOL, 'AREA');
      await this.upsertMember(pool.id, tenantId, candidateId, source, actorId);
    } catch (e) {
      this.logger.warn(`Falha na entrada automática no banco de talentos: ${(e as Error).message}`);
    }
  }

  // ─── Campanhas de reengajamento ──────────────────────────────────────────

  async campaign(user: CurrentUserData, poolId: string, dto: CampaignDto) {
    this.assertAdmin(user);
    const pool = await this.findPool(poolId);
    // Só candidatos com consentimento válido recebem comunicações.
    const members = await this.prisma.talentPoolMember.findMany({
      where: {
        tenantId: pool.tenantId,
        poolId,
        candidate: { anonymizedAt: null, consents: { some: validConsent() } },
      },
      select: { candidate: { select: { id: true, fullName: true, email: true } } },
      take: MAX_CAMPAIGN,
    });
    let sent = 0;
    let failed = 0;
    for (const m of members) {
      const first = m.candidate.fullName.split(' ')[0];
      const body = `${dto.body.replace(/\{\{\s*nome\s*\}\}/gi, first)}\n\n— Para deixar de receber estas mensagens ou eliminar os seus dados, responda a este e-mail.`;
      let status = 'SENT';
      try {
        await this.mail.sendNotification(m.candidate.email, dto.subject, body);
        sent++;
      } catch {
        status = 'FAILED';
        failed++;
      }
      await this.prisma.recruitmentCommunication.create({
        data: {
          tenantId: pool.tenantId,
          candidateId: m.candidate.id,
          channel: 'EMAIL',
          subject: dto.subject,
          body: dto.body.slice(0, 1000),
          status,
          createdById: user.id,
        },
      });
    }
    await this.audit.log(user.id, 'CAMPAIGN', RECRUITMENT_AUDIT.talentPool, poolId, {
      sent,
      failed,
    });
    return { sent, failed, limit: MAX_CAMPAIGN };
  }

  // ─── Referral (indicações internas) ──────────────────────────────────────

  /** Qualquer colaborador indica alguém: guarda só nome+e-mail e convida a pessoa a candidatar-se. */
  async refer(user: CurrentUserData, dto: ReferralDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get();
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.candidate.findFirst({ where: { tenantId, email } });
    if (existing) {
      throw new ConflictException('Esta pessoa já está na nossa base de candidatos.');
    }
    const candidate = await this.prisma.candidate.create({
      data: {
        tenantId,
        fullName: dto.fullName.trim(),
        email,
        source: 'REFERRAL',
        sourceDetail: dto.note?.slice(0, 200),
        referredById: user.id,
        currency: platformCurrency(),
      },
    });
    const pool = await this.ensurePool(tenantId, REFERRAL_POOL, 'AREA');
    await this.prisma.talentPoolMember.create({
      data: {
        tenantId,
        poolId: pool.id,
        candidateId: candidate.id,
        source: 'REFERRAL',
        addedById: user.id,
        referredById: user.id,
        referralStatus: 'SUBMITTED',
        retentionUntil: new Date(Date.now() + 30 * DAY_MS),
      },
    });
    const slug = cfg.portalEnabled ? cfg.portalSlug : null;
    const base = (
      process.env.FRONTEND_URL?.split(',')[0]?.trim() ||
      process.env.APP_URL ||
      'http://localhost:3000'
    ).replace(/\/+$/, '');
    try {
      await this.mail.sendNotification(
        email,
        'Foi recomendado/a para uma oportunidade',
        `Olá ${dto.fullName.split(' ')[0]},\n\nUm colaborador da empresa recomendou-o/a para oportunidades de carreira.\n` +
          (slug
            ? `Se tiver interesse, candidate-se aqui: ${base}/carreiras/${slug}\n\n`
            : 'Se tiver interesse, responda a este e-mail.\n\n') +
          'Só guardamos o seu nome e e-mail durante 30 dias, salvo se decidir candidatar-se. Se não quiser ser contactado/a, ignore esta mensagem.\n\nEquipa de Recrutamento',
      );
    } catch (e) {
      this.logger.warn(`Falha ao convidar indicado: ${(e as Error).message}`);
    }
    await this.audit.log(user.id, 'REFER', RECRUITMENT_AUDIT.candidate, candidate.id, {});
    return { referred: true };
  }

  async myReferrals(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.talentPoolMember.findMany({
      where: { tenantId, referredById: user.id },
      select: {
        id: true,
        referralStatus: true,
        addedAt: true,
        retentionUntil: true,
        candidate: {
          select: { fullName: true, email: true, sourceDetail: true, referredById: true },
        },
      },
      orderBy: { addedAt: 'desc' },
      take: 100,
    });
    // Só devolve o que o próprio indicou: após uma fusão de fichas, o candidato
    // pode passar a ser um registo alheio e o e-mail/nota não lhe pertencem.
    return rows.map(({ candidate, ...r }) => {
      const own = candidate.referredById === user.id;
      return {
        ...r,
        candidate: {
          fullName: candidate.fullName,
          email: own ? candidate.email : null,
          note: own ? candidate.sourceDetail : null,
        },
      };
    });
  }

  /** Atualiza o estado das indicações de um candidato (ex.: HIRED quando é contratado). */
  async syncReferralStatus(candidateId: string, status: RecruitmentReferralStatus): Promise<void> {
    try {
      await this.prisma.talentPoolMember.updateMany({
        where: { candidateId, referredById: { not: null } },
        data: { referralStatus: status },
      });
    } catch (e) {
      this.logger.warn(`Falha ao atualizar estado da indicação: ${(e as Error).message}`);
    }
  }

  // ─── Consentimento e retenção ────────────────────────────────────────────

  /** Candidatos cujo consentimento expira em 30 dias ou já expirou (sem outro consentimento válido). */
  async retention(user: CurrentUserData) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const horizon = new Date(Date.now() + EXPIRING_DAYS * DAY_MS);
    const rows = await this.prisma.candidate.findMany({
      where: {
        tenantId,
        anonymizedAt: null,
        mergedIntoId: null,
        consents: { some: {} },
        NOT: {
          consents: {
            some: {
              revokedAt: null,
              OR: [{ retentionUntil: null }, { retentionUntil: { gt: horizon } }],
            },
          },
        },
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        consents: {
          orderBy: { retentionUntil: 'desc' },
          take: 1,
          select: { retentionUntil: true, revokedAt: true },
        },
        _count: { select: { applications: { where: { status: 'ACTIVE' } } } },
      },
      take: 200,
    });
    const now = Date.now();
    return rows.map(r => {
      const last = r.consents[0];
      const until = last?.retentionUntil ?? null;
      return {
        candidateId: r.id,
        fullName: r.fullName,
        email: r.email,
        retentionUntil: until,
        revoked: Boolean(last?.revokedAt),
        expired: !until || until.getTime() < now || Boolean(last?.revokedAt),
        activeApplications: r._count.applications,
      };
    });
  }

  /** Pede ao candidato que renove o consentimento (o RH regista a renovação no perfil). */
  async askRenewal(user: CurrentUserData, candidateId: string) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const c = await this.prisma.candidate.findFirst({
      where: { id: candidateId, tenantId, anonymizedAt: null },
      select: { id: true, fullName: true, email: true },
    });
    if (!c) throw new NotFoundException('Candidato não encontrado.');
    try {
      await this.mail.sendNotification(
        c.email,
        'Os seus dados no nosso banco de talentos',
        `Olá ${c.fullName.split(' ')[0]},\n\nO prazo em que guardamos os seus dados para oportunidades futuras está a terminar.\n` +
          'Se quiser continuar no nosso banco de talentos, responda a este e-mail a confirmar. Caso contrário, os dados serão eliminados.\n\nEquipa de Recrutamento',
      );
    } catch (e) {
      throw new BadRequestException(`Não foi possível enviar o e-mail: ${(e as Error).message}`);
    }
    await this.prisma.candidateConsent.updateMany({
      where: { candidateId, tenantId, revokedAt: null },
      data: { renewalAskedAt: new Date() },
    });
    await this.audit.log(user.id, 'ASK_RENEWAL', RECRUITMENT_AUDIT.consent, candidateId, {});
    return { requested: true };
  }

  /** Anonimiza em lote candidatos com consentimento expirado e sem candidaturas activas. */
  async purgeExpired(user: CurrentUserData, candidateIds: string[]) {
    this.assertAdmin(user);
    const eligible = new Set(
      (await this.retention(user))
        .filter(r => r.expired && r.activeApplications === 0)
        .map(r => r.candidateId),
    );
    let anonymized = 0;
    const skipped: string[] = [];
    for (const id of [...new Set(candidateIds)]) {
      if (!eligible.has(id)) {
        skipped.push(id);
        continue;
      }
      await this.candidates.anonymize(user, id, { reason: 'Consentimento expirado (retenção)' });
      anonymized++;
    }
    return { anonymized, skipped };
  }

  /** Diariamente: avisa o RH de consentimentos a expirar e limpa indicações sem resposta. */
  @Cron('30 7 * * *')
  async dailyMaintenance(): Promise<void> {
    try {
      const tenantId = await this.settings.resolveTenantId();
      const horizon = new Date(Date.now() + EXPIRING_DAYS * DAY_MS);
      const expiring = await this.prisma.candidate.count({
        where: {
          tenantId,
          anonymizedAt: null,
          mergedIntoId: null,
          consents: { some: { revokedAt: null, retentionUntil: { lt: horizon } } },
          NOT: {
            consents: {
              some: {
                revokedAt: null,
                OR: [{ retentionUntil: null }, { retentionUntil: { gt: horizon } }],
              },
            },
          },
        },
      });
      if (expiring > 0) {
        const hr = await this.prisma.user.findMany({
          where: { active: true, role: { name: { in: [...RECRUITMENT_ADMIN_ROLES] } } },
          select: { id: true },
          take: 20,
        });
        await Promise.all(
          hr.map(u =>
            this.notifications.sendToUser(u.id, {
              type: 'RECRUITMENT_RETENTION',
              title: 'Consentimentos de candidatos a expirar',
              message: `${expiring} candidato(s) com consentimento a expirar nos próximos ${EXPIRING_DAYS} dias. Renove ou elimine os dados.`,
            }),
          ),
        );
      }
      // Indicações que nunca se candidataram (sem consentimento nem candidaturas) após 30 dias.
      const stale = await this.prisma.candidate.findMany({
        where: {
          tenantId,
          source: 'REFERRAL',
          createdAt: { lt: new Date(Date.now() - 30 * DAY_MS) },
          consents: { none: {} },
          applications: { none: {} },
        },
        select: { id: true },
        take: 200,
      });
      if (stale.length > 0) {
        await this.prisma.candidate.deleteMany({ where: { id: { in: stale.map(s => s.id) } } });
      }
    } catch (e) {
      this.logger.error(`Manutenção diária do banco de talentos falhou: ${(e as Error).message}`);
    }
  }

  // ─── Mobilidade interna (ligação ao módulo Carreira) ─────────────────────

  async internalMobility(user: CurrentUserData) {
    this.assertAdmin(user);
    return this.prisma.internalVacancy.findMany({
      where: { status: 'OPEN' },
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        _count: { select: { applications: true } },
      },
      orderBy: { id: 'desc' },
      take: 50,
    });
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private async upsertMember(
    poolId: string,
    tenantId: string,
    candidateId: string,
    source: RecruitmentPoolEntrySource,
    addedById?: number,
    notes?: string,
  ) {
    const cfg = await this.settings.get();
    const exists = await this.prisma.talentPoolMember.findUnique({
      where: { poolId_candidateId: { poolId, candidateId } },
    });
    if (exists) return exists;
    return this.prisma.talentPoolMember.create({
      data: {
        tenantId,
        poolId,
        candidateId,
        source,
        notes,
        addedById,
        retentionUntil: new Date(Date.now() + cfg.defaultRetentionDays * DAY_MS),
      },
    });
  }

  private async ensurePool(tenantId: string, name: string, kind: 'AREA' | 'SKILL' | 'PROJECT') {
    const found = await this.prisma.recruitmentTalentPool.findUnique({
      where: { tenantId_name: { tenantId, name } },
    });
    if (found) return found;
    return this.prisma.recruitmentTalentPool.create({
      data: { tenantId, name, kind, createdById: 0 },
    });
  }

  private async findPool(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const pool = await this.prisma.recruitmentTalentPool.findFirst({ where: { id, tenantId } });
    if (!pool) throw new NotFoundException('Banco de talentos não encontrado.');
    return pool;
  }

  private assertAdmin(user: CurrentUserData) {
    assertCanWrite(user);
    if (!isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Só o RH ou o administrador gerem o banco de talentos.');
    }
  }
}
