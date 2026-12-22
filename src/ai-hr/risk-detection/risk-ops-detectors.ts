// src/ai-hr/risk-detection/risk-ops-detectors.ts
// 16.12 — detectores de processos e dados: SLA de suporte, anomalias na folha e acessos incomuns
// a recibos. Devolvem só agregados (contagens e percentagens), nunca quem fez o quê.
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RiskConfig, RiskSeverity, RiskType, severityByRatio } from './risk-logic';
import { round } from '../workforce-analytics/workforce-logic';

export interface OpsCandidate {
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

export async function detectSla(
  prisma: PrismaService,
  cfg: RiskConfig,
  factor: number,
): Promise<OpsCandidate[]> {
  const warnMs = cfg.thresholds.slaWarningHours * factor * 3_600_000;
  const now = Date.now();
  const open = await prisma.supportTicket.findMany({
    where: {
      status: { in: ['OPEN', 'IN_PROGRESS'] },
      firstRespondedAt: null,
      firstResponseDueAt: { lte: new Date(now + warnMs) },
    },
    select: { priority: true, firstResponseDueAt: true },
    take: 5000,
  });
  if (open.length === 0) return [];
  const overdue = open.filter(t => t.firstResponseDueAt.getTime() < now);
  const atRisk = open.length - overdue.length;
  const high = overdue.filter(t => t.priority === 'CRITICAL' || t.priority === 'HIGH').length;
  const severity: RiskSeverity =
    high >= 5 ? 'CRITICAL' : high > 0 ? 'HIGH' : overdue.length > 0 ? 'MEDIUM' : 'LOW';
  return [
    {
      type: 'SLA_AT_RISK',
      severity,
      title: `Pedidos de suporte: ${overdue.length} fora do prazo e ${atRisk} em risco`,
      explanation: `Há ${overdue.length} pedidos sem primeira resposta depois do prazo e ${atRisk} a aproximar-se dele (${high} de prioridade alta ou crítica).`,
      data: { overdue: overdue.length, atRisk, highPriorityOverdue: high },
      suggestedAction:
        'Rever a fila de suporte e reforçar a resposta aos pedidos de maior prioridade.',
      anchor: periodKey(),
    },
  ];
}

export async function detectPayroll(
  prisma: PrismaService,
  cfg: RiskConfig,
  factor: number,
): Promise<OpsCandidate[]> {
  const limit = cfg.thresholds.payrollVariationPct * factor;
  const out: OpsCandidate[] = [];
  const runs = await prisma.payrollRun.findMany({
    where: { status: { in: ['APPROVED', 'PUBLISHED'] }, totalGross: { not: null } },
    orderBy: { period: 'desc' },
    take: 2,
    select: { id: true, period: true, totalGross: true },
  });
  if (runs.length === 2 && (runs[1].totalGross ?? 0) > 0) {
    const cur = runs[0].totalGross as number;
    const prev = runs[1].totalGross as number;
    const diff = ((cur - prev) / prev) * 100;
    if (Math.abs(diff) >= limit) {
      out.push({
        type: 'PAYROLL_ANOMALY',
        severity: severityByRatio(Math.abs(diff) / limit),
        title: `Folha ${runs[0].period}: variação de ${round(diff, 1)}% face à anterior`,
        explanation: `O total bruto da folha ${runs[0].period} variou ${round(diff, 1)}% em relação a ${runs[1].period} (limiar ${round(limit, 1)}%).`,
        data: {
          period: runs[0].period,
          previousPeriod: runs[1].period,
          variationPct: round(diff, 1),
          threshold: round(limit, 1),
        },
        suggestedAction:
          'Verificar admissões, saídas, horas extra e ajustes que expliquem a variação.',
        anchor: `var|${runs[0].id}`,
      });
    }
  }
  const dup = await prisma.$queryRaw<{ runs: bigint; extra: bigint }[]>(Prisma.sql`
    SELECT COUNT(DISTINCT x."runId") AS runs, COALESCE(SUM(x.n - 1), 0) AS extra
    FROM (
      SELECT "runId", "userId", COUNT(*) AS n FROM "Payslip"
      WHERE "runId" IS NOT NULL AND "createdAt" >= now() - interval '90 days'
      GROUP BY 1, 2 HAVING COUNT(*) > 1
    ) x`);
  const extra = Number(dup[0]?.extra ?? 0);
  if (extra > 0) {
    const nRuns = Number(dup[0]?.runs ?? 0);
    out.push({
      type: 'PAYROLL_ANOMALY',
      severity: extra >= 10 ? 'HIGH' : 'MEDIUM',
      title: `Folha: ${extra} recibos duplicados nos últimos 90 dias`,
      explanation: `Há ${extra} recibos repetidos (mesmo colaborador na mesma folha) em ${nRuns} folha(s).`,
      data: { duplicatePayslips: extra, runs: nRuns },
      suggestedAction: 'Confirmar e anular os duplicados antes da publicação ou do pagamento.',
      anchor: `dup|${periodKey()}`,
    });
  }
  return out;
}

export async function detectUnusualAccess(
  prisma: PrismaService,
  cfg: RiskConfig,
  factor: number,
): Promise<OpsCandidate[]> {
  const limit = Math.max(1, Math.round(cfg.thresholds.accessPayslipsPerDay * factor));
  // Só agrega: não devolve quem acedeu; a identidade vê-se na auditoria, com acesso próprio.
  const rows = await prisma.$queryRaw<{ viewers: bigint; peak: bigint | null }[]>(Prisma.sql`
    SELECT COUNT(*) AS viewers, MAX(x.n) AS peak FROM (
      SELECT a."userId", COUNT(DISTINCT a."payslipId") AS n
      FROM "PayslipAccessLog" a JOIN "Payslip" p ON p."id" = a."payslipId"
      WHERE a."createdAt" >= now() - interval '24 hours' AND p."userId" <> a."userId"
      GROUP BY a."userId" HAVING COUNT(DISTINCT a."payslipId") >= ${limit}
    ) x`);
  const viewers = Number(rows[0]?.viewers ?? 0);
  if (viewers === 0) return [];
  const peak = Number(rows[0]?.peak ?? 0);
  return [
    {
      type: 'UNUSUAL_ACCESS',
      severity: severityByRatio(peak / limit),
      title: `Acessos incomuns a recibos: ${viewers} utilizador(es) em 24 h`,
      explanation: `Nas últimas 24 horas, ${viewers} utilizador(es) consultaram ${limit} ou mais recibos de outras pessoas (máximo ${peak}).`,
      data: { users: viewers, peakPayslips: peak, threshold: limit },
      suggestedAction:
        'Consultar o registo de auditoria de acessos e confirmar se há justificação (ex.: fecho de folha).',
      anchor: new Date().toISOString().slice(0, 10),
    },
  ];
}
