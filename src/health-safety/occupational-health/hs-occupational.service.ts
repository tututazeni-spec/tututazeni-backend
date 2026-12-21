// src/health-safety/occupational-health/hs-occupational.service.ts
// Aba 10.1 — Saúde ocupacional. CAMADA ADMINISTRATIVA (aptidão, validade, restrições genéricas) visível
// a RH/chefias/colaborador; CAMADA CLÍNICA (consultas) cifrada e só para o médico designado.
// Nenhuma resposta administrativa inclui notas, diagnósticos ou resultados clínicos.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { HrStatus, HsExamKind, HsFitnessResult, HsRiskCategory, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PdfService } from '../../pdf/pdf.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { decryptPii, encryptPii } from '../../common/security/pii-crypto';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HsConsentService } from '../hs-consent.service';
import { HS_AUDIT } from '../hs.constants';
import { HsRisksService } from '../risk-management/hs-risks.service';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  CreateConsultationDto,
  IssueCertificateDto,
  ListOccupationalQueryDto,
  UpdateRestrictionsDto,
} from './hs-occupational.dto';

const FITNESS_LABEL: Record<HsFitnessResult, string> = {
  FIT: 'Apto',
  FIT_WITH_RESTRICTIONS: 'Apto com restrições',
  TEMP_UNFIT: 'Inapto temporário',
  UNFIT: 'Inapto',
};

const KIND_LABEL: Record<HsExamKind, string> = {
  ADMISSION: 'Admissão',
  PERIODIC: 'Periódica',
  RETURN_TO_WORK: 'Retorno ao trabalho',
  ROLE_CHANGE: 'Mudança de função',
  DISMISSAL: 'Demissão',
  RISK_SPECIFIC: 'Específica por risco',
};

export type RecordStatus = 'NONE' | 'OVERDUE' | 'EXPIRING' | 'OK';

/** Estado de validade da aptidão (puro; testável). */
export function recordStatus(
  r: { fitness: HsFitnessResult | null; validUntil: Date | null; nextDueAt: Date | null } | null,
  now: Date,
  expiringDays: number,
): RecordStatus {
  if (!r?.fitness) return 'NONE';
  const due = r.nextDueAt ?? r.validUntil;
  if (!due) return 'OK';
  if (due.getTime() < now.getTime()) return 'OVERDUE';
  if (due.getTime() - now.getTime() <= expiringDays * 86_400_000) return 'EXPIRING';
  return 'OK';
}

