// src/labour-relations/disciplinary/lr-disciplinary.service.ts
// 11.2 Processos disciplinares. Princípios (docs/relacoes-laborais-disciplinar.md §1.3):
//  - o sistema REGISTA e valida a sequência e os prazos configurados; a decisão é sempre humana;
//  - confidencialidade por defeito: acesso por caso (LrCaseAccess), confirmado em CADA método (regra 14);
//  - nada se apaga: anula-se com motivo; provas têm cadeia de custódia (só se anulam);
//  - nenhuma sanção é aplicada: a decisão gera apenas PROPOSTAS para Payroll/Assiduidade.
// O colaborador visado só entra na lista do caso (papel PARTY) quando a nota de culpa é emitida.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  LrCaseRole,
  LrCaseType,
  LrDecisionOutcome,
  LrDeadlineKind,
  LrDisciplinaryCase,
  LrDisciplinaryOrigin,
  LrDisciplinaryStatus as S,
  LrEvidenceSource,
  LrHearingStatus,
  LrOccurrenceStatus,
  LrProposalStatus,
  LrProposalTarget,
  LrSanctionKind,
  LrSanctionType,
  LrSettings,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { LrSettingsService } from '../settings/lr-settings.service';
import { LrCaseAccessService } from '../case-access/lr-case-access.service';
import { LrAuditService } from '../lr-audit.service';
import { assertCanWrite, pageParams, roleNameOf } from '../lr-access';
import { LR_AUDIT, LR_MANAGE_ROLES } from '../lr.constants';
import { suppress } from '../occurrences/lr-occurrences.service';
import { UploadsService, StoredFileMeta } from '../../uploads/uploads.service';
import { LrCalendarService } from './lr-calendar.service';
import {
  canTransition,
  deadlineRisk,
  isTerminal,
  prescriptionDate,
  responsePeriodElapsed,
  resumeDueAt,
} from './lr-disciplinary.rules';
import {
  AssignUserDto,
  CreateDiligenceDto,
  CreateDisciplinaryCaseDto,
  CreateEvidenceDto,
  CreateHearingDto,
  DecideDto,
  DeliverChargeDto,
  ExtendDeadlineDto,
  FileAppealDto,
  FinalReportDto,
  IssueChargeDto,
  ListDisciplinaryQueryDto,
  OpinionDto,
  PreliminaryDecisionDto,
  ProposeSuspensionDto,
  ResolveAppealDto,
  SubmitResponseDto,
  UpdateHearingDto,
} from './lr-disciplinary.dto';

const R = LrCaseRole;
/** Papéis que veem o tratamento interno do processo. */
const INTERNAL: readonly LrCaseRole[] = [
  R.OWNER,
  R.INSTRUCTOR,
  R.DECISION_MAKER,
  R.LEGAL,
  R.REVIEWER,
];
const OWNER_ONLY: readonly LrCaseRole[] = [R.OWNER];
const INSTRUCT: readonly LrCaseRole[] = [R.OWNER, R.INSTRUCTOR];
const DECIDE: readonly LrCaseRole[] = [R.OWNER, R.DECISION_MAKER];

/** Dono (consumidor) dos ficheiros guardados no módulo de uploads por este módulo. */
export const UPLOAD_OWNER_TYPE = 'LR_DISCIPLINARY_CASE';

const ACTIVE_DEFENSE_STATUSES: readonly S[] = [
  S.INSTRUCTION,
  S.CHARGE_ISSUED,
  S.DEFENSE,
  S.DECISION,
];

type View = 'internal' | 'party' | 'observer';

interface Ctx {
  c: LrDisciplinaryCase;
  roles: LrCaseRole[];
  view: View;
}

const DAY = 86_400_000;

/**
 * Vigência de uma suspensão (proposta ATTENDANCE): início obrigatório; o fim vem indicado ou
 * deriva da duração da decisão em dias corridos (início inclusive).
 */
export function proposalWindow(
  payload: Prisma.JsonValue,
  eff?: { from?: Date; to?: Date },
): { from: Date; to: Date } {
  if (!eff?.from) throw new BadRequestException('Indique a data de início da suspensão.');
  const days = (payload as { durationDays?: number | null } | null)?.durationDays ?? null;
  const to = eff.to ?? (days ? new Date(eff.from.getTime() + (days - 1) * DAY) : null);
  if (!to) throw new BadRequestException('Indique a data de fim da suspensão.');
  if (to.getTime() < eff.from.getTime()) {
    throw new BadRequestException('O fim da suspensão não pode ser anterior ao início.');
  }
  return { from: eff.from, to };
}

export const caseRef = (seq: number): string => `PD-${String(seq).padStart(5, '0')}`;

