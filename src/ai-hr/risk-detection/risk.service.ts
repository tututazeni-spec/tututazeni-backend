// src/ai-hr/risk-detection/risk.service.ts
// 16.12 AI Risk Detection. Os sinais são detectados por regras e estatística no servidor, sobre
// dados agregados ou operacionais (nunca perfis de pessoas, nunca dados clínicos/denúncias/
// disciplinar). Cada sinal explica o que foi detectado, porquê é invulgar, os dados envolvidos, a
// severidade e a acção sugerida, e segue uma fila de revisão humana. Não há acções automáticas.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AiRiskStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { Role } from '../../auth/enums/role.enum';
import { AiSettingsService } from '../core/ai-settings.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { detectPayroll, detectSla, detectUnusualAccess } from './risk-ops-detectors';
import { UpdateFeatureDto } from '../core/ai-hr.dto';
import { AI_ADMIN_ROLES, AI_AUDIT_ROLES } from '../core/ai-hr.constants';
import {
  AssignRiskSignalDto,
  ReviewRiskSignalDto,
  RiskSignalsQueryDto,
  UpdateRiskConfigDto,
} from './risk.dto';
import { RISK_DISCLAIMER, RISK_FEATURE, RISK_LIMITS } from './risk.constants';
import {
  RISK_CATEGORY,
  RISK_TYPES,
  RISK_TYPE_LABEL,
  RiskConfig,
  RiskSeverity,
  RiskType,
  TypeFeedback,
  canTransition,
  containsForbidden,
  dedupeKey,
  learningFactor,
  needsComment,
  parseRiskConfig,
  precisionOf,
  severityByRatio,
  thresholdFactor,
} from './risk-logic';
import { mean, round, stdev } from '../workforce-analytics/workforce-logic';

const AUDIT_ENTITY = 'AiRiskSignal';
const VIEW_ROLES: readonly string[] = [...AI_AUDIT_ROLES, Role.DIRECTOR];
const MANAGE_ROLES: readonly string[] = AI_ADMIN_ROLES;

interface Candidate {
  type: RiskType;
  severity: RiskSeverity;
  title: string;
  explanation: string;
  data: Record<string, unknown>;
  suggestedAction: string;
  anchor: string;
}

const periodKey = (d = new Date()): string =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const SEV_ORDER: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

