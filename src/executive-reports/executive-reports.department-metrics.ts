// Comparações adicionais do separador "Departamentos & Unidades": uma consulta
// por fonte para todos os departamentos, agregada em memória. Só agregados;
// médias de desempenho e de custo são ocultadas em grupos pequenos, onde
// revelariam o valor de uma pessoa.

import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/** Abaixo disto não se publicam médias sensíveis (mesmo limiar da Central). */
const MIN_GROUP = 5;
const YEAR_MS = 365.25 * 86_400_000;

export interface DepartmentExtras {
  hires: number;
  exits: number;
  seniorityYears: number | null;
  trainingHours: number | null;
  trainingParticipation: number | null;
  certificates: number;
  competencyCoverage: number | null;
  competencyGaps: number | null;
  reviewCompletion: number | null;
  reviewScore: number | null;
  pdiCoverage: number | null;
  onboardingInProgress: number;
  pendingLeave: number;
  leaveDays: number | null;
  lateHours: number | null;
  overtimeHours: number | null;
  incidents: number;
  /** Só para quem pode ver dados salariais. */
  avgCost?: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const ratio = (num: number, den: number) => (den > 0 ? round1(num / den) : null);
const pct = (num: number, den: number) => (den > 0 ? round1((num / den) * 100) : null);
const sum = <T>(rows: T[], pick: (r: T) => number) => rows.reduce((s, r) => s + pick(r), 0);
const people = <T extends { userId: number | null }>(rows: T[]) =>
  new Set(rows.map(r => r.userId)).size;

function monthsOf(start: Date, end: Date): string[] {
  const out: string[] = [];
  const last = end > new Date() ? new Date() : end;
  const d = new Date(start.getFullYear(), start.getMonth(), 1);
  while (d <= last && out.length < 60) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    d.setMonth(d.getMonth() + 1);
  }
  return out;
}