@Injectable()
export class HsOccupationalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly consent: HsConsentService,
    private readonly risks: HsRisksService,
    private readonly pdf: PdfService,
  ) {}

  // ─── Listagem administrativa ───────────────────────────────────────────────

  async list(user: CurrentUserData, q: ListOccupationalQueryDto) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const visible = await this.access.visibleUserIds(p);
    const now = new Date();
    const { page, limit, skip } = pageParams(q.page, q.limit);

    const scope = await this.prisma.user.findMany({
      where: {
        hrStatus: HrStatus.ACTIVE,
        ...(visible ? { id: { in: visible } } : {}),
        ...(q.departmentId ? { departmentId: q.departmentId } : {}),
        ...(q.q ? { fullName: { contains: q.q, mode: 'insensitive' } } : {}),
      },
      select: { id: true },
      orderBy: { fullName: 'asc' },
    });
    const scopeIds = scope.map(u => u.id);
    const view = q.view ?? 'ALL';

    let pageIds: number[];
    let total: number;
    if (view === 'ALL') {
      total = scopeIds.length;
      pageIds = scopeIds.slice(skip, skip + limit);
    } else if (view === 'PENDING') {
      const valid = await this.prisma.hsOccupationalRecord.findMany({
        where: {
          tenantId,
          userId: { in: scopeIds },
          fitness: { not: null },
          AND: [
            { OR: [{ validUntil: null }, { validUntil: { gte: now } }] },
            { OR: [{ nextDueAt: null }, { nextDueAt: { gte: now } }] },
          ],
        },
        select: { userId: true },
      });
      const ok = new Set(valid.map(v => v.userId));
      const pending = scopeIds.filter(id => !ok.has(id));
      total = pending.length;
      pageIds = pending.slice(skip, skip + limit);
    } else {
      const fitness: HsFitnessResult[] =
        view === 'FIT'
          ? [HsFitnessResult.FIT]
          : view === 'RESTRICTED'
            ? [HsFitnessResult.FIT_WITH_RESTRICTIONS]
            : [HsFitnessResult.TEMP_UNFIT, HsFitnessResult.UNFIT];
      const where: Prisma.HsOccupationalRecordWhereInput = {
        tenantId,
        userId: { in: scopeIds },
        fitness: { in: fitness },
      };
      const [recs, count] = await Promise.all([
        this.prisma.hsOccupationalRecord.findMany({
          where,
          select: { userId: true },
          orderBy: { updatedAt: 'desc' },
          skip,
          take: limit,
        }),
        this.prisma.hsOccupationalRecord.count({ where }),
      ]);
      total = count;
      pageIds = recs.map(r => r.userId);
    }

    const [users, records] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: pageIds } },
        select: {
          id: true,
          fullName: true,
          department: { select: { id: true, name: true } },
          position: { select: { id: true, name: true } },
        },
      }),
      this.prisma.hsOccupationalRecord.findMany({ where: { tenantId, userId: { in: pageIds } } }),
    ]);
    const uBy = new Map(users.map(u => [u.id, u]));
    const rBy = new Map(records.map(r => [r.userId, r]));
    const expiring = Math.max(...cfg.expiryAlertDays, 0);
    const data = pageIds.flatMap(id => {
      const u = uBy.get(id);
      if (!u) return [];
      const r = rBy.get(id) ?? null;
      return [
        {
          userId: id,
          fullName: u.fullName,
          department: u.department?.name ?? null,
          position: u.position?.name ?? null,
          fitness: r?.fitness ?? null,
          lastExamAt: r?.lastExamAt ?? null,
          validUntil: r?.validUntil ?? null,
          nextDueAt: r?.nextDueAt ?? null,
          genericRestrictions: r?.genericRestrictions ?? null,
          restrictionsUntil: r?.restrictionsUntil ?? null,
          returnToWorkPending: r?.returnToWorkPending ?? false,
          status: recordStatus(r, now, expiring),
        },
      ];
    });
    return buildPaginatedResponse(data, total, page, limit);
  }

  async kpis(user: CurrentUserData) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const visible = await this.access.visibleUserIds(p);
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const idFilter = visible ? { userId: { in: visible } } : {};
    const [fit, restricted, unfit, overdue, evaluationsMonth, activeUsers, withRecord] =
      await Promise.all([
        this.prisma.hsOccupationalRecord.count({
          where: { tenantId, ...idFilter, fitness: 'FIT' },
        }),
        this.prisma.hsOccupationalRecord.count({
          where: { tenantId, ...idFilter, fitness: 'FIT_WITH_RESTRICTIONS' },
        }),
        this.prisma.hsOccupationalRecord.count({
          where: { tenantId, ...idFilter, fitness: { in: ['TEMP_UNFIT', 'UNFIT'] } },
        }),
        this.prisma.hsOccupationalRecord.count({
          where: {
            tenantId,
            ...idFilter,
            OR: [{ nextDueAt: { lt: now } }, { validUntil: { lt: now } }],
          },
        }),
        this.prisma.hsFitnessCertificate.count({
          where: { tenantId, ...idFilter, issuedAt: { gte: monthStart }, voidedAt: null },
        }),
        this.prisma.user.count({
          where: { hrStatus: HrStatus.ACTIVE, ...(visible ? { id: { in: visible } } : {}) },
        }),
        this.prisma.hsOccupationalRecord.count({
          where: { tenantId, ...idFilter, fitness: { not: null } },
        }),
      ]);
    return {
      fit,
      restricted,
      unfit,
      overdue,
      evaluationsMonth,
      pending: Math.max(0, activeUsers - withRecord) + overdue,
    };
  }

  // ─── Ficha de um colaborador (camada administrativa) ───────────────────────

  async mine(user: CurrentUserData) {
    return this.detail(user, user.id);
  }

  async detail(user: CurrentUserData, userId: number) {
    const p = await this.access.profile(user);
    await this.access.assertCanSeeUser(p, userId);
    const tenantId = await this.settings.resolveTenantId();
    const [target, record, certificates, exams, consent] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          fullName: true,
          department: { select: { name: true } },
          position: { select: { id: true, name: true } },
        },
      }),
      this.prisma.hsOccupationalRecord.findUnique({
        where: { tenantId_userId: { tenantId, userId } },
      }),
      this.prisma.hsFitnessCertificate.findMany({
        where: { tenantId, userId, voidedAt: null },
        orderBy: { issuedAt: 'desc' },
        take: 20,
        select: {
          id: true,
          seq: true,
          kind: true,
          result: true,
          issuedAt: true,
          validUntil: true,
          genericRestrictions: true,
        },
      }),
      this.prisma.hsExamSchedule.findMany({
        where: { tenantId, userId, status: 'SCHEDULED', scheduledAt: { gte: new Date() } },
        orderBy: { scheduledAt: 'asc' },
        take: 10,
        select: {
          id: true,
          scheduledAt: true,
          location: true,
          examType: { select: { name: true, kind: true } },
        },
      }),
      this.consent.state(userId),
    ]);
    if (!target) throw new NotFoundException('Colaborador não encontrado.');
    if (userId !== user.id) {
      await this.audit.log(user.id, 'READ', HS_AUDIT.OCCUPATIONAL_RECORD, String(userId), {
        layer: 'ADMINISTRATIVE',
      });
    }
    return {
      user: {
        id: target.id,
        fullName: target.fullName,
        department: target.department?.name ?? null,
        position: target.position?.name ?? null,
      },
      record,
      certificates,
      upcomingExams: exams,
      consent,
    };
  }

  /** Perfil de risco do cargo: categorias de risco e o que determinam (exames, EPI, formação). */
  async positionProfile(user: CurrentUserData, positionId: number) {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isReader || p.isTechnician || p.isDoctor || p.isManager)) {
      throw new ForbiddenException('Sem acesso ao perfil de risco do cargo.');
    }
    const tenantId = await this.settings.resolveTenantId();
    const categories = await this.risks.riskCategoriesForPosition(tenantId, positionId);
    const match = (positions: number[], cats: HsRiskCategory[]) =>
      positions.includes(positionId) || cats.some(c => categories.includes(c));
    const [exams, ppe, training] = await Promise.all([
      this.prisma.hsExamType.findMany({ where: { tenantId, isActive: true } }),
      this.prisma.hsPpeType.findMany({ where: { tenantId, isActive: true } }),
      this.prisma.hsTrainingRequirement.findMany({ where: { tenantId, isActive: true } }),
    ]);
    return {
      positionId,
      riskCategories: categories,
      examTypes: exams
        .filter(e => match(e.positionIds, e.riskCategories))
        .map(e => ({
          id: e.id,
          name: e.name,
          kind: e.kind,
          periodicityMonths: e.periodicityMonths,
        })),
      ppeTypes: ppe
        .filter(e => match(e.positionIds, e.riskCategories))
        .map(e => ({ id: e.id, name: e.name, category: e.category })),
      trainingRequirements: training
        .filter(e => match(e.positionIds, e.riskCategories))
        .map(e => ({ id: e.id, name: e.name, validityMonths: e.validityMonths })),
    };
  }

  // ─── Ficha de aptidão ──────────────────────────────────────────────────────

  /** Aplica um resultado de aptidão ao registo administrativo (usado pelos exames e certificados). */
  async applyFitness(
    tenantId: string,
    userId: number,
    data: {
      fitness: HsFitnessResult;
      issuedAt: Date;
      validUntil?: Date | null;
      genericRestrictions?: string | null;
      clearReturnToWork?: boolean;
    },
  ) {
    const common = {
      fitness: data.fitness,
      lastExamAt: data.issuedAt,
      validUntil: data.validUntil ?? null,
      nextDueAt: data.validUntil ?? null,
      genericRestrictions: data.genericRestrictions ?? null,
      ...(data.clearReturnToWork ? { returnToWorkPending: false } : {}),
    };
    return this.prisma.hsOccupationalRecord.upsert({
      where: { tenantId_userId: { tenantId, userId } },
      create: { tenantId, userId, ...common },
      update: common,
    });
  }

  async issueCertificate(user: CurrentUserData, dto: IssueCertificateDto) {
    const p = await this.access.profile(user);
    this.access.assertDoctor(p);
    const tenantId = await this.settings.resolveTenantId();
    const target = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('Colaborador não encontrado.');
    const issuedAt = new Date();
    const cert = await this.prisma.hsFitnessCertificate.create({
      data: {
        tenantId,
        userId: dto.userId,
        kind: dto.kind,
        result: dto.result,
        issuedAt,
        validUntil: dto.validUntil,
        genericRestrictions: dto.genericRestrictions,
        doctorId: user.id,
        providerId: dto.providerId,
        scheduleId: dto.scheduleId,
      },
    });
    await this.applyFitness(tenantId, dto.userId, {
      fitness: dto.result,
      issuedAt,
      validUntil: dto.validUntil,
      genericRestrictions: dto.genericRestrictions,
      clearReturnToWork: dto.kind === HsExamKind.RETURN_TO_WORK,
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.FITNESS_CERTIFICATE, cert.id, {
      userId: dto.userId,
      kind: dto.kind,
      result: dto.result,
    });
    return cert;
  }

  async voidCertificate(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    this.access.assertDoctor(p);
    const tenantId = await this.settings.resolveTenantId();
    const cert = await this.prisma.hsFitnessCertificate.findFirst({ where: { id, tenantId } });
    if (!cert) throw new NotFoundException('Ficha não encontrada.');
    const row = await this.prisma.hsFitnessCertificate.update({
      where: { id },
      data: { voidedAt: new Date() },
    });
    await this.audit.log(user.id, 'VOID', HS_AUDIT.FITNESS_CERTIFICATE, id, {
      userId: cert.userId,
    });
    return row;
  }

  /** PDF da ficha de aptidão: só resultado, validade e restrições genéricas (nunca clínico). */
  async certificatePdf(
    user: CurrentUserData,
    id: string,
  ): Promise<{ fileName: string; bytes: Buffer }> {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const cert = await this.prisma.hsFitnessCertificate.findFirst({
      where: { id, tenantId, voidedAt: null },
    });
    if (!cert) throw new NotFoundException('Ficha não encontrada.');
    await this.access.assertCanSeeUser(p, cert.userId);
    const [worker, doctor] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: cert.userId },
        select: { fullName: true, position: { select: { name: true } } },
      }),
      this.prisma.user.findUnique({ where: { id: cert.doctorId }, select: { fullName: true } }),
    ]);
    const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '—');
    const reference = `FA-${String(cert.seq).padStart(5, '0')}`;
    const body = [
      '## Identificação',
      `Colaborador: ${worker?.fullName ?? '—'}\nFunção: ${worker?.position?.name ?? '—'}`,
      '## Avaliação',
      `Tipo de avaliação: ${KIND_LABEL[cert.kind]}\nData de emissão: ${fmt(cert.issuedAt)}\nValidade: ${fmt(cert.validUntil)}`,
      '## Resultado',
      `${FITNESS_LABEL[cert.result]}`,
      cert.genericRestrictions ? `Restrições funcionais: ${cert.genericRestrictions}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const bytes = await this.pdf.generateLabourDocumentPdf({
      title: 'Ficha de aptidão',
      reference,
      body,
      signatureLines: [`Médico do trabalho: ${doctor?.fullName ?? '—'}`],
    });
    await this.audit.log(user.id, 'EXPORT', HS_AUDIT.FITNESS_CERTIFICATE, id, { format: 'PDF' });
    return { fileName: `${reference}.pdf`, bytes };
  }

  async updateRestrictions(user: CurrentUserData, userId: number, dto: UpdateRestrictionsDto) {
    const p = await this.access.profile(user);
    if (!p.isDoctor) this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const text = dto.genericRestrictions.trim() || null;
    const row = await this.prisma.hsOccupationalRecord.upsert({
      where: { tenantId_userId: { tenantId, userId } },
      create: {
        tenantId,
        userId,
        genericRestrictions: text,
        restrictionsUntil: dto.restrictionsUntil ?? null,
      },
      update: { genericRestrictions: text, restrictionsUntil: dto.restrictionsUntil ?? null },
    });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.OCCUPATIONAL_RECORD, String(userId), {
      field: 'genericRestrictions',
    });
    return row;
  }

  /** Marca o colaborador como a aguardar avaliação de retorno ao trabalho (ausência prolongada). */
  async flagReturnToWork(user: CurrentUserData, userId: number) {
    const p = await this.access.profile(user);
    if (!p.isDoctor) this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsOccupationalRecord.upsert({
      where: { tenantId_userId: { tenantId, userId } },
      create: { tenantId, userId, returnToWorkPending: true },
      update: { returnToWorkPending: true },
    });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.OCCUPATIONAL_RECORD, String(userId), {
      field: 'returnToWorkPending',
    });
    return row;
  }

  // ─── Camada clínica (só o médico) ──────────────────────────────────────────

  async createConsultation(user: CurrentUserData, dto: CreateConsultationDto) {
    const p = await this.access.profile(user);
    this.access.assertDoctor(p);
    await this.consent.assertForClinicalData(dto.userId);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsClinicalConsultation.create({
      data: {
        tenantId,
        userId: dto.userId,
        doctorId: user.id,
        consultedAt: dto.consultedAt,
        notesEnc: encryptPii(dto.notes) ?? '',
        referral: dto.referral,
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.CLINICAL_CONSULTATION, row.id, {
      userId: dto.userId,
    });
    return { id: row.id, userId: row.userId, consultedAt: row.consultedAt };
  }

  async listConsultations(user: CurrentUserData, userId: number) {
    const p = await this.access.profile(user);
    this.access.assertDoctor(p);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsClinicalConsultation.findMany({
      where: { tenantId, userId },
      orderBy: { consultedAt: 'desc' },
      take: 100,
    });
    await this.audit.log(user.id, 'READ', HS_AUDIT.CLINICAL_CONSULTATION, String(userId), {
      count: rows.length,
    });
    return rows.map(r => ({
      id: r.id,
      consultedAt: r.consultedAt,
      doctorId: r.doctorId,
      referral: r.referral,
      notes: decryptPii(r.notesEnc),
    }));
  }
}
