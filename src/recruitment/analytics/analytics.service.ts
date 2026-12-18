// src/recruitment/analytics/analytics.service.ts
// Aba 2.12 — Analytics de recrutamento: tempos, custos, funil, fontes, aceitação de
// propostas e retenção inicial. Só dados agregados (nenhum candidato identificado).
// Diversidade: o sistema NÃO recolhe género/idade/etnia de candidatos (minimização e
// não-discriminação), por isso não há indicadores de diversidade — ver SUGESTÃO no relatório.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { isRecruitmentAdmin, roleNameOf } from '../recruitment-access';
import { AnalyticsQueryDto } from './analytics.dto';

const DAY_MS = 86_400_000;
const RETENTION_DAYS = 90;
const FUNNEL_ROWS = 20_000;

const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]): number | null =>
  xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null;

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
  ) {}

  async overview(user: CurrentUserData, q: AnalyticsQueryDto) {
    this.assertCanRead(user);
    const tenantId = await this.settings.resolveTenantId();
    const from = q.from ? new Date(q.from) : new Date(Date.now() - 180 * DAY_MS);
    const to = q.to ? new Date(q.to) : new Date();
    const vacancyWhere: Prisma.VacancyWhereInput = { tenantId };
    if (q.departmentId) vacancyWhere.departmentId = q.departmentId;
    if (q.recruiterId) vacancyWhere.recruiterId = q.recruiterId;
    if (q.vacancyId) vacancyWhere.id = q.vacancyId;
    if (q.channel) vacancyWhere.channels = { some: { type: q.channel } };
    const appWhere: Prisma.JobApplicationWhereInput = {
      tenantId,
      appliedAt: { gte: from, lte: to },
      vacancy: vacancyWhere,
    };

    const [vacancies, filledVacancies, applications, hired, offers, channels] = await Promise.all([
      this.prisma.vacancy.findMany({
        where: { ...vacancyWhere, createdAt: { gte: from, lte: to } },
        select: { id: true, status: true, departmentId: true, recruiterId: true },
      }),
      this.prisma.vacancy.findMany({
        where: { ...vacancyWhere, status: 'FILLED', closedAt: { gte: from, lte: to } },
        select: { openingDate: true, publishedAt: true, createdAt: true, closedAt: true },
      }),
      this.prisma.jobApplication.findMany({
        where: appWhere,
        select: { id: true, status: true, candidate: { select: { source: true } } },
        take: FUNNEL_ROWS,
      }),
      this.prisma.jobApplication.findMany({
        where: { ...appWhere, status: 'HIRED' },
        select: { appliedAt: true, lastActivityAt: true, vacancyId: true },
      }),
      this.prisma.jobOffer.findMany({
        where: {
          tenantId,
          createdAt: { gte: from, lte: to },
          application: { vacancy: vacancyWhere },
        },
        select: { status: true, hiredUserId: true, respondedAt: true },
      }),
      this.prisma.vacancyChannel.findMany({
        where: { tenantId, vacancy: { ...vacancyWhere, createdAt: { gte: from, lte: to } } },
        select: { type: true, cost: true, vacancyId: true },
      }),
    ]);

    // Tempos
    const timeToFill = avg(
      filledVacancies.map(v => {
        const start = v.openingDate ?? v.publishedAt ?? v.createdAt;
        return ((v.closedAt as Date).getTime() - start.getTime()) / DAY_MS;
      }),
    );
    const timeToHire = avg(
      hired.map(h => (h.lastActivityAt.getTime() - h.appliedAt.getTime()) / DAY_MS),
    );

    // Custos
    const totalCost = channels.reduce((s, c) => s + Number(c.cost), 0);
    const costByType = new Map<string, number>();
    for (const c of channels)
      costByType.set(c.type, (costByType.get(c.type) ?? 0) + Number(c.cost));
    const costPerHire = hired.length ? Math.round(totalCost / hired.length) : null;

    // Fontes
    const bySource = new Map<string, { applications: number; hires: number }>();
    for (const a of applications) {
      const k = a.candidate.source;
      const cur = bySource.get(k) ?? { applications: 0, hires: 0 };
      cur.applications++;
      if (a.status === 'HIRED') cur.hires++;
      bySource.set(k, cur);
    }

    // Ofertas
    const closed = offers.filter(o => ['ACCEPTED', 'DECLINED', 'EXPIRED'].includes(o.status));
    const accepted = offers.filter(o => o.status === 'ACCEPTED');
    const offerAcceptanceRate = closed.length
      ? Math.round((accepted.length / closed.length) * 100)
      : null;

    // Retenção nos primeiros 90 dias (só contratações com 90+ dias).
    const userIds = offers
      .filter(
        o =>
          o.hiredUserId &&
          o.respondedAt &&
          Date.now() - o.respondedAt.getTime() >= RETENTION_DAYS * DAY_MS,
      )
      .map(o => o.hiredUserId as number);
    let retention90: number | null = null;
    if (userIds.length > 0) {
      const stillActive = await this.prisma.user.count({
        where: { id: { in: userIds }, active: true },
      });
      retention90 = Math.round((stillActive / userIds.length) * 100);
    }

    return {
      period: { from, to },
      kpis: {
        timeToFillDays: timeToFill,
        timeToHireDays: timeToHire,
        costPerHire,
        totalCost,
        offerAcceptanceRate,
        retention90,
        hires: hired.length,
        applications: applications.length,
        openVacancies: vacancies.filter(v => v.status === 'PUBLISHED').length,
      },
      funnel: await this.funnel(tenantId, from, to, vacancyWhere),
      bySource: [...bySource.entries()]
        .map(([source, v]) => ({ source, ...v }))
        .sort((a, b) => b.applications - a.applications),
      costByChannel: [...costByType.entries()]
        .map(([type, cost]) => ({ type, cost }))
        .sort((a, b) => b.cost - a.cost),
      vacanciesByStatus: this.count(vacancies.map(v => v.status)),
      vacanciesByDepartment: this.count(
        vacancies.map(v => String(v.departmentId ?? 'sem departamento')),
      ),
      vacanciesByRecruiter: this.count(
        vacancies.map(v => String(v.recruiterId ?? 'sem recrutador')),
      ),
      diversity: null as null,
    };
  }

  /** CSV agregado (vírgula como separador — mesma convenção do frontend/parseCsv). */
  async csv(user: CurrentUserData, q: AnalyticsQueryDto): Promise<string> {
    const o = await this.overview(user, q);
    const k = o.kpis;
    const cell = (v: unknown): string => {
      const t = v === null || v === undefined ? '' : String(v);
      return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const row = (...cols: unknown[]) => cols.map(cell).join(',');
    return [
      row('Indicador', 'Valor'),
      row('Tempo médio de preenchimento (dias)', k.timeToFillDays),
      row('Tempo médio até contratar (dias)', k.timeToHireDays),
      row('Custo por contratação', k.costPerHire),
      row('Custo total de canais', k.totalCost),
      row('Taxa de aceitação de propostas (%)', k.offerAcceptanceRate),
      row('Retenção aos 90 dias (%)', k.retention90),
      row('Contratações', k.hires),
      row('Candidaturas', k.applications),
      row(''),
      row('Etapa', 'Candidaturas'),
      ...o.funnel.map(f => row(f.stage, f.count)),
      row(''),
      row('Fonte', 'Candidaturas', 'Contratações'),
      ...o.bySource.map(s => row(s.source, s.applications, s.hires)),
      row(''),
      row('Canal', 'Custo'),
      ...o.costByChannel.map(c => row(c.type, c.cost)),
    ].join('\r\n');
  }

  /** Candidaturas distintas que chegaram a cada tipo de etapa (ordem do pipeline). */
  private async funnel(
    tenantId: string,
    from: Date,
    to: Date,
    vacancyWhere: Prisma.VacancyWhereInput,
  ) {
    const history = await this.prisma.applicationStageHistory.findMany({
      where: {
        tenantId,
        toStageId: { not: null },
        application: { appliedAt: { gte: from, lte: to }, vacancy: vacancyWhere },
      },
      select: { applicationId: true, toStageId: true },
      take: FUNNEL_ROWS,
    });
    const stageIds = [...new Set(history.map(h => h.toStageId as string))];
    const stages = stageIds.length
      ? await this.prisma.applicationStage.findMany({
          where: { id: { in: stageIds } },
          select: { id: true, name: true, kind: true, order: true },
        })
      : [];
    const byId = new Map(stages.map(s => [s.id, s]));
    // Agrupa por nome da etapa (as etapas por omissão repetem-se em todas as vagas).
    const reached = new Map<string, { order: number; apps: Set<string> }>();
    for (const h of history) {
      const s = byId.get(h.toStageId as string);
      if (!s) continue;
      const cur = reached.get(s.name) ?? { order: s.order, apps: new Set<string>() };
      cur.apps.add(h.applicationId);
      reached.set(s.name, cur);
    }
    return [...reached.entries()]
      .sort((a, b) => a[1].order - b[1].order)
      .map(([stage, v]) => ({ stage, count: v.apps.size }));
  }

  private count(values: string[]) {
    const m = new Map<string, number>();
    for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
    return [...m.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count);
  }

  private assertCanRead(user: CurrentUserData) {
    const role = roleNameOf(user);
    if (isRecruitmentAdmin(user) || role === 'AUDITOR' || role === 'DIRECTOR') return;
    throw new ForbiddenException('Sem acesso aos indicadores de recrutamento.');
  }
}