@Injectable()
export class LrDisciplinaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LrSettingsService,
    private readonly access: LrCaseAccessService,
    private readonly audit: LrAuditService,
    private readonly calendar: LrCalendarService,
    private readonly uploads: UploadsService,
  ) {}

  // ───────────────────────── Abertura e leitura ─────────────────────────

  /** Pedido de abertura (gestor, RH ou ocorrência). O requerente fica só como observador. */
  async create(user: CurrentUserData, dto: CreateDisciplinaryCaseDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    if (dto.employeeId === user.id) {
      throw new BadRequestException('Não pode abrir um processo sobre si próprio.');
    }
    const employee = await this.prisma.user.findUnique({
      where: { id: dto.employeeId },
      select: { id: true, departmentId: true },
    });
    if (!employee) throw new BadRequestException('Colaborador não encontrado.');
    const infraction = await this.optionalInfraction(tenantId, dto.infractionTypeId);
    const knowledgeAt = dto.knowledgeAt ?? new Date();
    if (knowledgeAt.getTime() > Date.now() + 5 * 60_000) {
      throw new BadRequestException('A data de conhecimento dos factos não pode estar no futuro.');
    }

    let origin = dto.origin;
    if (dto.originOccurrenceId) {
      await this.assertOriginOccurrence(user, tenantId, dto.originOccurrenceId);
      origin = LrDisciplinaryOrigin.OCCURRENCE;
    } else if (origin === LrDisciplinaryOrigin.OCCURRENCE) {
      throw new BadRequestException('Indique a ocorrência de origem.');
    }

    const cfg = await this.settings.get(tenantId);
    const row = await this.prisma.lrDisciplinaryCase.create({
      data: {
        tenantId,
        origin,
        originOccurrenceId: dto.originOccurrenceId ?? null,
        employeeId: dto.employeeId,
        departmentId: employee.departmentId,
        infractionTypeId: infraction?.id ?? null,
        severity: dto.severity ?? infraction?.severity ?? undefined,
        factsSummary: dto.factsSummary,
        requestedById: user.id,
        knowledgeAt,
        prescriptionDate: prescriptionDate(
          knowledgeAt,
          infraction?.prescriptionDays,
          cfg.prescriptionDays,
        ),
      },
    });
    await this.access.grantSystem(tenantId, user.id, LrCaseType.DISCIPLINARY, row.id, {
      role: R.OBSERVER,
      reason: 'Autor do pedido de abertura',
      grantedById: user.id,
    });
    if (dto.originOccurrenceId) {
      await this.prisma.lrOccurrence.update({
        where: { id: dto.originOccurrenceId },
        data: { forwardedToId: row.id },
      });
    }
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, row.id, {
      origin,
      originOccurrenceId: dto.originOccurrenceId ?? null,
    });
    return this.present({ c: row, roles: [R.OBSERVER], view: 'observer' });
  }

  async findOne(user: CurrentUserData, id: string) {
    const ctx = await this.resolve(user, id);
    await this.audit.log(user.id, 'READ', LR_AUDIT.DISCIPLINARY, id, { view: ctx.view });
    return this.present(ctx);
  }

  async list(user: CurrentUserData, q: ListDisciplinaryQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const where: Prisma.LrDisciplinaryCaseWhereInput = {
      tenantId,
      id: { in: await this.accessibleIds(tenantId, user.id) },
      ...(q.status ? { status: q.status } : {}),
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.read.lrDisciplinaryCase.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.read.lrDisciplinaryCase.count({ where }),
    ]);
    await this.audit.log(user.id, 'LIST', LR_AUDIT.DISCIPLINARY, 'list', { total });
    return { data: await this.summaries(rows), total, page, limit };
  }

  /** Pedidos por tomar: só Admin/RH, sem factos (minimização). Ao tomar, o RH fica na lista. */
  async queue(user: CurrentUserData) {
    this.assertManage(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.read.lrDisciplinaryCase.findMany({
      where: { tenantId, status: S.OPEN },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    await this.audit.log(user.id, 'LIST', LR_AUDIT.DISCIPLINARY, 'queue', { total: rows.length });
    return this.summaries(rows);
  }

  async timeline(user: CurrentUserData, id: string) {
    const ctx = await this.resolve(user, id);
    if (ctx.view === 'observer')
      throw new ForbiddenException('Sem acesso ao histórico do processo.');
    const c = ctx.c;
    const ev: { at: Date; kind: string; label: string }[] = [
      { at: c.createdAt, kind: 'OPENED', label: 'Pedido de abertura registado' },
    ];
    if (ctx.view === 'internal') {
      if (c.preliminaryAt)
        ev.push({
          at: c.preliminaryAt,
          kind: 'PRELIMINARY',
          label: 'Análise preliminar concluída',
        });
      const [dil, sus] = await Promise.all([
        this.prisma.lrDisciplinaryDiligence.findMany({ where: { caseId: id } }),
        this.prisma.lrDisciplinarySuspension.findMany({ where: { caseId: id } }),
      ]);
      dil.forEach(d =>
        ev.push({ at: d.performedAt, kind: 'DILIGENCE', label: 'Diligência realizada' }),
      );
      sus.forEach(s =>
        ev.push({ at: s.createdAt, kind: 'SUSPENSION', label: 'Suspensão preventiva proposta' }),
      );
    }
    const [charge, response, hearings, decision, appeal] = await Promise.all([
      this.prisma.lrDisciplinaryCharge.findUnique({ where: { caseId: id } }),
      this.prisma.lrDisciplinaryResponse.findUnique({ where: { caseId: id } }),
      this.prisma.lrDisciplinaryHearing.findMany({ where: { caseId: id } }),
      this.prisma.lrDisciplinaryDecision.findUnique({ where: { caseId: id } }),
      this.prisma.lrDisciplinaryAppeal.findUnique({ where: { caseId: id } }),
    ]);
    if (charge) ev.push({ at: charge.issuedAt, kind: 'CHARGE', label: 'Nota de culpa emitida' });
    if (charge?.deliveredAt)
      ev.push({
        at: charge.deliveredAt,
        kind: 'CHARGE_DELIVERED',
        label: 'Nota de culpa entregue',
      });
    if (response)
      ev.push({ at: response.submittedAt, kind: 'RESPONSE', label: 'Defesa apresentada' });
    hearings.forEach(h => ev.push({ at: h.scheduledAt, kind: 'HEARING', label: 'Audiência' }));
    const decisionVisible = ctx.view === 'internal' || decision?.communicatedAt;
    if (decision && decisionVisible)
      ev.push({ at: decision.decidedAt, kind: 'DECISION', label: 'Decisão' });
    if (appeal) ev.push({ at: appeal.filedAt, kind: 'APPEAL', label: 'Recurso apresentado' });
    if (c.closedAt) ev.push({ at: c.closedAt, kind: 'CLOSED', label: 'Encerrado' });
    if (c.archivedAt) ev.push({ at: c.archivedAt, kind: 'ARCHIVED', label: 'Arquivado' });
    if (c.voidedAt) ev.push({ at: c.voidedAt, kind: 'VOIDED', label: 'Anulado' });
    await this.audit.log(user.id, 'READ', LR_AUDIT.DISCIPLINARY, id, { view: 'timeline' });
    return ev.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  // ───────────────────── Análise preliminar e nomeações ─────────────────────

  /** Admin/RH toma o pedido (fica como responsável do caso) e inicia a análise preliminar. */
  async startAnalysis(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    this.assertManage(user);
    const tenantId = await this.settings.resolveTenantId();
    const c = await this.load(id, tenantId);
    this.assertTransition(c, S.PRELIMINARY);
    if (c.employeeId === user.id) {
      throw new ForbiddenException('Não pode tratar um processo em que é o colaborador visado.');
    }
    await this.access.grantSystem(tenantId, user.id, LrCaseType.DISCIPLINARY, id, {
      role: R.OWNER,
      reason: 'Análise preliminar do processo disciplinar',
      grantedById: user.id,
    });
    const cfg = await this.settings.get(tenantId);
    const row = await this.setStatus(c, S.PRELIMINARY, {});
    if (cfg.preliminaryAnalysisDays != null) {
      await this.openDeadline(
        id,
        LrDeadlineKind.PRELIMINARY,
        await this.calendar.addDays(
          tenantId,
          new Date(),
          cfg.preliminaryAnalysisDays,
          cfg.deadlineMode,
        ),
      );
    }
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'START_ANALYSIS',
    });
    return this.present({ c: row, roles: [R.OWNER], view: 'internal' });
  }

  /** Decisão de abrir (instrução) ou arquivar, sempre fundamentada. */
  async preliminaryDecision(user: CurrentUserData, id: string, dto: PreliminaryDecisionDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, OWNER_ONLY);
    const tenantId = ctx.c.tenantId;
    const archive = dto.outcome === 'ARCHIVE';
    this.assertTransition(ctx.c, archive ? S.ARCHIVED : S.INSTRUCTION);
    const infraction = await this.optionalInfraction(
      tenantId,
      dto.infractionTypeId ?? ctx.c.infractionTypeId ?? undefined,
    );
    const cfg = await this.settings.get(tenantId);
    const presc = prescriptionDate(
      ctx.c.knowledgeAt,
      infraction?.prescriptionDays,
      cfg.prescriptionDays,
    );
    if (!archive && presc && presc.getTime() < Date.now()) {
      throw new ConflictException(
        'O prazo de prescrição configurado já terminou. Arquive o processo com fundamentação ou peça parecer jurídico.',
      );
    }
    const row = await this.setStatus(ctx.c, archive ? S.ARCHIVED : S.INSTRUCTION, {
      preliminaryOutcome: dto.outcome,
      preliminaryNotes: dto.notes,
      preliminaryById: user.id,
      preliminaryAt: new Date(),
      infractionTypeId: infraction?.id ?? ctx.c.infractionTypeId,
      severity: dto.severity ?? infraction?.severity ?? ctx.c.severity,
      prescriptionDate: presc,
      ...(archive ? { archivedAt: new Date(), archiveReason: dto.notes } : {}),
    });
    await this.closeDeadlines(id, [LrDeadlineKind.PRELIMINARY]);
    if (!archive && presc) await this.openDeadline(id, LrDeadlineKind.PRESCRIPTION, presc);
    if (archive) await this.closeDeadlines(id);
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'PRELIMINARY',
      outcome: dto.outcome,
    });
    return this.present({ ...ctx, c: row });
  }

  async assignInstructor(user: CurrentUserData, id: string, dto: AssignUserDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, OWNER_ONLY);
    this.assertOpenCase(ctx.c);
    await this.assertAssignable(ctx.c, dto.userId);
    if (ctx.c.decisionMakerId === dto.userId) {
      throw new BadRequestException('O instrutor e o decisor têm de ser pessoas diferentes.');
    }
    await this.revokeRole(ctx.c, R.INSTRUCTOR, user.id);
    await this.access.grantSystem(ctx.c.tenantId, dto.userId, LrCaseType.DISCIPLINARY, id, {
      role: R.INSTRUCTOR,
      reason: 'Instrutor do processo disciplinar',
      grantedById: user.id,
    });
    const row = await this.prisma.lrDisciplinaryCase.update({
      where: { id },
      data: { instructorId: dto.userId },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'ASSIGN_INSTRUCTOR',
      userId: dto.userId,
    });
    return this.present({ ...ctx, c: row });
  }

  async assignDecisionMaker(user: CurrentUserData, id: string, dto: AssignUserDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, OWNER_ONLY);
    this.assertOpenCase(ctx.c);
    await this.assertAssignable(ctx.c, dto.userId);
    if (ctx.c.instructorId === dto.userId) {
      throw new BadRequestException('O instrutor e o decisor têm de ser pessoas diferentes.');
    }
    await this.revokeRole(ctx.c, R.DECISION_MAKER, user.id);
    await this.access.grantSystem(ctx.c.tenantId, dto.userId, LrCaseType.DISCIPLINARY, id, {
      role: R.DECISION_MAKER,
      reason: 'Decisor do processo disciplinar',
      grantedById: user.id,
    });
    const row = await this.prisma.lrDisciplinaryCase.update({
      where: { id },
      data: { decisionMakerId: dto.userId },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'ASSIGN_DECISION_MAKER',
      userId: dto.userId,
    });
    return this.present({ ...ctx, c: row });
  }

  // ───────────────────────── Instrução ─────────────────────────

  async addDiligence(user: CurrentUserData, id: string, dto: CreateDiligenceDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, INSTRUCT);
    this.assertStatusIn(ctx.c, [S.INSTRUCTION, S.CHARGE_ISSUED, S.DEFENSE]);
    if (dto.performedAt.getTime() > Date.now() + 5 * 60_000) {
      throw new BadRequestException('A data da diligência não pode estar no futuro.');
    }
    const row = await this.prisma.lrDisciplinaryDiligence.create({
      data: { ...dto, caseId: id, performedById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'DILIGENCE',
      diligenceId: row.id,
    });
    return row;
  }

  /** Provas: a cadeia de custódia (quem, quando, hash) é imutável; só se anulam com motivo. */
  async addEvidence(user: CurrentUserData, id: string, dto: CreateEvidenceDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, [...INSTRUCT, R.PARTY]);
    const isParty = ctx.roles.includes(R.PARTY) && !ctx.roles.some(r => INSTRUCT.includes(r));
    if (isParty) {
      this.assertParty(ctx, user);
      this.assertStatusIn(ctx.c, [S.DEFENSE]);
      await this.assertDefenseOpen(id);
    } else {
      this.assertStatusIn(ctx.c, ACTIVE_DEFENSE_STATUSES);
    }
    if (!dto.fileId === !dto.fileUrl) {
      throw new BadRequestException(
        'Indique o ficheiro carregado (fileId) ou uma URL, mas não ambos.',
      );
    }
    // Ficheiro carregado: o hash e o tipo vêm do servidor (cadeia de custódia), nunca do cliente.
    let file: StoredFileMeta | null = null;
    if (dto.fileId) {
      file = await this.uploads.claim(dto.fileId, user.id, {
        type: UPLOAD_OWNER_TYPE,
        id,
        purpose: 'LR_DISCIPLINARY_EVIDENCE',
      });
    }
    try {
      const row = await this.prisma.lrDisciplinaryEvidence.create({
        data: {
          caseId: id,
          name: dto.name,
          description: dto.description,
          fileUrl: file ? null : dto.fileUrl,
          fileId: file?.id,
          mimeType: file?.mimeType ?? dto.mimeType,
          sha256: file?.sha256 ?? dto.sha256?.toLowerCase(),
          source: isParty ? LrEvidenceSource.DEFENSE : LrEvidenceSource.INSTRUCTION,
          sharedWithParty: isParty ? true : (dto.sharedWithParty ?? false),
          uploadedById: user.id,
        },
      });
      await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, {
        action: 'EVIDENCE',
        evidenceId: row.id,
        source: row.source,
        fileId: file?.id ?? null,
      });
      return row;
    } catch (e) {
      if (file) await this.uploads.release(file.id);
      throw e;
    }
  }

  /** Descarregar o ficheiro de uma prova: interno vê tudo; o colaborador só o que lhe foi partilhado. */
  async evidenceFile(user: CurrentUserData, id: string, evidenceId: string) {
    const ctx = await this.resolve(user, id);
    if (ctx.view === 'observer') throw new ForbiddenException('Sem acesso às provas do processo.');
    const ev = await this.prisma.lrDisciplinaryEvidence.findFirst({
      where: { id: evidenceId, caseId: id },
    });
    if (!ev || (ctx.view === 'party' && (!ev.sharedWithParty || ev.voidedAt))) {
      throw new NotFoundException('Prova não encontrada.');
    }
    if (!ev.fileId)
      throw new BadRequestException('Esta prova é uma ligação externa, sem ficheiro guardado.');
    const file = await this.uploads.readForOwner(ev.fileId, { type: UPLOAD_OWNER_TYPE, id });
    await this.audit.log(user.id, 'READ', LR_AUDIT.DISCIPLINARY, id, {
      action: 'EVIDENCE_DOWNLOAD',
      evidenceId,
    });
    return file;
  }

  async voidEvidence(user: CurrentUserData, id: string, evidenceId: string, reason: string) {
    assertCanWrite(user);
    await this.resolve(user, id, OWNER_ONLY);
    const ev = await this.prisma.lrDisciplinaryEvidence.findFirst({
      where: { id: evidenceId, caseId: id },
    });
    if (!ev) throw new NotFoundException('Prova não encontrada.');
    if (ev.voidedAt) return ev;
    const row = await this.prisma.lrDisciplinaryEvidence.update({
      where: { id: evidenceId },
      data: { voidedAt: new Date(), voidedById: user.id, voidReason: reason },
    });
    await this.audit.log(user.id, 'DELETE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'VOID_EVIDENCE',
      evidenceId,
      reason,
    });
    return row;
  }

  async addHearing(user: CurrentUserData, id: string, dto: CreateHearingDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, INSTRUCT);
    this.assertStatusIn(ctx.c, [S.INSTRUCTION, S.CHARGE_ISSUED, S.DEFENSE]);
    if (dto.scheduledAt.getTime() < Date.now() - 60_000) {
      throw new BadRequestException('A audiência tem de ser agendada para o futuro.');
    }
    for (const p of dto.participants ?? []) {
      if (!p.userId && !p.externalName?.trim()) {
        throw new BadRequestException('Cada participante precisa de um colaborador ou de um nome.');
      }
    }
    const row = await this.prisma.lrDisciplinaryHearing.create({
      data: {
        caseId: id,
        scheduledAt: dto.scheduledAt,
        location: dto.location,
        participants: (dto.participants ?? []).map(p => ({
          userId: p.userId ?? null,
          externalName: p.externalName ?? null,
          role: p.role,
        })),
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'HEARING',
      hearingId: row.id,
    });
    return row;
  }

  async updateHearing(user: CurrentUserData, id: string, hearingId: string, dto: UpdateHearingDto) {
    assertCanWrite(user);
    await this.resolve(user, id, INSTRUCT);
    const h = await this.prisma.lrDisciplinaryHearing.findFirst({
      where: { id: hearingId, caseId: id },
    });
    if (!h) throw new NotFoundException('Audiência não encontrada.');
    if (h.status !== LrHearingStatus.SCHEDULED) {
      throw new ConflictException('Só se pode alterar uma audiência ainda agendada.');
    }
    if (dto.minutes && dto.status !== LrHearingStatus.HELD) {
      throw new BadRequestException('A ata só se regista ao dar a audiência como realizada.');
    }
    const row = await this.prisma.lrDisciplinaryHearing.update({
      where: { id: hearingId },
      data: {
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.minutes ? { minutes: dto.minutes } : {}),
        ...(dto.status === LrHearingStatus.HELD ? { heldAt: new Date() } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'HEARING',
      hearingId,
      status: dto.status,
    });
    return row;
  }

  async addOpinion(user: CurrentUserData, id: string, dto: OpinionDto) {
    assertCanWrite(user);
    await this.resolve(user, id, [R.LEGAL, R.OWNER]);
    const c = await this.load(id, await this.settings.resolveTenantId());
    if (isTerminal(c.status)) throw new ConflictException('O processo já está encerrado.');
    const row = await this.prisma.lrDisciplinaryOpinion.create({
      data: { caseId: id, text: dto.text, fileUrl: dto.fileUrl, authorId: user.id },
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'OPINION',
      opinionId: row.id,
    });
    return row;
  }

  // ───────────────────── Suspensão preventiva ─────────────────────

  async proposeSuspension(user: CurrentUserData, id: string, dto: ProposeSuspensionDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, OWNER_ONLY);
    this.assertStatusIn(ctx.c, [S.PRELIMINARY, S.INSTRUCTION, S.CHARGE_ISSUED, S.DEFENSE]);
    if (dto.endDate && dto.endDate.getTime() <= dto.startDate.getTime()) {
      throw new BadRequestException('O fim da suspensão tem de ser depois do início.');
    }
    const row = await this.prisma.lrDisciplinarySuspension.create({
      data: {
        caseId: id,
        reason: dto.reason,
        startDate: dto.startDate,
        endDate: dto.endDate,
        proposedById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'SUSPENSION_PROPOSED',
      suspensionId: row.id,
    });
    return row;
  }

  /** Aprovação por pessoa diferente de quem propôs (decisor do caso). Não toca em Payroll/Assiduidade. */
  async resolveSuspension(
    user: CurrentUserData,
    id: string,
    suspensionId: string,
    approve: boolean,
  ) {
    assertCanWrite(user);
    await this.resolve(user, id, [R.DECISION_MAKER]);
    const s = await this.prisma.lrDisciplinarySuspension.findFirst({
      where: { id: suspensionId, caseId: id },
    });
    if (!s) throw new NotFoundException('Suspensão não encontrada.');
    if (s.status !== LrProposalStatus.PENDING)
      throw new ConflictException('Esta suspensão já foi decidida.');
    if (s.proposedById === user.id) {
      throw new ForbiddenException(
        'A aprovação tem de ser feita por uma pessoa diferente de quem propôs.',
      );
    }
    const row = await this.prisma.lrDisciplinarySuspension.update({
      where: { id: suspensionId },
      data: {
        status: approve ? LrProposalStatus.CONFIRMED : LrProposalStatus.REJECTED,
        decidedById: user.id,
        decidedAt: new Date(),
      },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'SUSPENSION_DECIDED',
      suspensionId,
      approve,
    });
    return row;
  }

  async endSuspension(user: CurrentUserData, id: string, suspensionId: string) {
    assertCanWrite(user);
    await this.resolve(user, id, OWNER_ONLY);
    const s = await this.prisma.lrDisciplinarySuspension.findFirst({
      where: { id: suspensionId, caseId: id },
    });
    if (!s) throw new NotFoundException('Suspensão não encontrada.');
    if (s.status !== LrProposalStatus.CONFIRMED || s.endedAt) {
      throw new ConflictException('Só uma suspensão aprovada e em curso pode ser terminada.');
    }
    const row = await this.prisma.lrDisciplinarySuspension.update({
      where: { id: suspensionId },
      data: { endedAt: new Date() },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'SUSPENSION_ENDED',
      suspensionId,
    });
    return row;
  }

  // ───────────────────── Nota de culpa e defesa ─────────────────────

  async issueCharge(user: CurrentUserData, id: string, dto: IssueChargeDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, INSTRUCT);
    this.assertTransition(ctx.c, S.CHARGE_ISSUED);
    if (!ctx.c.instructorId)
      throw new ConflictException('Nomeie o instrutor antes de emitir a nota de culpa.');
    if (ctx.c.prescriptionDate && ctx.c.prescriptionDate.getTime() < Date.now()) {
      throw new ConflictException(
        'O prazo de prescrição configurado já terminou; peça parecer jurídico.',
      );
    }
    const cfg = await this.settings.get(ctx.c.tenantId);
    this.requireDays(cfg.chargeResponseDays, 'resposta à nota de culpa');
    const tenantId = ctx.c.tenantId;
    const row = await this.prisma.$transaction(async tx => {
      await tx.lrDisciplinaryCharge.create({
        data: {
          caseId: id,
          factsText: dto.factsText,
          violatedRules: dto.violatedRules,
          issuedById: user.id,
        },
      });
      return tx.lrDisciplinaryCase.update({ where: { id }, data: { status: S.CHARGE_ISSUED } });
    });
    // O colaborador passa a ver o que lhe diz respeito (contraditório), nunca o tratamento interno.
    await this.access.grantSystem(tenantId, ctx.c.employeeId, LrCaseType.DISCIPLINARY, id, {
      role: R.PARTY,
      reason: 'Notificado da nota de culpa',
      grantedById: user.id,
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, { action: 'CHARGE_ISSUED' });
    return this.present({ ...ctx, c: row });
  }

  /** Entrega registada por RH/instrutor. É a entrega que faz começar o prazo de defesa. */
  async deliverCharge(user: CurrentUserData, id: string, dto: DeliverChargeDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, INSTRUCT);
    const at = dto.deliveredAt ?? new Date();
    if (at.getTime() > Date.now() + 5 * 60_000) {
      throw new BadRequestException('A data de entrega não pode estar no futuro.');
    }
    const row = await this.startDefense(ctx.c, {
      at,
      method: dto.method,
      proof: dto.receiptProof,
      by: user.id,
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'CHARGE_DELIVERED',
      method: dto.method,
    });
    return this.present({ ...ctx, c: row });
  }

  /** O colaborador confirma a receção na plataforma; se ainda não havia entrega, esta conta como tal. */
  async acknowledgeCharge(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, [R.PARTY]);
    this.assertParty(ctx, user);
    const charge = await this.prisma.lrDisciplinaryCharge.findUnique({ where: { caseId: id } });
    if (!charge) throw new NotFoundException('Ainda não há nota de culpa.');
    let row = ctx.c;
    if (!charge.deliveredAt) {
      row = await this.startDefense(ctx.c, { at: new Date(), method: 'PLATFORM', by: null });
    }
    await this.prisma.lrDisciplinaryCharge.update({
      where: { caseId: id },
      data: { acknowledgedAt: charge.acknowledgedAt ?? new Date() },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'CHARGE_ACKNOWLEDGED',
    });
    return this.present({ ...ctx, c: row });
  }

  async submitResponse(user: CurrentUserData, id: string, dto: SubmitResponseDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, [R.PARTY]);
    this.assertParty(ctx, user);
    this.assertStatusIn(ctx.c, [S.DEFENSE]);
    await this.assertDefenseOpen(id);
    const charge = await this.prisma.lrDisciplinaryCharge.findUniqueOrThrow({
      where: { caseId: id },
    });
    if (await this.prisma.lrDisciplinaryResponse.findUnique({ where: { caseId: id } })) {
      throw new ConflictException('A defesa já foi apresentada.');
    }
    const row = await this.prisma.lrDisciplinaryResponse.create({
      data: {
        caseId: id,
        chargeId: charge.id,
        text: dto.text,
        requestedEvidence: dto.requestedEvidence,
        submittedById: user.id,
      },
    });
    await this.closeDeadlines(id, [LrDeadlineKind.CHARGE_RESPONSE]);
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'RESPONSE',
      responseId: row.id,
    });
    return row;
  }

  // ───────────────────── Relatório, decisão e recurso ─────────────────────

  async finalReport(user: CurrentUserData, id: string, dto: FinalReportDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, [R.INSTRUCTOR]);
    this.assertTransition(ctx.c, S.DECISION);
    const charge = await this.prisma.lrDisciplinaryCharge.findUnique({ where: { caseId: id } });
    const response = await this.prisma.lrDisciplinaryResponse.findUnique({ where: { caseId: id } });
    if (
      !response &&
      !responsePeriodElapsed(await this.responseDue(id, charge?.responseDueAt ?? null), new Date())
    ) {
      throw new ConflictException('Aguarde a defesa do colaborador ou o fim do prazo de resposta.');
    }
    if (!ctx.c.decisionMakerId)
      throw new ConflictException('Nomeie o decisor antes de submeter o relatório final.');
    if (dto.proposedOutcome === LrDecisionOutcome.SANCTION) {
      if (!dto.proposedSanctionTypeId) throw new BadRequestException('Indique a sanção proposta.');
      await this.sanction(ctx.c.tenantId, dto.proposedSanctionTypeId);
    }
    const cfg = await this.settings.get(ctx.c.tenantId);
    const row = await this.prisma.$transaction(async tx => {
      await tx.lrDisciplinaryReport.create({
        data: {
          caseId: id,
          findings: dto.findings,
          proposedOutcome: dto.proposedOutcome,
          proposedSanctionTypeId: dto.proposedSanctionTypeId,
          authorId: user.id,
        },
      });
      return tx.lrDisciplinaryCase.update({ where: { id }, data: { status: S.DECISION } });
    });
    await this.closeDeadlines(id, [LrDeadlineKind.CHARGE_RESPONSE]);
    if (cfg.decisionDays != null) {
      await this.openDeadline(
        id,
        LrDeadlineKind.DECISION,
        await this.calendar.addDays(ctx.c.tenantId, new Date(), cfg.decisionDays, cfg.deadlineMode),
      );
    }
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'FINAL_REPORT',
      proposed: dto.proposedOutcome,
    });
    return this.present({ ...ctx, c: row });
  }

  /** Decisão humana. Gera apenas PROPOSTAS (Payroll/Assiduidade) que exigem confirmação. */
  async decide(user: CurrentUserData, id: string, dto: DecideDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, [R.DECISION_MAKER]);
    const { c } = ctx;
    this.assertStatusIn(c, [S.DECISION]);
    if (c.decisionMakerId !== user.id)
      throw new ForbiddenException('Só o decisor nomeado pode decidir.');
    if (c.instructorId === user.id || c.employeeId === user.id) {
      throw new ForbiddenException('O decisor não pode ser o instrutor nem o colaborador visado.');
    }
    const archive = dto.outcome === LrDecisionOutcome.ARCHIVE;
    let sanction: LrSanctionType | null = null;
    if (!archive) {
      if (!dto.sanctionTypeId) throw new BadRequestException('Indique a sanção aplicável.');
      sanction = await this.sanction(c.tenantId, dto.sanctionTypeId);
      if (sanction.kind === LrSanctionKind.SUSPENSION && !dto.durationDays) {
        throw new BadRequestException('Indique a duração da suspensão.');
      }
      if (
        dto.durationDays &&
        sanction.maxDurationDays &&
        dto.durationDays > sanction.maxDurationDays
      ) {
        throw new BadRequestException(
          `A duração excede o máximo configurado para esta sanção (${sanction.maxDurationDays} dias).`,
        );
      }
    }
    const caseNo = caseRef(c.seq);
    const row = await this.prisma.$transaction(async tx => {
      const decision = await tx.lrDisciplinaryDecision.create({
        data: {
          caseId: id,
          outcome: dto.outcome,
          sanctionTypeId: sanction?.id,
          durationDays: dto.durationDays,
          justification: dto.justification,
          decidedById: user.id,
          ...(archive ? { communicatedAt: new Date(), communicatedById: user.id } : {}),
        },
      });
      if (sanction) {
        const base = {
          employeeId: c.employeeId,
          case: caseNo,
          sanctionCode: sanction.code,
          kind: sanction.kind,
          durationDays: dto.durationDays ?? null,
        };
        if (sanction.generatesPayrollProposal) {
          await tx.lrDisciplinaryProposal.create({
            data: {
              caseId: id,
              decisionId: decision.id,
              target: LrProposalTarget.PAYROLL,
              payload: base,
            },
          });
        }
        if (sanction.kind === LrSanctionKind.SUSPENSION) {
          await tx.lrDisciplinaryProposal.create({
            data: {
              caseId: id,
              decisionId: decision.id,
              target: LrProposalTarget.ATTENDANCE,
              payload: base,
            },
          });
        }
      }
      return tx.lrDisciplinaryCase.update({
        where: { id },
        data: archive
          ? { status: S.ARCHIVED, archivedAt: new Date(), archiveReason: dto.justification }
          : { status: S.DECIDED },
      });
    });
    await this.closeDeadlines(id, [LrDeadlineKind.DECISION]);
    if (archive) await this.closeDeadlines(id);
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'DECISION',
      outcome: dto.outcome,
      sanctionTypeId: sanction?.id ?? null,
    });
    return this.present({ ...ctx, c: row });
  }

  /** Comunicação da decisão ao colaborador; abre o prazo de recurso configurado. */
  async communicate(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, DECIDE);
    this.assertStatusIn(ctx.c, [S.DECIDED]);
    const decision = await this.prisma.lrDisciplinaryDecision.findUniqueOrThrow({
      where: { caseId: id },
    });
    if (decision.communicatedAt) throw new ConflictException('A decisão já foi comunicada.');
    const cfg = await this.settings.get(ctx.c.tenantId);
    const days = this.requireDays(cfg.appealDays, 'recurso');
    const now = new Date();
    const appealDueAt = await this.calendar.addDays(ctx.c.tenantId, now, days, cfg.deadlineMode);
    await this.prisma.lrDisciplinaryDecision.update({
      where: { caseId: id },
      data: { communicatedAt: now, communicatedById: user.id, appealDueAt },
    });
    await this.openDeadline(id, LrDeadlineKind.APPEAL, appealDueAt);
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, { action: 'COMMUNICATED' });
    return this.present(ctx);
  }

  async fileAppeal(user: CurrentUserData, id: string, dto: FileAppealDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, [R.PARTY]);
    this.assertParty(ctx, user);
    this.assertTransition(ctx.c, S.APPEAL);
    const decision = await this.prisma.lrDisciplinaryDecision.findUnique({ where: { caseId: id } });
    if (!decision?.communicatedAt)
      throw new ConflictException('A decisão ainda não foi comunicada.');
    const due = await this.dueOf(id, LrDeadlineKind.APPEAL, decision.appealDueAt);
    if (!due || due.getTime() < Date.now())
      throw new ConflictException('O prazo de recurso terminou.');
    const row = await this.prisma.$transaction(async tx => {
      await tx.lrDisciplinaryAppeal.create({
        data: { caseId: id, grounds: dto.grounds, filedById: user.id },
      });
      return tx.lrDisciplinaryCase.update({ where: { id }, data: { status: S.APPEAL } });
    });
    await this.closeDeadlines(id, [LrDeadlineKind.APPEAL]);
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, id, { action: 'APPEAL' });
    return this.present({ ...ctx, c: row });
  }

  async resolveAppeal(user: CurrentUserData, id: string, dto: ResolveAppealDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, DECIDE);
    this.assertTransition(ctx.c, S.CLOSED);
    this.assertStatusIn(ctx.c, [S.APPEAL]);
    if (dto.status === 'FILED') throw new BadRequestException('Indique o resultado do recurso.');
    const row = await this.prisma.$transaction(async tx => {
      await tx.lrDisciplinaryAppeal.update({
        where: { caseId: id },
        data: {
          status: dto.status,
          resolution: dto.resolution,
          resolvedById: user.id,
          resolvedAt: new Date(),
        },
      });
      return tx.lrDisciplinaryCase.update({
        where: { id },
        data: { status: S.CLOSED, closedAt: new Date() },
      });
    });
    await this.closeDeadlines(id);
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'APPEAL_RESOLVED',
      result: dto.status,
    });
    return this.present({ ...ctx, c: row });
  }

  /** Execução e encerramento: só depois de comunicada a decisão e terminado o prazo de recurso. */
  async close(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, OWNER_ONLY);
    this.assertTransition(ctx.c, S.CLOSED);
    this.assertStatusIn(ctx.c, [S.DECIDED]);
    const decision = await this.prisma.lrDisciplinaryDecision.findUnique({ where: { caseId: id } });
    if (!decision?.communicatedAt)
      throw new ConflictException('Comunique a decisão antes de encerrar.');
    const due = await this.dueOf(id, LrDeadlineKind.APPEAL, decision.appealDueAt);
    if (due && due.getTime() > Date.now())
      throw new ConflictException('O prazo de recurso ainda está a decorrer.');
    const row = await this.setStatus(ctx.c, S.CLOSED, { closedAt: new Date() });
    await this.closeDeadlines(id);
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, { action: 'CLOSE' });
    return this.present({ ...ctx, c: row });
  }

  /** Arquivar antes de decisão (sem matéria, prescrição, etc.), sempre fundamentado. */
  async archive(user: CurrentUserData, id: string, reason: string) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, OWNER_ONLY);
    this.assertTransition(ctx.c, S.ARCHIVED);
    const row = await this.setStatus(ctx.c, S.ARCHIVED, {
      archivedAt: new Date(),
      archiveReason: reason,
    });
    await this.closeDeadlines(id);
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'ARCHIVE',
      reason,
    });
    return this.present({ ...ctx, c: row });
  }

  async void(user: CurrentUserData, id: string, reason: string) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, OWNER_ONLY);
    this.assertTransition(ctx.c, S.VOIDED);
    const row = await this.setStatus(ctx.c, S.VOIDED, {
      voidedAt: new Date(),
      voidedById: user.id,
      voidReason: reason,
    });
    await this.closeDeadlines(id);
    await this.audit.log(user.id, 'DELETE', LR_AUDIT.DISCIPLINARY, id, { reason });
    return this.present({ ...ctx, c: row });
  }

  // ───────────────────────── Prazos ─────────────────────────

  async deadlines(user: CurrentUserData, id: string) {
    const ctx = await this.resolve(user, id);
    if (ctx.view === 'observer') throw new ForbiddenException('Sem acesso aos prazos do processo.');
    const cfg = await this.settings.get(ctx.c.tenantId);
    const rows = await this.prisma.lrDisciplinaryDeadline.findMany({
      where: { caseId: id },
      orderBy: { dueAt: 'asc' },
    });
    const visible =
      ctx.view === 'party'
        ? rows.filter(
            d => d.kind === LrDeadlineKind.CHARGE_RESPONSE || d.kind === LrDeadlineKind.APPEAL,
          )
        : rows;
    const now = new Date();
    await this.audit.log(user.id, 'READ', LR_AUDIT.DISCIPLINARY, id, { view: 'deadlines' });
    return visible.map(d => ({ ...d, risk: deadlineRisk(d, now, cfg.reminderDaysBeforeDue) }));
  }

  async pauseDeadline(user: CurrentUserData, id: string, deadlineId: string, reason: string) {
    assertCanWrite(user);
    await this.resolve(user, id, OWNER_ONLY);
    const d = await this.deadline(id, deadlineId);
    if (d.doneAt) throw new ConflictException('Este prazo já está cumprido.');
    if (d.pausedAt) throw new ConflictException('Este prazo já está em pausa.');
    const row = await this.prisma.lrDisciplinaryDeadline.update({
      where: { id: deadlineId },
      data: { pausedAt: new Date(), pauseReason: reason },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'DEADLINE_PAUSED',
      deadlineId,
      reason,
    });
    return row;
  }

  async resumeDeadline(user: CurrentUserData, id: string, deadlineId: string) {
    assertCanWrite(user);
    await this.resolve(user, id, OWNER_ONLY);
    const d = await this.deadline(id, deadlineId);
    if (!d.pausedAt) throw new ConflictException('Este prazo não está em pausa.');
    const dueAt = resumeDueAt(d.dueAt, d.pausedAt, new Date());
    const row = await this.prisma.lrDisciplinaryDeadline.update({
      where: { id: deadlineId },
      data: { pausedAt: null, dueAt, reminderSentAt: null, overdueNotifiedAt: null },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'DEADLINE_RESUMED',
      deadlineId,
    });
    return row;
  }

  async extendDeadline(
    user: CurrentUserData,
    id: string,
    deadlineId: string,
    dto: ExtendDeadlineDto,
  ) {
    assertCanWrite(user);
    await this.resolve(user, id, OWNER_ONLY);
    const d = await this.deadline(id, deadlineId);
    if (d.doneAt) throw new ConflictException('Este prazo já está cumprido.');
    if (dto.newDueAt.getTime() <= d.dueAt.getTime()) {
      throw new BadRequestException('A prorrogação tem de ser posterior ao prazo atual.');
    }
    const row = await this.prisma.lrDisciplinaryDeadline.update({
      where: { id: deadlineId },
      data: {
        dueAt: dto.newDueAt,
        extensionReason: dto.reason,
        extendedById: user.id,
        reminderSentAt: null,
        overdueNotifiedAt: null,
      },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'DEADLINE_EXTENDED',
      deadlineId,
      from: d.dueAt,
      to: dto.newDueAt,
      reason: dto.reason,
    });
    return row;
  }

  // ───────────────────── Propostas, reincidência e KPIs ─────────────────────

  async proposals(user: CurrentUserData, id: string) {
    await this.resolve(user, id, [R.OWNER, R.DECISION_MAKER, R.LEGAL, R.REVIEWER]);
    await this.audit.log(user.id, 'READ', LR_AUDIT.DISCIPLINARY, id, { view: 'proposals' });
    return this.prisma.lrDisciplinaryProposal.findMany({
      where: { caseId: id },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Confirmar/rejeitar é decisão humana. Aqui só muda o estado da proposta; não escreve em Payroll/Assiduidade. */
  async resolveProposal(
    user: CurrentUserData,
    id: string,
    proposalId: string,
    confirm: boolean,
    note?: string,
    effective?: { from?: Date; to?: Date },
  ) {
    assertCanWrite(user);
    await this.resolve(user, id, OWNER_ONLY);
    const p = await this.prisma.lrDisciplinaryProposal.findFirst({
      where: { id: proposalId, caseId: id },
    });
    if (!p) throw new NotFoundException('Proposta não encontrada.');
    if (p.status !== LrProposalStatus.PENDING)
      throw new ConflictException('Esta proposta já foi resolvida.');
    // Assiduidade só passa a ver a ausência com a vigência decidida por uma pessoa.
    const window =
      confirm && p.target === LrProposalTarget.ATTENDANCE
        ? proposalWindow(p.payload, effective)
        : null;
    const row = await this.prisma.lrDisciplinaryProposal.update({
      where: { id: proposalId },
      data: {
        status: confirm ? LrProposalStatus.CONFIRMED : LrProposalStatus.REJECTED,
        resolvedById: user.id,
        resolvedAt: new Date(),
        note,
        ...(window ? { effectiveFrom: window.from, effectiveTo: window.to } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DISCIPLINARY, id, {
      action: 'PROPOSAL_RESOLVED',
      proposalId,
      confirm,
      target: p.target,
    });
    return row;
  }

  /**
   * Histórico relevante ao decisor: sanções anteriores do mesmo colaborador dentro da janela
   * configurada. Só mostra decisões (sanção e data), nunca factos de outros processos.
   */
  async recidivism(user: CurrentUserData, id: string) {
    const ctx = await this.resolve(user, id, [R.OWNER, R.DECISION_MAKER, R.LEGAL]);
    const cfg = await this.settings.get(ctx.c.tenantId);
    const prior = await this.prisma.lrDisciplinaryDecision.findMany({
      where: {
        outcome: LrDecisionOutcome.SANCTION,
        case: { tenantId: ctx.c.tenantId, employeeId: ctx.c.employeeId, id: { not: id } },
      },
      include: { case: { select: { seq: true, severity: true } } },
      orderBy: { decidedAt: 'desc' },
      take: 50,
    });
    const types = await this.prisma.lrSanctionType.findMany({
      where: { id: { in: prior.map(p => p.sanctionTypeId).filter((v): v is string => !!v) } },
    });
    const byId = new Map(types.map(t => [t.id, t]));
    const now = Date.now();
    const out = prior.map(p => {
      const t = p.sanctionTypeId ? byId.get(p.sanctionTypeId) : undefined;
      const months = t?.relevanceMonths ?? cfg.recidivismRelevanceMonths;
      const withinRelevance =
        months == null ? null : now - p.decidedAt.getTime() <= months * 30.4375 * 86_400_000;
      return {
        reference: caseRef(p.case.seq),
        decidedAt: p.decidedAt,
        severity: p.case.severity,
        sanction: t ? { name: t.name, kind: t.kind } : null,
        withinRelevance,
      };
    });
    await this.audit.log(user.id, 'READ', LR_AUDIT.DISCIPLINARY, id, {
      view: 'recidivism',
      count: out.length,
    });
    return { windowConfigured: cfg.recidivismRelevanceMonths != null, previous: out };
  }

  /** KPIs agregados (Admin/RH/Direção/Auditor): sem conteúdo de casos; grupos pequenos fundidos. */
  async kpis(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const [byStatus, closed, openDeadlines, decisions, decidedSanctions, appeals] =
      await Promise.all([
        this.prisma.read.lrDisciplinaryCase.groupBy({
          by: ['status'],
          where: { tenantId },
          _count: { _all: true },
        }),
        this.prisma.read.lrDisciplinaryCase.findMany({
          where: { tenantId, OR: [{ closedAt: { not: null } }, { archivedAt: { not: null } }] },
          select: { createdAt: true, closedAt: true, archivedAt: true },
          take: 1000,
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.read.lrDisciplinaryDeadline.findMany({
          where: { doneAt: null, case: { tenantId } },
          select: { dueAt: true, doneAt: true, pausedAt: true },
        }),
        this.prisma.read.lrDisciplinaryDecision.groupBy({
          by: ['sanctionTypeId'],
          where: { outcome: LrDecisionOutcome.SANCTION, case: { tenantId } },
          _count: { _all: true },
        }),
        this.prisma.read.lrDisciplinaryDecision.count({
          where: { outcome: LrDecisionOutcome.SANCTION, case: { tenantId } },
        }),
        this.prisma.read.lrDisciplinaryAppeal.count({ where: { case: { tenantId } } }),
      ]);
    const now = new Date();
    const durations = closed.map(
      c => (c.closedAt ?? c.archivedAt).getTime() - c.createdAt.getTime(),
    );
    const types = await this.prisma.read.lrSanctionType.findMany({
      where: { tenantId },
      select: { id: true, name: true },
    });
    const names = new Map(types.map(t => [t.id, t.name]));
    const active = byStatus.filter(s => !['CLOSED', 'ARCHIVED', 'VOIDED'].includes(s.status));
    await this.audit.log(user.id, 'READ', LR_AUDIT.DISCIPLINARY, 'kpis');
    return {
      active: active.reduce((n, s) => n + s._count._all, 0),
      byPhase: Object.fromEntries(byStatus.map(s => [s.status, s._count._all])),
      averageDaysToConclude: durations.length
        ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length / 86_400_000)
        : null,
      deadlinesAtRisk: openDeadlines.filter(d =>
        ['OVERDUE', 'AT_RISK'].includes(deadlineRisk(d, now, cfg.reminderDaysBeforeDue)),
      ).length,
      decisionsBySanction: suppress(
        decisions.map(d => ({
          label: (d.sanctionTypeId && names.get(d.sanctionTypeId)) || 'Sem tipo',
          count: d._count._all,
        })),
        cfg.aggregateMinGroupSize,
      ),
      appealRate: decidedSanctions ? Math.round((appeals / decidedSanctions) * 100) : null,
    };
  }

  // ───────────────────────── Internos ─────────────────────────

  private assertManage(user: CurrentUserData): void {
    if (!LR_MANAGE_ROLES.some(r => r === roleNameOf(user))) {
      throw new ForbiddenException('Apenas Admin e RH podem realizar esta ação.');
    }
  }

  private async load(id: string, tenantId: string): Promise<LrDisciplinaryCase> {
    const c = await this.prisma.lrDisciplinaryCase.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('Processo disciplinar não encontrado.');
    return c;
  }

  /**
   * Resolve o processo e o papel do utilizador nele (regra 14: chamado por TODOS os métodos).
   * `allowed` restringe a escrita/leitura a determinados papéis; sem lista, qualquer acesso serve.
   * A exceção da fila (RH vê um pedido ainda OPEN sem factos) é tratada em `queue`/`startAnalysis`.
   */
  private async resolve(
    user: CurrentUserData,
    id: string,
    allowed?: readonly LrCaseRole[],
  ): Promise<Ctx> {
    const tenantId = await this.settings.resolveTenantId();
    const c = await this.load(id, tenantId);
    const grants = await this.prisma.lrCaseAccess.findMany({
      where: {
        tenantId,
        userId: user.id,
        caseType: LrCaseType.DISCIPLINARY,
        caseId: id,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { role: true },
    });
    const roles = [...new Set(grants.map(g => g.role))];
    const ok = allowed ? roles.some(r => allowed.includes(r)) : roles.length > 0;
    if (!ok) {
      await this.audit.log(user.id, 'DENIED', LR_AUDIT.CASE_READ, id, { caseType: 'DISCIPLINARY' });
      throw new ForbiddenException('Não tem acesso a este caso.');
    }
    const view: View = roles.some(r => INTERNAL.includes(r))
      ? 'internal'
      : roles.includes(R.PARTY)
        ? 'party'
        : 'observer';
    return { c, roles, view };
  }

  /** Acesso por caso para os serviços irmãos (documentos): devolve o papel/vista do utilizador ou lança 403. */
  authorize(
    user: CurrentUserData,
    id: string,
    allowed?: readonly LrCaseRole[],
  ): Promise<{
    c: LrDisciplinaryCase;
    roles: LrCaseRole[];
    view: 'internal' | 'party' | 'observer';
  }> {
    return this.resolve(user, id, allowed);
  }

  private assertParty(ctx: Ctx, user: CurrentUserData): void {
    if (ctx.c.employeeId !== user.id || !ctx.roles.includes(R.PARTY)) {
      throw new ForbiddenException('Apenas o colaborador visado pode realizar esta ação.');
    }
  }

  private assertTransition(c: LrDisciplinaryCase, to: S): void {
    if (!canTransition(c.status, to)) {
      throw new ConflictException(`Não é possível passar de «${c.status}» para «${to}».`);
    }
  }

  private assertStatusIn(c: LrDisciplinaryCase, allowed: readonly S[]): void {
    if (!allowed.includes(c.status)) {
      throw new ConflictException(`Esta ação não é possível no estado «${c.status}».`);
    }
  }

  private assertOpenCase(c: LrDisciplinaryCase): void {
    if (isTerminal(c.status)) throw new ConflictException('O processo já está encerrado.');
  }

  private requireDays(value: number | null, label: string): number {
    if (value == null) {
      throw new BadRequestException(
        `O prazo de ${label} ainda não está configurado em Definições.`,
      );
    }
    return value;
  }

  private setStatus(
    c: LrDisciplinaryCase,
    to: S,
    data: Prisma.LrDisciplinaryCaseUncheckedUpdateInput,
  ): Promise<LrDisciplinaryCase> {
    this.assertTransition(c, to);
    return this.prisma.lrDisciplinaryCase.update({
      where: { id: c.id },
      data: { ...data, status: to },
    });
  }

  /** Começa o prazo de defesa a partir da entrega da nota de culpa (CHARGE_ISSUED → DEFENSE). */
  private async startDefense(
    c: LrDisciplinaryCase,
    d: {
      at: Date;
      method: NonNullable<DeliverChargeDto['method']> | 'PLATFORM';
      proof?: string;
      by: number | null;
    },
  ): Promise<LrDisciplinaryCase> {
    this.assertTransition(c, S.DEFENSE);
    const cfg: LrSettings = await this.settings.get(c.tenantId);
    const days = this.requireDays(cfg.chargeResponseDays, 'resposta à nota de culpa');
    const responseDueAt = await this.calendar.addDays(c.tenantId, d.at, days, cfg.deadlineMode);
    const row = await this.prisma.$transaction(async tx => {
      await tx.lrDisciplinaryCharge.update({
        where: { caseId: c.id },
        data: {
          deliveredAt: d.at,
          deliveryMethod: d.method,
          receiptProof: d.proof,
          deliveredById: d.by,
          responseDueAt,
        },
      });
      return tx.lrDisciplinaryCase.update({ where: { id: c.id }, data: { status: S.DEFENSE } });
    });
    await this.openDeadline(c.id, LrDeadlineKind.CHARGE_RESPONSE, responseDueAt);
    return row;
  }

  private async openDeadline(caseId: string, kind: LrDeadlineKind, dueAt: Date): Promise<void> {
    await this.prisma.lrDisciplinaryDeadline.create({
      data: { caseId, kind, dueAt, originalDueAt: dueAt },
    });
  }

  private async closeDeadlines(caseId: string, kinds?: LrDeadlineKind[]): Promise<void> {
    await this.prisma.lrDisciplinaryDeadline.updateMany({
      where: { caseId, doneAt: null, ...(kinds ? { kind: { in: kinds } } : {}) },
      data: { doneAt: new Date() },
    });
  }

  private async deadline(caseId: string, id: string) {
    const d = await this.prisma.lrDisciplinaryDeadline.findFirst({ where: { id, caseId } });
    if (!d) throw new NotFoundException('Prazo não encontrado.');
    return d;
  }

  /** Prazo efetivo (com prorrogações) de um tipo, ou o valor de reserva guardado no registo. */
  private async dueOf(
    caseId: string,
    kind: LrDeadlineKind,
    fallback: Date | null,
  ): Promise<Date | null> {
    const d = await this.prisma.lrDisciplinaryDeadline.findFirst({
      where: { caseId, kind },
      orderBy: { createdAt: 'desc' },
    });
    return d?.dueAt ?? fallback;
  }

  private responseDue(caseId: string, fallback: Date | null): Promise<Date | null> {
    return this.dueOf(caseId, LrDeadlineKind.CHARGE_RESPONSE, fallback);
  }

  /** A defesa só pode ser entregue dentro do prazo (incluindo prorrogações). */
  private async assertDefenseOpen(caseId: string): Promise<void> {
    const charge = await this.prisma.lrDisciplinaryCharge.findUnique({ where: { caseId } });
    const due = await this.responseDue(caseId, charge?.responseDueAt ?? null);
    if (!charge?.deliveredAt || !due)
      throw new ConflictException('A nota de culpa ainda não foi entregue.');
    if (responsePeriodElapsed(due, new Date()))
      throw new ConflictException('O prazo de resposta terminou.');
  }

  private async sanction(tenantId: string, id: string): Promise<LrSanctionType> {
    const s = await this.prisma.lrSanctionType.findFirst({
      where: { id, tenantId, isActive: true },
    });
    if (!s) throw new BadRequestException('Sanção inválida ou inativa.');
    return s;
  }

  private async optionalInfraction(tenantId: string, id?: string) {
    if (!id) return null;
    const t = await this.prisma.lrInfractionType.findFirst({
      where: { id, tenantId, isActive: true },
    });
    if (!t) throw new BadRequestException('Tipo de infração inválido ou inativo.');
    return t;
  }

  /** A ocorrência de origem tem de estar encaminhada para disciplinar e o requerente tem de lhe aceder como responsável. */
  private async assertOriginOccurrence(
    user: CurrentUserData,
    tenantId: string,
    occurrenceId: string,
  ): Promise<void> {
    const occ = await this.prisma.lrOccurrence.findFirst({ where: { id: occurrenceId, tenantId } });
    if (!occ) throw new BadRequestException('Ocorrência de origem não encontrada.');
    if (
      occ.status !== LrOccurrenceStatus.FORWARDED ||
      occ.forwardedToType !== LrCaseType.DISCIPLINARY
    ) {
      throw new ConflictException('A ocorrência não foi encaminhada para processo disciplinar.');
    }
    if (occ.forwardedToId) throw new ConflictException('A ocorrência já originou um processo.');
    const grant = await this.access.findActive(user.id, LrCaseType.OCCURRENCE, occurrenceId, [
      R.OWNER,
      R.REVIEWER,
    ]);
    if (!grant) throw new ForbiddenException('Não tem acesso à ocorrência de origem.');
  }

  private async assertAssignable(c: LrDisciplinaryCase, userId: number): Promise<void> {
    if (userId === c.employeeId) {
      throw new BadRequestException(
        'O colaborador visado não pode exercer funções no seu próprio processo.',
      );
    }
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!u) throw new BadRequestException('Utilizador não encontrado.');
  }

  /** Substituição de instrutor/decisor: revoga o acesso do anterior com motivo. */
  private async revokeRole(
    c: LrDisciplinaryCase,
    role: LrCaseRole,
    byUserId: number,
  ): Promise<void> {
    await this.prisma.lrCaseAccess.updateMany({
      where: {
        tenantId: c.tenantId,
        caseType: LrCaseType.DISCIPLINARY,
        caseId: c.id,
        role,
        revokedAt: null,
      },
      data: { revokedAt: new Date(), revokedById: byUserId },
    });
  }

  private async accessibleIds(tenantId: string, userId: number): Promise<string[]> {
    const rows = await this.prisma.read.lrCaseAccess.findMany({
      where: {
        tenantId,
        userId,
        caseType: LrCaseType.DISCIPLINARY,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { caseId: true },
    });
    return rows.map(r => r.caseId);
  }

  /** Resumo de lista: sem factos nem notas. Nomes via fullName (nunca o número do colaborador). */
  private async summaries(rows: LrDisciplinaryCase[]) {
    const ids = [...new Set(rows.map(r => r.employeeId))];
    const users = ids.length
      ? await this.prisma.read.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true },
        })
      : [];
    const names = new Map(users.map(u => [u.id, u.fullName]));
    return rows.map(r => ({
      id: r.id,
      reference: caseRef(r.seq),
      status: r.status,
      severity: r.severity,
      origin: r.origin,
      employeeId: r.employeeId,
      employeeName: names.get(r.employeeId) ?? null,
      departmentId: r.departmentId,
      instructorId: r.instructorId,
      createdAt: r.createdAt,
    }));
  }

  /** Apresentação por perfil: interno vê tudo; o colaborador só o que lhe diz respeito; o requerente o mínimo. */
  private async present({ c, view }: Ctx) {
    const [summary] = await this.summaries([c]);
    if (view === 'observer') {
      return { ...summary, factsSummary: c.factsSummary };
    }
    const full = await this.prisma.lrDisciplinaryCase.findUniqueOrThrow({
      where: { id: c.id },
      include: {
        charge: true,
        response: true,
        report: true,
        decision: true,
        appeal: true,
        evidences: { orderBy: { createdAt: 'asc' } },
        diligences: { orderBy: { performedAt: 'asc' } },
        hearings: { orderBy: { scheduledAt: 'asc' } },
        opinions: { orderBy: { createdAt: 'asc' } },
        suspensions: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (view === 'internal') return { ...summary, ...full };
    const decisionVisible = full.decision?.communicatedAt ? full.decision : null;
    let sanctionName: string | null = null;
    if (decisionVisible?.sanctionTypeId) {
      const t = await this.prisma.lrSanctionType.findUnique({
        where: { id: decisionVisible.sanctionTypeId },
      });
      sanctionName = t?.name ?? null;
    }
    return {
      ...summary,
      charge: full.charge,
      response: full.response,
      hearings: full.hearings.map(h => ({
        ...h,
        minutes: h.status === LrHearingStatus.HELD ? h.minutes : null,
      })),
      evidences: full.evidences.filter(e => e.sharedWithParty && !e.voidedAt),
      decision: decisionVisible ? { ...decisionVisible, sanctionName } : null,
      appeal: full.appeal,
      suspensions: full.suspensions.filter(s => s.status === LrProposalStatus.CONFIRMED),
    };
  }
}
