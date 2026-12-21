// src/workforce-planning/headcount/wfp-headcount.service.ts
// 12.2 Gestão de headcount: CONSULTA e CONTROLA, nunca edita colaboradores (regra do documento).
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { activeUsersWhere, HeadcountCell, WfpDataService } from '../wfp-data.service';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpAuditService } from '../wfp-audit.service';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { suppressSmall } from '../wfp-engine';
import { WFP_AUDIT } from '../wfp.constants';
import {
  CreateExceptionDto,
  DecideExceptionDto,
  HeadcountCheckDto,
  HeadcountQueryDto,
  SnapshotQueryDto,
} from '../wfp.dto';

type Dim = NonNullable<HeadcountQueryDto['groupBy']>;

const monthKey = (d: Date): string =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

@Injectable()
export class WfpHeadcountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly settings: WfpSettingsService,
  ) {}

  private deptIds(scope: WfpScope, departmentId?: number): number[] | undefined {
    if (departmentId != null) {
      this.access.assertDepartment(scope, departmentId);
      return [departmentId];
    }
    return scope.all ? undefined : scope.departmentIds;
  }

  /** Headcount atual agrupado. Género e faixa etária são sempre agregados e suprimidos se pequenos. */
  async current(scope: WfpScope, q: HeadcountQueryDto) {
    const s = await this.settings.get();
    const pt = Number(s.partTimeFtePct);
    const ids = this.deptIds(scope, q.departmentId);
    const groupBy: Dim = q.groupBy ?? 'department';
    const where: Prisma.UserWhereInput = {
      ...activeUsersWhere(),
      ...(ids ? { departmentId: { in: ids.length ? ids : [-1] } } : {}),
    };
    const totals = await this.data.headcountTotals(pt, ids);
    let cells: HeadcountCell[] = [];

    if (groupBy === 'department') {
      const [byDept, names] = await Promise.all([
        this.data.headcountByDepartment(pt, ids),
        this.data.departmentNames(),
      ]);
      cells = [...byDept.entries()].map(([id, v]) => ({
        key: String(id ?? 'NONE'),
        label: id == null ? 'Sem departamento' : (names.get(id) ?? `Departamento ${id}`),
        count: v.count,
        fte: v.fte,
      }));
    } else if (groupBy === 'position') {
      const rows = await this.prisma.user.groupBy({
        by: ['positionId'],
        where,
        _count: { _all: true },
      });
      const pos = await this.prisma.position.findMany({ select: { id: true, name: true } });
      const names = new Map(pos.map(p => [p.id, p.name]));
      cells = rows.map(r => ({
        key: String(r.positionId ?? 'NONE'),
        label:
          r.positionId == null ? 'Sem cargo' : (names.get(r.positionId) ?? `Cargo ${r.positionId}`),
        count: r._count._all,
        fte: r._count._all,
      }));
    } else if (
      groupBy === 'contract' ||
      groupBy === 'location' ||
      groupBy === 'costCenter' ||
      groupBy === 'gender'
    ) {
      const field = {
        contract: 'contractType',
        location: 'workLocation',
        costCenter: 'costCenter',
        gender: 'gender',
      }[groupBy] as 'contractType' | 'workLocation' | 'costCenter' | 'gender';
      const rows = await this.prisma.user.groupBy({ by: [field], where, _count: { _all: true } });
      cells = rows.map(r => {
        const v = (r as Record<string, unknown>)[field];
        const label =
          v == null || v === '' ? 'Não definido' : typeof v === 'string' ? v : JSON.stringify(v);
        return { key: label, label, count: r._count._all, fte: r._count._all };
      });
    } else {
      const rows = await this.prisma.user.findMany({
        where: { ...where, birthDate: { not: null } },
        select: { birthDate: true },
      });
      const bands = new Map<string, number>();
      const now = Date.now();
      for (const r of rows) {
        const age = Math.floor((now - r.birthDate.getTime()) / (365.25 * 86_400_000));
        const b =
          age < 25 ? '<25' : age < 35 ? '25-34' : age < 45 ? '35-44' : age < 55 ? '45-54' : '55+';
        bands.set(b, (bands.get(b) ?? 0) + 1);
      }
      cells = [...bands.entries()].map(([k, c]) => ({ key: k, label: k, count: c, fte: c }));
    }
    cells.sort((a, b) => b.count - a.count);
    const sensitive = groupBy === 'gender' || groupBy === 'age';
    const rows = sensitive ? suppressSmall(cells, s.aggregateMinGroupSize) : cells;
    return { groupBy, total: totals.count, fte: totals.fte, rows };
  }

  /** Posições aprovadas vs. ocupadas, vagas e excesso/défice por unidade. */
  async approvedVsReal(scope: WfpScope, departmentId?: number) {
    const s = await this.settings.get();
    const ids = this.deptIds(scope, departmentId);
    const [byDept, approved, pipeline, vacancies, names] = await Promise.all([
      this.data.headcountByDepartment(Number(s.partTimeFtePct), ids),
      this.data.approvedByDepartment(),
      this.data.pipelineByDepartment(),
      this.data.openVacanciesByDepartment(),
      this.data.departmentNames(),
    ]);
    const keys = new Set<number | null>([...byDept.keys(), ...approved.keys()]);
    const rows = [...keys]
      .filter(k => !ids || (k != null && ids.includes(k)))
      .map(k => {
        const occupied = byDept.get(k)?.count ?? 0;
        const appr = approved.get(k) ?? 0;
        const delta = occupied - appr;
        return {
          departmentId: k,
          department: k == null ? 'Sem departamento' : (names.get(k) ?? `Departamento ${k}`),
          approved: appr,
          occupied,
          fte: byDept.get(k)?.fte ?? 0,
          openVacancies: vacancies.get(k) ?? 0,
          pipeline: pipeline.get(k) ?? 0,
          delta,
          state:
            appr === 0 ? 'NO_BASELINE' : delta > 0 ? 'SURPLUS' : delta < 0 ? 'DEFICIT' : 'BALANCED',
        };
      })
      .sort((a, b) => a.department.localeCompare(b.department, 'pt'));
    return { rows };
  }

  async movements(scope: WfpScope, from?: string, to?: string, departmentId?: number) {
    const end = to ? new Date(to) : new Date();
    const start = from ? new Date(from) : new Date(end.getTime() - 365 * 86_400_000);
    if (start > end) throw new BadRequestException('O intervalo de datas é inválido.');
    const ids = this.deptIds(scope, departmentId);
    const m = await this.data.movements(start, end, ids);
    const s = await this.settings.get();
    const totals = await this.data.headcountTotals(Number(s.partTimeFtePct), ids);
    const avgHeadcount = Math.max(1, totals.count);
    return {
      from: start.toISOString(),
      to: end.toISOString(),
      ...m,
      turnoverPct: Math.round((m.exits / avgHeadcount) * 1000) / 10,
    };
  }

  /** KPIs do separador. */
  async kpis(scope: WfpScope) {
    const [avr, mv] = await Promise.all([this.approvedVsReal(scope), this.movements(scope)]);
    const approved = avr.rows.reduce((s, r) => s + r.approved, 0);
    const occupied = avr.rows.reduce((s, r) => s + r.occupied, 0);
    return {
      headcount: occupied,
      fte: avr.rows.reduce((s, r) => s + r.fte, 0),
      occupancyPct:
        approved > 0 ? Math.round((Math.min(occupied, approved) / approved) * 1000) / 10 : null,
      openVacancies: avr.rows.reduce((s, r) => s + r.openVacancies, 0),
      turnoverPct12m: mv.turnoverPct,
      avgTenureYears: mv.avgTenureYears,
    };
  }

  // ─── Snapshots ─────────────────────────────────────────────────────────

  async takeSnapshot(user: CurrentUserData | null, referenceDate = new Date()) {
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const period = monthKey(referenceDate);
    const monthStart = new Date(
      Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 1),
    );
    const [byDept, mv] = await Promise.all([
      this.data.headcountByDepartment(Number(s.partTimeFtePct)),
      this.data.movements(monthStart, referenceDate),
    ]);
    let total = 0;
    let fte = 0;
    for (const [dept, v] of byDept) {
      total += v.count;
      fte += v.fte;
      const deptMv =
        dept != null ? await this.data.movements(monthStart, referenceDate, [dept]) : null;
      await this.upsertSnapshot(
        tenantId,
        period,
        dept != null ? `DEPT:${dept}` : 'DEPT:NONE',
        dept,
        v.count,
        v.fte,
        deptMv?.hires ?? 0,
        deptMv?.exits ?? 0,
      );
    }
    await this.upsertSnapshot(
      tenantId,
      period,
      'ALL',
      null,
      total,
      Math.round(fte * 100) / 100,
      mv.hires,
      mv.exits,
    );
    if (user)
      await this.audit.log(user.id, 'CREATE', WFP_AUDIT.SNAPSHOT, period, {
        period,
        headcount: total,
      });
    return { period, headcount: total, fte: Math.round(fte * 100) / 100 };
  }

  private upsertSnapshot(
    tenantId: string,
    period: string,
    scopeKey: string,
    departmentId: number | null,
    headcount: number,
    fte: number,
    hires: number,
    exits: number,
  ) {
    return this.prisma.wfpHeadcountSnapshot.upsert({
      where: { tenantId_period_scopeKey: { tenantId, period, scopeKey } },
      update: { headcount, fte, hires, exits, takenAt: new Date() },
      create: { tenantId, period, scopeKey, departmentId, headcount, fte, hires, exits },
    });
  }

  async snapshots(scope: WfpScope, q: SnapshotQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const ids = this.deptIds(scope, q.departmentId);
    const where: Prisma.WfpHeadcountSnapshotWhereInput = {
      tenantId,
      ...(q.from || q.to ? { period: { gte: q.from, lte: q.to } } : {}),
      ...(ids && ids.length === 1 && q.departmentId != null
        ? { scopeKey: `DEPT:${ids[0]}` }
        : ids
          ? { departmentId: { in: ids.length ? ids : [-1] } }
          : { scopeKey: 'ALL' }),
    };
    const rows = await this.prisma.wfpHeadcountSnapshot.findMany({
      where,
      orderBy: [{ period: 'asc' }, { scopeKey: 'asc' }],
      take: 2000,
    });
    return { rows };
  }

  // ─── Controlo de limites ───────────────────────────────────────────────

  /** Verifica se contratar `quantity` ultrapassa o aprovado (alerta; a requisição exige exceção). */
  async check(scope: WfpScope, q: HeadcountCheckDto) {
    if (q.departmentId == null) throw new BadRequestException('Indique o departamento.');
    this.access.assertDepartment(scope, q.departmentId);
    const qty = q.quantity ?? 1;
    const s = await this.settings.get();
    const [byDept, approved, pipeline] = await Promise.all([
      this.data.headcountByDepartment(Number(s.partTimeFtePct), [q.departmentId]),
      this.data.approvedByDepartment(),
      this.data.pipelineByDepartment(),
    ]);
    const occupied = byDept.get(q.departmentId)?.count ?? 0;
    const appr = approved.get(q.departmentId) ?? 0;
    const inflight = pipeline.get(q.departmentId) ?? 0;
    const projected = occupied + inflight + qty;
    const exceeds = appr > 0 && projected > appr;
    const approvedException = exceeds
      ? await this.prisma.wfpHeadcountException.count({
          where: {
            tenantId: await this.settings.resolveTenantId(),
            departmentId: q.departmentId,
            status: 'APPROVED',
          },
        })
      : 0;
    return {
      approved: appr,
      occupied,
      pipeline: inflight,
      requested: qty,
      projected,
      exceeds,
      hasApprovedException: approvedException > 0,
      requiresException: exceeds && approvedException === 0,
    };
  }

  // ─── Exceções ──────────────────────────────────────────────────────────

  async listExceptions(scope: WfpScope, status?: string) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.wfpHeadcountException.findMany({
      where: {
        tenantId,
        ...(status ? { status: status as 'PENDING' | 'APPROVED' | 'REJECTED' } : {}),
        ...this.access.departmentFilter(scope),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async createException(user: CurrentUserData, scope: WfpScope, dto: CreateExceptionDto) {
    this.access.assertCanWrite(user);
    this.access.assertDepartment(scope, dto.departmentId);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.wfpHeadcountException.create({
      data: { ...dto, tenantId, requestedById: user.id, quantity: dto.quantity ?? 1 },
    });
    await this.audit.log(user.id, 'CREATE', WFP_AUDIT.EXCEPTION, row.id, {
      departmentId: dto.departmentId,
    });
    return row;
  }

  async decideException(
    user: CurrentUserData,
    scope: WfpScope,
    id: string,
    dto: DecideExceptionDto,
  ) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.wfpHeadcountException.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Exceção não encontrada.');
    if (row.status !== 'PENDING') throw new BadRequestException('A exceção já foi decidida.');
    const updated = await this.prisma.wfpHeadcountException.update({
      where: { id },
      data: {
        status: dto.approve ? 'APPROVED' : 'REJECTED',
        decidedById: user.id,
        decidedAt: new Date(),
        decisionNote: dto.note,
      },
    });
    await this.audit.log(user.id, dto.approve ? 'APPROVE' : 'REJECT', WFP_AUDIT.EXCEPTION, id, {});
    return updated;
  }
}
