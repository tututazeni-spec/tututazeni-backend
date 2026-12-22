// src/integrations/finance/int-finance.service.ts
// 19.5 Integração financeira — Nível 1 (ficheiro CSV configurável) e Nível 2 (API REST do ERP).
// Lançamentos idempotentes (um por folha e conector), valores em cêntimos, aprovação humana explícita
// antes do envio e mapeamento departamento→centro de custo / rubrica→conta via IntSyncMapping.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { INT_AUDIT } from '../int.constants';
import { IntAuditService } from '../int-audit.service';
import { IntContextService } from '../int-context.service';
import { IntConnectorsService, type OpenConnector } from '../connectors/int-connectors.service';
import { IntSyncService, type SyncOutcome, type SyncRunContext } from '../sync/int-sync.service';
import { sha256 } from '../lib/bio';
import { delimited, resolveDelimiter } from '../lib/files';
import { centsToString } from '../lib/money';
import { safeFetch } from '../lib/net-guard';
import {
  ACCOUNT_KEYS,
  ACCOUNT_LABELS,
  computePostings,
  sideOf,
  type AccountKey,
} from '../lib/postings';

export interface PostingLine {
  departmentId: number;
  department: string;
  costCenter: string | null;
  accountKey: AccountKey;
  account: string | null;
  side: 'DEBIT' | 'CREDIT';
  amount: string;
  description: string;
}