export async function loadDepartmentExtras(
  prisma: PrismaService,
  base: Prisma.UserWhereInput,
  departmentIds: number[],
  range: { start: Date; end: Date },
  canSeeRestricted: boolean,
): Promise<Map<number, DepartmentExtras>> {
  const scope: Prisma.UserWhereInput = { AND: [base, { departmentId: { in: departmentIds } }] };
  const between = { gte: range.start, lte: range.end };

  // Inclui quem já saiu: conta para admissões e saídas do período.
  const users = await prisma.read.user.findMany({
    where: scope,
    select: { id: true, departmentId: true, hireDate: true, exitDate: true, active: true },
  });
  const activeIds = users.filter(u => u.active).map(u => u.id);
  const own = { userId: { in: activeIds } };

  const [
    enrollments,
    certificates,
    competencies,
    reviews,
    plans,
    onboarding,
    leaves,
    attendance,
    incidents,
    payslips,
  ] = await Promise.all([
    prisma.read.enrollment.findMany({
      where: {
        ...own,
        status: { notIn: ['CANCELLED', 'PENDING_APPROVAL'] },
        OR: [{ enrolledAt: between }, { completedAt: between }],
      },
      select: {
        userId: true,
        status: true,
        enrolledAt: true,
        completedAt: true,
        course: { select: { workloadHours: true } },
      },
    }),
    prisma.read.certificate.findMany({
      where: { ...own, issuedAt: between, status: { in: ['ACTIVE', 'EXPIRED'] } },
      select: { userId: true },
    }),
    prisma.read.userCompetency.findMany({
      where: own,
      select: { userId: true, currentLevel: true, targetLevel: true },
    }),
    prisma.read.performanceReview.findMany({
      where: { ...own, cycle: { startDate: { lte: range.end }, endDate: { gte: range.start } } },
      select: { userId: true, status: true, score: true },
    }),
    prisma.read.developmentPlan.findMany({
      where: { ...own, status: { in: ['ACTIVE', 'AT_RISK'] } },
      select: { userId: true },
    }),
    prisma.read.onboardingPlan.findMany({
      where: { ...own, status: 'IN_PROGRESS' },
      select: { userId: true },
    }),
    prisma.read.leaveRequest.findMany({
      where: {
        ...own,
        OR: [
          { status: 'PENDING' },
          { status: 'APPROVED', startDate: { lte: range.end }, endDate: { gte: range.start } },
        ],
      },
      select: { userId: true, status: true, workDays: true },
    }),
    prisma.read.attDay.groupBy({
      by: ['userId'],
      where: { ...own, date: between },
      _sum: { lateMinutes: true, overtimeMinutes: true },
    }),
    prisma.read.hsIncident.findMany({
      where: { departmentId: { in: departmentIds }, occurredAt: between },
      select: { departmentId: true },
    }),
    canSeeRestricted
      ? prisma.read.payslip.findMany({
          where: {
            ...own,
            period: { in: monthsOf(range.start, range.end) },
            status: { not: 'DRAFT' },
          },
          select: { userId: true, totalEmployerCost: true },
        })
      : Promise.resolve([]),
  ]);

  const result = new Map<number, DepartmentExtras>();
  for (const departmentId of departmentIds) {
    const members = users.filter(u => u.departmentId === departmentId);
    const active = members.filter(u => u.active);
    const ids = new Set(active.map(u => u.id));
    const of = <T extends { userId: number | null }>(rows: T[]) =>
      rows.filter(r => r.userId !== null && ids.has(r.userId));
    const inRange = (d: Date | null) => d !== null && d >= range.start && d <= range.end;
    const n = active.length;

    const enr = of(enrollments);
    const done = enr.filter(e => e.status === 'COMPLETED' && inRange(e.completedAt));
    const comp = of(competencies);
    const rev = of(reviews);
    const published = rev.filter(r => r.status === 'PUBLISHED' || r.status === 'FINALIZED');
    const scored = published.filter(r => r.score !== null);
    const lv = of(leaves);
    const att = of(attendance);
    const hired = active.filter(u => u.hireDate !== null);
    const now = Math.min(range.end.getTime(), Date.now());

    result.set(departmentId, {
      hires: members.filter(u => inRange(u.hireDate)).length,
      exits: members.filter(u => inRange(u.exitDate)).length,
      seniorityYears: ratio(
        sum(hired, u => (now - u.hireDate.getTime()) / YEAR_MS),
        hired.length,
      ),
      trainingHours: ratio(
        sum(done, e => e.course?.workloadHours ?? 0),
        n,
      ),
      trainingParticipation: pct(people(enr.filter(e => inRange(e.enrolledAt))), n),
      certificates: of(certificates).length,
      competencyCoverage: pct(people(comp), n),
      competencyGaps: pct(
        people(comp.filter(c => c.targetLevel !== null && c.currentLevel < c.targetLevel)),
        people(comp),
      ),
      reviewCompletion: pct(published.length, rev.length),
      reviewScore:
        people(scored) >= MIN_GROUP
          ? ratio(
              sum(scored, r => r.score ?? 0),
              scored.length,
            )
          : null,
      pdiCoverage: pct(people(of(plans)), n),
      onboardingInProgress: of(onboarding).length,
      pendingLeave: lv.filter(l => l.status === 'PENDING').length,
      leaveDays: ratio(
        sum(
          lv.filter(l => l.status === 'APPROVED'),
          l => l.workDays,
        ),
        n,
      ),
      lateHours: ratio(sum(att, a => a._sum.lateMinutes ?? 0) / 60, n),
      overtimeHours: ratio(sum(att, a => a._sum.overtimeMinutes ?? 0) / 60, n),
      incidents: incidents.filter(i => i.departmentId === departmentId).length,
      ...(canSeeRestricted
        ? {
            avgCost:
              people(of(payslips)) >= MIN_GROUP
                ? ratio(
                    sum(of(payslips), p => p.totalEmployerCost),
                    people(of(payslips)),
                  )
                : null,
          }
        : {}),
    });
  }
  return result;
}