@Injectable()
export class RiskDetectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private role(user: CurrentUserData): string {
    return user.role?.name ?? '';
  }

  private assertCanView(user: CurrentUserData): void {
    if (!VIEW_ROLES.includes(this.role(user))) {
      throw new ForbiddenException('O seu perfil não tem acesso aos sinais de risco.');
    }
  }

  private assertCanManage(user: CurrentUserData): void {
    if (!MANAGE_ROLES.includes(this.role(user))) {
      throw new ForbiddenException('O seu perfil não pode analisar nem decidir sinais de risco.');
    }
  }

  private async blocked(tenantId: string): Promise<string | null> {
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(RISK_FEATURE, tenantId),
    ]);
    if (s.killSwitch) return 'A IA está desactivada pelo administrador.';
    if (!feat.enabled) return 'Esta funcionalidade de IA não está activa.';
    return null;
  }

  private async config(tenantId: string): Promise<RiskConfig> {
    const feat = await this.settings.getFeature(RISK_FEATURE, tenantId);
    return parseRiskConfig(feat.options);
  }

  /** Decisões dos últimos 90 dias por tipo → aprendizagem com falsos positivos. */
  private async feedbackByType(tenantId: string): Promise<Map<string, TypeFeedback>> {
    const since = new Date(Date.now() - RISK_LIMITS.learningDays * 86_400_000);
    const rows = await this.prisma.aiRiskSignal.findMany({
      where: {
        tenantId,
        updatedAt: { gt: since },
        status: { in: ['CONFIRMED', 'FALSE_POSITIVE', 'RESOLVED'] },
      },
      select: { type: true, status: true },
      take: 5000,
    });
    const out = new Map<string, TypeFeedback>();
    for (const r of rows) {
      const f = out.get(r.type) ?? { confirmed: 0, falsePositive: 0, resolved: 0 };
      if (r.status === 'CONFIRMED') f.confirmed++;
      else if (r.status === 'FALSE_POSITIVE') f.falsePositive++;
      else f.resolved++;
      out.set(r.type, f);
    }
    return out;
  }

  // ── Detectores (cada um devolve candidatos agregados) ──────────────────────
  private async detectDocuments(cfg: RiskConfig, factor: number): Promise<Candidate[]> {
    const days = Math.round(cfg.thresholds.docExpiryDays * factor);
    const limit = new Date(Date.now() + days * 86_400_000);
    const docs = await this.prisma.employeeDocument.findMany({
      where: { status: 'ACTIVE', deletedAt: null, expiresAt: { not: null, lte: limit } },
      select: { type: true, expiresAt: true },
      take: 20_000,
    });
    const byType = new Map<string, { overdue: number; soon: number }>();
    const now = Date.now();
    for (const d of docs) {
      if (containsForbidden(d.type)) continue;
      const g = byType.get(d.type) ?? { overdue: 0, soon: 0 };
      if ((d.expiresAt as Date).getTime() < now) g.overdue++;
      else g.soon++;
      byType.set(d.type, g);
    }
    return [...byType.entries()].map(([type, g]) => ({
      type: 'DOC_EXPIRY' as const,
      severity:
        g.overdue > 0
          ? severityByRatio(1 + (g.overdue / Math.max(g.soon + g.overdue, 1)) * 2)
          : 'LOW',
      title: `Documentos «${type}»: ${g.overdue} vencidos e ${g.soon} a vencer em ${days} dias`,
      explanation: `Há ${g.overdue + g.soon} documentos do tipo «${type}» vencidos ou a vencer nos próximos ${days} dias. Documentos fora de prazo podem causar incumprimento.`,
      data: { documentType: type, overdue: g.overdue, expiringSoon: g.soon, windowDays: days },
      suggestedAction:
        'Pedir a renovação aos responsáveis e actualizar as datas de validade no cadastro.',
      anchor: `${type}|${periodKey()}`,
    }));
  }

  private async groupRows(sql: Prisma.Sql) {
    return this.prisma.$queryRaw<
      { dept: number | null; name: string | null; n: bigint; a: bigint; b: bigint }[]
    >(sql);
  }

  private async detectAbsenteeism(
    cfg: RiskConfig,
    factor: number,
    minGroup: number,
  ): Promise<Candidate[]> {
    const rise = cfg.thresholds.absenteeismRisePoints * factor;
    const rows = await this.groupRows(Prisma.sql`
      SELECT u."departmentId" AS dept, d."name" AS name, COUNT(DISTINCT u."id") AS n,
        COUNT(*) FILTER (WHERE a."status"::text = 'ABSENT' AND a."date" >= now() - interval '30 days') AS a,
        COUNT(*) FILTER (WHERE a."date" >= now() - interval '30 days') AS b
      FROM "attendance_records" a
      JOIN "User" u ON u."id" = a."userId"
      LEFT JOIN "Department" d ON d."id" = u."departmentId"
      WHERE a."date" >= now() - interval '30 days' AND u."departmentId" IS NOT NULL
      GROUP BY 1, 2`);
    const base = await this.groupRows(Prisma.sql`
      SELECT u."departmentId" AS dept, d."name" AS name, COUNT(DISTINCT u."id") AS n,
        COUNT(*) FILTER (WHERE a."status"::text = 'ABSENT') AS a, COUNT(*) AS b
      FROM "attendance_records" a
      JOIN "User" u ON u."id" = a."userId"
      LEFT JOIN "Department" d ON d."id" = u."departmentId"
      WHERE a."date" >= now() - interval '120 days' AND a."date" < now() - interval '30 days'
        AND u."departmentId" IS NOT NULL
      GROUP BY 1, 2`);
    const prev = new Map(base.map(r => [r.dept, r]));
    const out: Candidate[] = [];
    for (const r of rows) {
      if (Number(r.n) < minGroup || Number(r.b) === 0) continue;
      const cur = (Number(r.a) / Number(r.b)) * 100;
      const p = prev.get(r.dept);
      const ref = p && Number(p.b) > 0 ? (Number(p.a) / Number(p.b)) * 100 : 0;
      const diff = cur - ref;
      if (diff < rise) continue;
      out.push({
        type: 'ABSENTEEISM_SPIKE',
        severity: severityByRatio(diff / rise),
        title: `Absentismo a subir em ${r.name ?? 'departamento'}`,
        explanation: `O absentismo de ${r.name} nos últimos 30 dias (${round(cur, 1)}%) está ${round(diff, 1)} pontos acima da média dos 90 dias anteriores (${round(ref, 1)}%).`,
        data: {
          department: r.name,
          people: Number(r.n),
          last30dPct: round(cur, 1),
          previousPct: round(ref, 1),
        },
        suggestedAction:
          'Confirmar se há causas conhecidas (sazonalidade, eventos) e falar com a chefia da área.',
        anchor: `${r.dept}|${periodKey()}`,
      });
    }
    return out;
  }

  private async detectOvertime(
    cfg: RiskConfig,
    factor: number,
    minGroup: number,
  ): Promise<Candidate[]> {
    const limit = cfg.thresholds.overtimeHoursPerPerson * factor;
    const rows = await this.groupRows(Prisma.sql`
      SELECT u."departmentId" AS dept, d."name" AS name, COUNT(DISTINCT u."id") AS n,
        COALESCE(SUM(a."overtimeMinutes"), 0) AS a, 0 AS b
      FROM "attendance_records" a
      JOIN "User" u ON u."id" = a."userId"
      LEFT JOIN "Department" d ON d."id" = u."departmentId"
      WHERE a."date" >= now() - interval '30 days' AND u."departmentId" IS NOT NULL
      GROUP BY 1, 2`);
    const out: Candidate[] = [];
    for (const r of rows) {
      const n = Number(r.n);
      if (n < minGroup) continue;
      const perPerson = Number(r.a) / 60 / n;
      if (perPerson < limit) continue;
      out.push({
        type: 'OVERTIME_EXCESS',
        severity: severityByRatio(perPerson / limit),
        title: `Horas extra elevadas em ${r.name ?? 'departamento'}`,
        explanation: `Em média, cada pessoa de ${r.name} fez ${round(perPerson, 1)} h extra nos últimos 30 dias (limiar ${round(limit, 1)} h).`,
        data: {
          department: r.name,
          people: n,
          avgOvertimeHours: round(perPerson, 1),
          threshold: round(limit, 1),
        },
        suggestedAction:
          'Rever a carga de trabalho e a dimensão da equipa; considerar reforço ou redistribuição.',
        anchor: `${r.dept}|${periodKey()}`,
      });
    }
    return out;
  }

  private async detectLongDays(
    cfg: RiskConfig,
    factor: number,
    minGroup: number,
  ): Promise<Candidate[]> {
    const minutes = cfg.thresholds.longDayMinutes;
    const limit = Math.max(1, Math.round(cfg.thresholds.longDaysPerGroup * factor));
    const rows = await this.groupRows(Prisma.sql`
      SELECT u."departmentId" AS dept, d."name" AS name, COUNT(DISTINCT u."id") AS n,
        COUNT(*) FILTER (WHERE COALESCE(a."workMinutes", 0) > ${minutes}) AS a, 0 AS b
      FROM "attendance_records" a
      JOIN "User" u ON u."id" = a."userId"
      LEFT JOIN "Department" d ON d."id" = u."departmentId"
      WHERE a."date" >= now() - interval '30 days' AND u."departmentId" IS NOT NULL
      GROUP BY 1, 2`);
    return rows
      .filter(r => Number(r.n) >= minGroup && Number(r.a) >= limit)
      .map(r => ({
        type: 'REST_VIOLATION' as const,
        severity: severityByRatio(Number(r.a) / limit),
        title: `Dias de trabalho muito longos em ${r.name ?? 'departamento'}`,
        explanation: `Houve ${Number(r.a)} registos com mais de ${Math.round(minutes / 60)} h de trabalho em ${r.name} nos últimos 30 dias, o que pode indicar falhas no descanso.`,
        data: {
          department: r.name,
          people: Number(r.n),
          longDays: Number(r.a),
          dayLimitHours: Math.round(minutes / 60),
        },
        suggestedAction:
          'Verificar escalas e registos de ponto e garantir os períodos mínimos de descanso.',
        anchor: `${r.dept}|${periodKey()}`,
      }));
  }

  private async detectExits(cfg: RiskConfig, factor: number): Promise<Candidate[]> {
    const users = await this.prisma.user.findMany({
      where: { exitDate: { not: null, gte: new Date(Date.now() - 400 * 86_400_000) } },
      select: { exitDate: true },
      take: 20_000,
    });
    const now = new Date();
    const buckets: number[] = Array(13).fill(0);
    for (const u of users) {
      const months =
        (now.getUTCFullYear() - (u.exitDate as Date).getUTCFullYear()) * 12 +
        now.getUTCMonth() -
        (u.exitDate as Date).getUTCMonth();
      if (months >= 0 && months <= 12) buckets[months]++;
    }
    const current = buckets[0];
    const history = buckets.slice(1);
    const m = mean(history);
    const sd = stdev(history);
    const limit = m + cfg.thresholds.exitsSd * factor * Math.max(sd, 1);
    if (history.every(v => v === 0) || current <= limit || current < 3) return [];
    return [
      {
        type: 'ABNORMAL_EXITS',
        severity: severityByRatio(current / Math.max(limit, 1)),
        title: 'Saídas este mês acima do habitual',
        explanation: `Houve ${current} saídas este mês, acima do esperado (média ${round(m, 1)} por mês nos 12 meses anteriores).`,
        data: {
          exitsThisMonth: current,
          monthlyAverage: round(m, 1),
          expectedMax: round(limit, 1),
        },
        suggestedAction: 'Analisar os motivos agregados das saídas e as áreas mais afectadas.',
        anchor: periodKey(),
      },
    ];
  }

  private async detectCriticalPositions(): Promise<Candidate[]> {
    const positions = await this.prisma.criticalPosition.findMany({
      select: {
        id: true,
        minSuccessorsRequired: true,
        keyPersonRisk: true,
        position: { select: { name: true } },
        _count: { select: { successionPlans: true } },
      },
      take: 2000,
    });
    return positions
      .filter(p => p._count.successionPlans < p.minSuccessorsRequired)
      .map(p => ({
        type: 'CRITICAL_WITHOUT_SUCCESSOR' as const,
        severity: (p._count.successionPlans === 0
          ? p.keyPersonRisk
            ? 'CRITICAL'
            : 'HIGH'
          : 'MEDIUM') as RiskSeverity,
        title: `Posição crítica «${p.position.name}» sem sucessores suficientes`,
        explanation: `A posição tem ${p._count.successionPlans} sucessor(es) identificado(s) e precisa de pelo menos ${p.minSuccessorsRequired}.`,
        data: {
          position: p.position.name,
          successors: p._count.successionPlans,
          required: p.minSuccessorsRequired,
        },
        suggestedAction: 'Identificar e preparar sucessores no plano de sucessão.',
        anchor: `${p.id}`,
      }));
  }

  private async detectDataInconsistencies(): Promise<Candidate[]> {
    const rows = await this.prisma.$queryRaw<
      { nodept: bigint; exitbefore: bigint; exitactive: bigint }[]
    >(Prisma.sql`
      SELECT
        COUNT(*) FILTER (WHERE "active" = true AND "departmentId" IS NULL) AS nodept,
        COUNT(*) FILTER (WHERE "exitDate" IS NOT NULL AND "hireDate" IS NOT NULL AND "exitDate" < "hireDate") AS exitbefore,
        COUNT(*) FILTER (WHERE "active" = true AND "exitDate" IS NOT NULL AND "exitDate" < now()) AS exitactive
      FROM "User"`);
    const r = rows[0];
    const items: { key: string; n: number; text: string }[] = [
      { key: 'nodept', n: Number(r?.nodept ?? 0), text: 'colaboradores activos sem departamento' },
      {
        key: 'exitbefore',
        n: Number(r?.exitbefore ?? 0),
        text: 'registos com data de saída anterior à admissão',
      },
      {
        key: 'exitactive',
        n: Number(r?.exitactive ?? 0),
        text: 'colaboradores com data de saída já passada mas ainda activos',
      },
    ];
    return items
      .filter(i => i.n > 0)
      .map(i => ({
        type: 'DATA_INCONSISTENCY' as const,
        severity: (i.n >= 50 ? 'HIGH' : i.n >= 10 ? 'MEDIUM' : 'LOW') as RiskSeverity,
        title: `Cadastro: ${i.n} ${i.text}`,
        explanation: `Foram encontrados ${i.n} ${i.text}. Inconsistências de cadastro afectam relatórios, folha e previsões.`,
        data: { check: i.key, count: i.n },
        suggestedAction: 'Corrigir os registos no cadastro de colaboradores.',
        anchor: `${i.key}|${periodKey()}`,
      }));
  }

  /** Utilizadores de RH/Administração activos (quem revê sinais). */
  private async reviewers(): Promise<number[]> {
    const rows = await this.prisma.user.findMany({
      where: { active: true, role: { name: { in: [...MANAGE_ROLES] } } },
      select: { id: true },
      take: 50,
    });
    return rows.map(r => r.id);
  }

  /** Notificação genérica (sem dados sensíveis); uma falha aqui nunca bloqueia a detecção. */
  private async notify(userIds: number[], title: string, message: string): Promise<void> {
    for (const userId of userIds) {
      try {
        await this.notifications.send({
          userId,
          type: 'AI_RISK_SIGNAL',
          title,
          message,
          priority: 'HIGH',
          category: 'SYSTEM',
          actionUrl: '/ai-hr',
          actionLabel: 'Abrir riscos',
        });
      } catch {
        // sem notificação: o sinal continua visível no painel
      }
    }
  }

  // ── Execução ───────────────────────────────────────────────────────────────
  async scan(user: CurrentUserData) {
    this.assertCanManage(user);
    const tenantId = await this.settings.resolveTenantId();
    const block = await this.blocked(tenantId);
    if (block) return { ok: false as const, status: 'BLOCKED' as const, message: block };
    const s = await this.settings.get(tenantId);
    const cfg = await this.config(tenantId);
    const fb = await this.feedbackByType(tenantId);
    const factor = (t: RiskType) =>
      thresholdFactor(
        t,
        cfg,
        learningFactor(fb.get(t) ?? { confirmed: 0, falsePositive: 0, resolved: 0 }),
      );
    const on = (t: RiskType) => !cfg.disabled.includes(t);

    const [docs, absent, overtime, longDays, exits, critical, data, sla, payroll, access] =
      await Promise.all([
        on('DOC_EXPIRY') ? this.detectDocuments(cfg, factor('DOC_EXPIRY')) : [],
        on('ABSENTEEISM_SPIKE')
          ? this.detectAbsenteeism(cfg, factor('ABSENTEEISM_SPIKE'), s.minGroupSize)
          : [],
        on('OVERTIME_EXCESS')
          ? this.detectOvertime(cfg, factor('OVERTIME_EXCESS'), s.minGroupSize)
          : [],
        on('REST_VIOLATION')
          ? this.detectLongDays(cfg, factor('REST_VIOLATION'), s.minGroupSize)
          : [],
        on('ABNORMAL_EXITS') ? this.detectExits(cfg, factor('ABNORMAL_EXITS')) : [],
        on('CRITICAL_WITHOUT_SUCCESSOR') ? this.detectCriticalPositions() : [],
        on('DATA_INCONSISTENCY') ? this.detectDataInconsistencies() : [],
        on('SLA_AT_RISK') ? detectSla(this.prisma, cfg, factor('SLA_AT_RISK')) : [],
        on('PAYROLL_ANOMALY') ? detectPayroll(this.prisma, cfg, factor('PAYROLL_ANOMALY')) : [],
        on('UNUSUAL_ACCESS') ? detectUnusualAccess(this.prisma, cfg, factor('UNUSUAL_ACCESS')) : [],
      ]);
    const candidates = [
      ...docs,
      ...absent,
      ...overtime,
      ...longDays,
      ...exits,
      ...critical,
      ...data,
      ...sla,
      ...payroll,
      ...access,
    ].slice(0, RISK_LIMITS.maxSignalsPerScan);

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let newCritical = 0;
    for (const c of candidates) {
      const key = dedupeKey(c.type, c.anchor);
      const existing = await this.prisma.aiRiskSignal.findUnique({
        where: { tenantId_dedupeKey: { tenantId, dedupeKey: key } },
        select: { id: true, status: true },
      });
      if (existing && (existing.status === 'FALSE_POSITIVE' || existing.status === 'RESOLVED')) {
        skipped++; // respeita a decisão humana para o mesmo período
        continue;
      }
      const base = {
        category: RISK_CATEGORY[c.type],
        type: c.type,
        severity: c.severity,
        title: c.title.slice(0, 250),
        explanation: c.explanation,
        data: c.data as Prisma.InputJsonValue,
        suggestedAction: c.suggestedAction,
      };
      if (existing) {
        await this.prisma.aiRiskSignal.update({ where: { id: existing.id }, data: base });
        updated++;
      } else {
        await this.prisma.aiRiskSignal.create({ data: { ...base, tenantId, dedupeKey: key } });
        created++;
        if (c.severity === 'HIGH' || c.severity === 'CRITICAL') newCritical++;
      }
    }
    if (newCritical > 0) {
      const managers = await this.reviewers();
      await this.notify(
        managers,
        'Novos sinais de risco para rever',
        `Há ${newCritical} novo(s) sinal(is) de severidade alta ou crítica à espera de revisão.`,
      );
    }
    await this.audit.logEntity(user.id, 'SCAN', AUDIT_ENTITY, 'scan', {
      created,
      updated,
      skipped,
    });
    return {
      ok: true as const,
      created,
      updated,
      skipped,
      notified: newCritical > 0,
      disclaimer: RISK_DISCLAIMER,
    };
  }

  // ── Leitura ────────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(RISK_FEATURE, tenantId),
    ]);
    const role = this.role(user);
    const canView = VIEW_ROLES.includes(role);
    const base = {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canView,
      canManage: MANAGE_ROLES.includes(role),
      minGroupSize: s.minGroupSize,
      disclaimer: RISK_DISCLAIMER,
    };
    if (!canView) return { ...base, kpis: null, byCategory: [], critical: [], trend: [] };
    const since = new Date(Date.now() - RISK_LIMITS.trendWeeks * 7 * 86_400_000);
    const [all, recent] = await Promise.all([
      this.prisma.aiRiskSignal.findMany({
        where: { tenantId },
        select: {
          id: true,
          category: true,
          type: true,
          severity: true,
          status: true,
          title: true,
          createdAt: true,
          updatedAt: true,
        },
        take: 5000,
      }),
      this.prisma.aiRiskReview.findMany({
        where: { signal: { tenantId } },
        select: { createdAt: true, fromStatus: true, signal: { select: { createdAt: true } } },
        orderBy: { createdAt: 'desc' },
        take: 2000,
      }),
    ]);
    const open = all.filter(x => x.status === 'NEW' || x.status === 'IN_REVIEW');
    const confirmed = all.filter(x => x.status === 'CONFIRMED').length;
    const fp = all.filter(x => x.status === 'FALSE_POSITIVE').length;
    const resolved = all.filter(x => x.status === 'RESOLVED').length;
    const firstReviews = recent.filter(r => r.fromStatus === 'NEW');
    const hours = firstReviews.map(
      r => (r.createdAt.getTime() - r.signal.createdAt.getTime()) / 3_600_000,
    );
    const byCategory = ['CONFORMIDADE', 'PESSOAS', 'PROCESSOS', 'DADOS'].map(c => ({
      category: c,
      open: open.filter(x => x.category === c).length,
      critical: open.filter(
        x => x.category === c && (x.severity === 'CRITICAL' || x.severity === 'HIGH'),
      ).length,
    }));
    const trend = Array.from({ length: RISK_LIMITS.trendWeeks }, (_, i) => {
      const from = new Date(since.getTime() + i * 7 * 86_400_000);
      const to = new Date(from.getTime() + 7 * 86_400_000);
      return {
        weekStart: from.toISOString().slice(0, 10),
        generated: all.filter(x => x.createdAt >= from && x.createdAt < to).length,
      };
    });
    return {
      ...base,
      kpis: {
        open: open.length,
        generated: all.length,
        confirmed,
        falsePositive: fp,
        resolved,
        precision: precisionOf(confirmed, resolved, fp),
        avgHoursToReview: hours.length ? round(mean(hours), 1) : null,
        mitigated: resolved,
      },
      byCategory,
      critical: open
        .filter(x => x.severity === 'CRITICAL' || x.severity === 'HIGH')
        .sort((a, b) => SEV_ORDER[b.severity] - SEV_ORDER[a.severity])
        .slice(0, 8)
        .map(x => ({
          id: x.id,
          title: x.title,
          severity: x.severity,
          category: x.category,
          status: x.status,
        })),
      trend,
    };
  }

  async list(user: CurrentUserData, q: RiskSignalsQueryDto) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const pageSize = Math.min(q.pageSize ?? RISK_LIMITS.defaultPageSize, RISK_LIMITS.maxPageSize);
    const page = q.page ?? 1;
    const where: Prisma.AiRiskSignalWhereInput = {
      tenantId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.severity ? { severity: q.severity } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.aiRiskSignal.count({ where }),
      this.prisma.aiRiskSignal.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const items = [...rows].sort(
      (a, b) => (SEV_ORDER[b.severity] ?? 0) - (SEV_ORDER[a.severity] ?? 0),
    );
    return { total, page, pageSize, items, disclaimer: RISK_DISCLAIMER };
  }

  async detail(user: CurrentUserData, id: string) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const signal = await this.prisma.aiRiskSignal.findFirst({
      where: { id, tenantId },
      include: { reviews: { orderBy: { createdAt: 'asc' } } },
    });
    if (!signal) throw new NotFoundException('Sinal não encontrado.');
    await this.audit.logEntity(user.id, 'VIEW', AUDIT_ENTITY, id, {});
    return { signal, disclaimer: RISK_DISCLAIMER };
  }

  async assign(user: CurrentUserData, id: string, dto: AssignRiskSignalDto) {
    this.assertCanManage(user);
    const tenantId = await this.settings.resolveTenantId();
    const signal = await this.prisma.aiRiskSignal.findFirst({ where: { id, tenantId } });
    if (!signal) throw new NotFoundException('Sinal não encontrado.');
    const assignee = await this.prisma.user.findUnique({
      where: { id: dto.assigneeId },
      select: { id: true, role: { select: { name: true } } },
    });
    if (!assignee || !MANAGE_ROLES.includes(assignee.role?.name ?? '')) {
      throw new BadRequestException(
        'O responsável tem de ser um utilizador de RH ou Administração.',
      );
    }
    const row = await this.prisma.aiRiskSignal.update({
      where: { id },
      data: { assigneeId: dto.assigneeId },
    });
    await this.audit.logEntity(user.id, 'ASSIGN', AUDIT_ENTITY, id, { assigneeId: dto.assigneeId });
    return { signal: row };
  }

  async review(user: CurrentUserData, id: string, dto: ReviewRiskSignalDto) {
    this.assertCanManage(user);
    const tenantId = await this.settings.resolveTenantId();
    const signal = await this.prisma.aiRiskSignal.findFirst({ where: { id, tenantId } });
    if (!signal) throw new NotFoundException('Sinal não encontrado.');
    if (!canTransition(signal.status, dto.toStatus)) {
      throw new BadRequestException('Esta mudança de estado não é permitida.');
    }
    const comment = dto.comment?.trim();
    if (needsComment(dto.toStatus) && !comment) {
      throw new BadRequestException('Indique um comentário para registar a decisão.');
    }
    if (
      (comment && containsForbidden(comment)) ||
      (dto.evidence && containsForbidden(dto.evidence))
    ) {
      throw new BadRequestException(
        'Não registe dados clínicos, denúncias ou matéria disciplinar na revisão.',
      );
    }
    const [row] = await this.prisma.$transaction([
      this.prisma.aiRiskSignal.update({
        where: { id },
        data: { status: dto.toStatus, assigneeId: signal.assigneeId ?? user.id },
      }),
      this.prisma.aiRiskReview.create({
        data: {
          signalId: id,
          reviewerId: user.id,
          fromStatus: signal.status,
          toStatus: dto.toStatus,
          comment: comment || null,
          evidence: dto.evidence?.trim() || null,
        },
      }),
    ]);
    await this.audit.logEntity(user.id, 'REVIEW', AUDIT_ENTITY, id, {
      from: signal.status,
      to: dto.toStatus,
    });
    // Só depois da validação humana há acção: avisa o responsável (texto genérico, sem dados).
    if (dto.toStatus === 'CONFIRMED' && signal.assigneeId && signal.assigneeId !== user.id) {
      await this.notify(
        [signal.assigneeId],
        'Sinal de risco confirmado',
        'Um sinal de risco que lhe está atribuído foi confirmado e precisa de acção.',
      );
    }
    return { signal: row };
  }

  /** Relatório de precisão: confirmados vs falsos positivos por tipo, e o ajuste aprendido. */
  async precision(user: CurrentUserData) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.aiRiskSignal.findMany({
      where: { tenantId },
      select: { type: true, status: true },
      take: 20_000,
    });
    const fb = await this.feedbackByType(tenantId);
    const items = RISK_TYPES.map(t => {
      const mine = rows.filter(r => r.type === t);
      const c = (s: AiRiskStatus) => mine.filter(r => r.status === s).length;
      const confirmed = c('CONFIRMED');
      const falsePositive = c('FALSE_POSITIVE');
      const resolved = c('RESOLVED');
      return {
        type: t,
        label: RISK_TYPE_LABEL[t],
        category: RISK_CATEGORY[t],
        generated: mine.length,
        confirmed,
        falsePositive,
        resolved,
        pending: mine.length - confirmed - falsePositive - resolved,
        precision: precisionOf(confirmed, resolved, falsePositive),
        learningFactor: learningFactor(
          fb.get(t) ?? { confirmed: 0, falsePositive: 0, resolved: 0 },
        ),
      };
    });
    return { items, disclaimer: RISK_DISCLAIMER };
  }

  async getConfig(user: CurrentUserData) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.config(tenantId);
    return {
      config: cfg,
      types: RISK_TYPES.map(t => ({
        type: t,
        label: RISK_TYPE_LABEL[t],
        category: RISK_CATEGORY[t],
      })),
      canManage: MANAGE_ROLES.includes(this.role(user)),
    };
  }

  async updateConfig(user: CurrentUserData, dto: UpdateRiskConfigDto) {
    this.assertCanManage(user);
    const tenantId = await this.settings.resolveTenantId();
    const current = await this.config(tenantId);
    const next = parseRiskConfig({
      sensitivity: dto.sensitivity ?? current.sensitivity,
      thresholds: { ...current.thresholds, ...(dto.thresholds ?? {}) },
      disabled: dto.disabled ?? current.disabled,
    });
    await this.settings.updateFeature(user, RISK_FEATURE, {
      options: next,
    } as unknown as UpdateFeatureDto);
    return { config: next };
  }
}