@Injectable()
export class IntFinanceService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
    private readonly connectors: IntConnectorsService,
    private readonly sync: IntSyncService,
  ) {}

  onModuleInit(): void {
    this.sync.registerHandler('PUSH', 'POSTINGS', c => this.runPush(c));
  }

  private async connectorFor(connectorId?: string): Promise<OpenConnector> {
    const c = connectorId
      ? await this.connectors.open(connectorId)
      : await this.connectors.getActive('ERP');
    if (!c || c.category !== 'ERP') {
      throw new BadRequestException(
        'Configure e ative um conector ERP antes de gerar lançamentos.',
      );
    }
    return c;
  }

  /** Folha → linhas de lançamento, com as contas/centros de custo mapeados. */
  async preview(payrollRunId: number, connectorId?: string) {
    const connector = await this.connectorFor(connectorId);
    const run = await this.prisma.payrollRun.findUnique({
      where: { id: payrollRunId },
      select: { id: true, period: true, status: true },
    });
    if (!run) throw new NotFoundException('Folha de salários não encontrada.');
    const slips = await this.prisma.payslip.findMany({
      where: { runId: payrollRunId },
      select: {
        totalEarnings: true,
        grossSalary: true,
        netSalary: true,
        incomeTax: true,
        socialSecurity: true,
        employerInss: true,
        user: { select: { departmentId: true } },
      },
    });
    const totals = computePostings(slips.map(s => ({ ...s, departmentId: s.user.departmentId })));
    const deptIds = [...totals.byDepartment.keys()].filter(id => id > 0);
    const [departments, maps] = await Promise.all([
      this.prisma.department.findMany({
        where: { id: { in: deptIds } },
        select: { id: true, name: true, costCenter: true },
      }),
      this.prisma.intSyncMapping.findMany({
        where: {
          connectorId: connector.id,
          entity: { in: ['DEPARTMENT_COST_CENTER', 'PAYSLIP_ACCOUNT'] },
        },
      }),
    ]);
    const deptName = new Map(departments.map(d => [d.id, d]));
    const costCenterMap = new Map(
      maps
        .filter(m => m.entity === 'DEPARTMENT_COST_CENTER')
        .map(m => [m.internalId, m.externalId]),
    );
    const accountMap = new Map(
      maps.filter(m => m.entity === 'PAYSLIP_ACCOUNT').map(m => [m.internalId, m.externalId]),
    );

    const lines: PostingLine[] = [];
    const missing = new Set<string>();
    for (const [deptId, acc] of totals.byDepartment) {
      const d = deptName.get(deptId);
      const ext = deptId > 0 ? (costCenterMap.get(String(deptId)) ?? d?.costCenter ?? null) : null;
      if (deptId > 0 && !ext) missing.add(`Centro de custo de «${d?.name ?? deptId}»`);
      for (const key of ACCOUNT_KEYS) {
        if (acc[key] === 0) continue;
        const account = accountMap.get(key) ?? null;
        if (!account) missing.add(ACCOUNT_LABELS[key]);
        lines.push({
          departmentId: deptId,
          department: d?.name ?? 'Sem departamento',
          costCenter: ext,
          accountKey: key,
          account,
          side: sideOf(key),
          amount: centsToString(acc[key]),
          description: `${ACCOUNT_LABELS[key]} ${run.period}`.slice(0, 120),
        });
      }
    }
    const balanced = totals.debitCents === totals.creditCents;
    return {
      payrollRunId: run.id,
      period: run.period,
      runStatus: run.status,
      connector: { id: connector.id, name: connector.name, code: connector.code },
      lines,
      totalDebit: centsToString(totals.debitCents),
      totalCredit: centsToString(totals.creditCents),
      balanced,
      issues: totals.issues,
      missingMappings: [...missing],
      ready:
        balanced &&
        missing.size === 0 &&
        (run.status === 'APPROVED' || run.status === 'PUBLISHED') &&
        lines.length > 0,
      runApproved: run.status === 'APPROVED' || run.status === 'PUBLISHED',
    };
  }

  private fileOf(p: Awaited<ReturnType<IntFinanceService['preview']>>, c: OpenConnector) {
    const delimiter = resolveDelimiter(c.config.delimiter);
    const decimal = c.config.decimalSeparator === ',' ? ',' : '.';
    const journal = String(c.config.journalCode ?? 'SAL');
    const content = delimited(
      ['diario', 'periodo', 'centro_custo', 'conta', 'debito', 'credito', 'descricao'],
      p.lines.map(l => [
        journal,
        p.period,
        l.costCenter ?? '',
        l.account ?? '',
        l.side === 'DEBIT' ? l.amount.replace('.', decimal) : '',
        l.side === 'CREDIT' ? l.amount.replace('.', decimal) : '',
        l.description,
      ]),
      delimiter,
    );
    return { filename: `lancamentos-${p.period}.csv`, content, hash: sha256(content) };
  }

  async exportFile(userId: number, payrollRunId: number, connectorId?: string) {
    const p = await this.preview(payrollRunId, connectorId);
    if (!p.ready) {
      throw new BadRequestException(
        p.runApproved
          ? 'Complete o mapeamento de contas e centros de custo antes de exportar.'
          : 'Só se exportam lançamentos de folhas aprovadas.',
      );
    }
    const connector = await this.connectorFor(connectorId);
    const f = this.fileOf(p, connector);
    await this.audit.log(
      userId,
      'FINANCE_POSTINGS_EXPORTED',
      INT_AUDIT.FINANCE,
      String(payrollRunId),
      {
        lines: p.lines.length,
        hash: f.hash,
      },
    );
    return f;
  }

  /** Envio idempotente: o mesmo (folha, conector) só gera um job — reenviar devolve o existente. */
  async send(userId: number, payrollRunId: number, connectorId?: string) {
    const connector = await this.connectorFor(connectorId);
    const p = await this.preview(payrollRunId, connector.id);
    if (!p.ready) throw new BadRequestException('Os lançamentos ainda não estão prontos a enviar.');
    const created = await this.sync.createJob(
      userId,
      {
        connectorId: connector.id,
        direction: 'PUSH',
        entity: 'POSTINGS',
        params: { payrollRunId },
      },
      'MANUAL',
      `POSTINGS:${connector.id}:${payrollRunId}`,
    );
    if (created.duplicate && created.job.status === 'COMPLETED') {
      throw new ConflictException('Os lançamentos desta folha já foram enviados a este conector.');
    }
    if (created.job.status === 'PENDING') await this.sync.run(created.job.id);
    await this.audit.log(userId, 'FINANCE_POSTINGS_SENT', INT_AUDIT.FINANCE, String(payrollRunId), {
      connectorId: connector.id,
    });
    return this.sync.detail(created.job.id);
  }

  private async runPush(c: SyncRunContext): Promise<SyncOutcome> {
    const payrollRunId = Number(c.params.payrollRunId);
    if (!c.connectorId || !Number.isInteger(payrollRunId)) throw new Error('Parâmetros inválidos.');
    const connector = await this.connectors.open(c.connectorId);
    const p = await this.preview(payrollRunId, connector.id);
    if (!p.ready) throw new Error('Lançamentos não estão prontos (mapeamentos ou folha).');
    if (connector.code === 'erp.file') {
      const f = this.fileOf(p, connector);
      return {
        total: p.lines.length,
        ok: p.lines.length,
        errors: [],
        summary: { mode: 'FILE', filename: f.filename, hash: f.hash },
      };
    }
    const url = String(connector.config.baseUrl);
    const res = await safeFetch(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${connector.secrets.token ?? ''}`,
          'Idempotency-Key': `POSTINGS:${connector.id}:${payrollRunId}`,
        },
        body: JSON.stringify({
          journal: String(connector.config.journalCode ?? 'SAL'),
          period: p.period,
          currency: 'AOA',
          lines: p.lines.map(l => ({
            costCenter: l.costCenter,
            account: l.account,
            debit: l.side === 'DEBIT' ? l.amount : '0.00',
            credit: l.side === 'CREDIT' ? l.amount : '0.00',
            description: l.description,
          })),
        }),
      },
      20_000,
    );
    if (!res.ok) throw new Error(`O ERP respondeu HTTP ${res.status}`);
    return {
      total: p.lines.length,
      ok: p.lines.length,
      errors: [],
      summary: { mode: 'API', status: res.status },
    };
  }

  /** Folhas aprovadas e se já têm lançamentos enviados (para o ecrã). */
  async runs(connectorId?: string) {
    const rows = await this.prisma.payrollRun.findMany({
      where: { status: { in: ['APPROVED', 'PUBLISHED'] } },
      orderBy: { period: 'desc' },
      take: 24,
      select: { id: true, period: true, status: true, employeeCount: true, totalNet: true },
    });
    const c = connectorId
      ? { id: connectorId }
      : await this.connectors.getActive('ERP').catch((): null => null);
    const sent = c
      ? await this.prisma.intSyncJob.findMany({
          where: {
            entity: 'POSTINGS',
            connectorId: c.id,
            status: { in: ['COMPLETED', 'PARTIAL'] },
          },
          select: { idempotencyKey: true },
        })
      : [];
    const sentIds = new Set(sent.map(s => Number(s.idempotencyKey?.split(':')[2])));
    return rows.map(r => ({ ...r, sent: sentIds.has(r.id) }));
  }

  /** Dados para o ecrã de mapeamento. */
  async mappingSheet(connectorId: string) {
    const tenantId = await this.ctx.tenantId();
    await this.connectors.get(connectorId);
    const [departments, maps] = await Promise.all([
      this.prisma.department.findMany({
        where: { active: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, costCenter: true },
      }),
      this.prisma.intSyncMapping.findMany({
        where: {
          tenantId,
          connectorId,
          entity: { in: ['DEPARTMENT_COST_CENTER', 'PAYSLIP_ACCOUNT'] },
        },
      }),
    ]);
    const get = (entity: string, id: string) =>
      maps.find(m => m.entity === entity && m.internalId === id)?.externalId ?? '';
    return {
      accounts: ACCOUNT_KEYS.map(k => ({
        key: k,
        label: ACCOUNT_LABELS[k],
        side: sideOf(k),
        externalId: get('PAYSLIP_ACCOUNT', k),
      })),
      departments: departments.map(d => ({
        id: d.id,
        name: d.name,
        defaultCostCenter: d.costCenter,
        externalId: get('DEPARTMENT_COST_CENTER', String(d.id)),
      })),
    };
  }
}
