// src/integrations/lms/int-lms.service.ts
// 19.9 Integração LMS — receção de conclusões e notas de plataformas externas (REST e declarações
// xAPI). O certificado final continua a ser emitido pelo INNOVA; as inscrições nunca se duplicam
// (mapeamentos em IntSyncMapping) e só se atualizam inscrições já existentes.
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { INT_AUDIT } from '../int.constants';
import { LmsResultItemDto, LmsResultsDto, PageQueryDto, XapiStatementsDto } from '../int.dto';
import { IntAuditService } from '../int-audit.service';
import { paged } from '../lib/paged';
import { IntContextService } from '../int-context.service';
import { IntConnectorsService, type OpenConnector } from '../connectors/int-connectors.service';
import { IntSyncService, type SyncItemFailure } from '../sync/int-sync.service';

type ResultItem = Pick<
  LmsResultItemDto,
  'externalUserId' | 'externalCourseId' | 'status' | 'score' | 'completedAt'
>;

const VERB_STATUS: Record<string, ResultItem['status']> = {
  completed: 'COMPLETED',
  passed: 'COMPLETED',
  failed: 'FAILED',
  progressed: 'IN_PROGRESS',
  experienced: 'IN_PROGRESS',
  attempted: 'IN_PROGRESS',
  launched: 'IN_PROGRESS',
};

/** xAPI → resultado. Devolve null se a declaração não identifica ator, atividade ou verbo conhecido. */
export function statementToResult(st: Record<string, unknown>): ResultItem | null {
  const actor = st.actor as { mbox?: string; account?: { name?: string } } | undefined;
  const object = st.object as { id?: string } | undefined;
  const verb = st.verb as { id?: string } | undefined;
  const user = actor?.mbox?.replace(/^mailto:/i, '') ?? actor?.account?.name;
  const course = object?.id;
  const status = VERB_STATUS[(verb?.id ?? '').split('/').pop()?.toLowerCase() ?? ''];
  if (!user || !course || !status) return null;
  const score = (st.result as { score?: { scaled?: number; raw?: number } } | undefined)?.score;
  return {
    externalUserId: user,
    externalCourseId: course,
    status,
    score: score?.scaled !== undefined ? Math.round(score.scaled * 100) : score?.raw,
    completedAt: typeof st.timestamp === 'string' ? st.timestamp : undefined,
  };
}

@Injectable()
export class IntLmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
    private readonly connectors: IntConnectorsService,
    private readonly sync: IntSyncService,
  ) {}

  private async connectorFor(id?: string): Promise<OpenConnector> {
    const c = id ? await this.connectors.open(id) : await this.connectors.getActive('LMS');
    if (!c || c.category !== 'LMS') {
      throw new BadRequestException('Configure e ative um conector de LMS externo primeiro.');
    }
    return c;
  }

  private async resolveUser(c: OpenConnector, external: string): Promise<number | null> {
    const mapped = await this.sync.internalId(c.id, 'LMS_USER', external);
    if (mapped) return Number(mapped);
    const where = external.includes('@')
      ? { email: external.toLowerCase() }
      : { employeeNumber: external };
    const u = await this.prisma.user.findFirst({
      where: { ...where, active: true },
      select: { id: true },
    });
    return u?.id ?? null;
  }

  private async resolveCourse(c: OpenConnector, external: string): Promise<number | null> {
    const mapped = await this.sync.internalId(c.id, 'LMS_COURSE', external);
    return mapped ? Number(mapped) : null;
  }

  private async apply(
    c: OpenConnector,
    userId: number,
    courseId: number,
    r: ResultItem,
  ): Promise<{ applied: boolean; note: string | null }> {
    if (c.config.autoApply !== true)
      return { applied: false, note: 'Aplicação automática desligada' };
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { courseId_userId: { courseId, userId } },
      select: { id: true, status: true },
    });
    if (!enrollment) return { applied: false, note: 'O colaborador não está inscrito neste curso' };
    if (enrollment.status === 'COMPLETED' || enrollment.status === 'CANCELLED') {
      return { applied: false, note: 'Inscrição já concluída ou cancelada' };
    }
    if (r.status === 'COMPLETED') {
      await this.prisma.enrollment.update({
        where: { id: enrollment.id },
        data: {
          status: 'COMPLETED',
          progress: 100,
          completedAt: r.completedAt ? new Date(r.completedAt) : new Date(),
        },
      });
      return { applied: true, note: null };
    }
    if (r.status === 'IN_PROGRESS' && enrollment.status === 'NOT_STARTED') {
      await this.prisma.enrollment.update({
        where: { id: enrollment.id },
        data: { status: 'IN_PROGRESS', startedAt: new Date() },
      });
      return { applied: true, note: null };
    }
    return { applied: false, note: null };
  }

  async ingest(userId: number | null, dto: LmsResultsDto, trigger = 'MANUAL') {
    const c = await this.connectorFor(dto.connectorId);
    const tenantId = await this.ctx.tenantId();
    const errors: SyncItemFailure[] = [];
    let ok = 0;
    for (const r of dto.results) {
      const [uid, cid] = await Promise.all([
        this.resolveUser(c, r.externalUserId),
        this.resolveCourse(c, r.externalCourseId),
      ]);
      let applied = false;
      let note: string | null = null;
      if (!uid) note = 'Utilizador externo sem correspondência';
      else if (!cid) note = 'Curso externo sem correspondência';
      else ({ applied, note } = await this.apply(c, uid, cid, r));
      await this.prisma.intLmsResult.create({
        data: {
          tenantId,
          connectorId: c.id,
          externalUserId: r.externalUserId.slice(0, 160),
          externalCourseId: r.externalCourseId.slice(0, 160),
          userId: uid,
          courseId: cid,
          status: r.status,
          score: Number.isFinite(r.score) ? (r.score as number) : null,
          completedAt: r.completedAt ? new Date(r.completedAt) : null,
          applied,
          note,
        },
      });
      if (!uid || !cid) {
        errors.push({
          reference: `${r.externalUserId}/${r.externalCourseId}`,
          message: note ?? 'Sem correspondência',
        });
      } else ok++;
    }
    const job = await this.sync.recordCompleted({
      userId,
      connectorId: c.id,
      direction: 'PULL',
      entity: 'LMS_RESULTS',
      trigger,
      total: dto.results.length,
      ok,
      errors,
    });
    if (userId) {
      await this.audit.log(userId, 'LMS_RESULTS_RECEIVED', INT_AUDIT.LMS, c.id, {
        total: dto.results.length,
        unmatched: errors.length,
      });
    }
    return { jobId: job.id, received: dto.results.length, matched: ok, unmatched: errors.length };
  }

  async ingestXapi(userId: number | null, dto: XapiStatementsDto) {
    const results: ResultItem[] = [];
    let ignored = 0;
    for (const st of dto.statements) {
      const r = statementToResult(st);
      if (r) results.push(r);
      else ignored++;
    }
    if (results.length === 0) throw new BadRequestException('Nenhuma declaração xAPI utilizável.');
    const out = await this.ingest(
      userId,
      { connectorId: dto.connectorId, results: results as LmsResultItemDto[] },
      'WEBHOOK',
    );
    return { ...out, ignored };
  }

  /** Reaplica resultados que ficaram sem correspondência (depois de criar mapeamentos). */
  async reapply(userId: number) {
    const tenantId = await this.ctx.tenantId();
    const pending = await this.prisma.intLmsResult.findMany({
      where: { tenantId, applied: false, OR: [{ userId: null }, { courseId: null }] },
      take: 500,
    });
    let matched = 0;
    for (const r of pending) {
      if (!r.connectorId) continue;
      const c = await this.connectors.open(r.connectorId).catch((): null => null);
      if (!c) continue;
      const [uid, cid] = await Promise.all([
        this.resolveUser(c, r.externalUserId),
        this.resolveCourse(c, r.externalCourseId),
      ]);
      if (!uid || !cid) continue;
      const res = await this.apply(c, uid, cid, {
        externalUserId: r.externalUserId,
        externalCourseId: r.externalCourseId,
        status: r.status as ResultItem['status'],
        completedAt: r.completedAt?.toISOString(),
      });
      await this.prisma.intLmsResult.update({
        where: { id: r.id },
        data: { userId: uid, courseId: cid, applied: res.applied, note: res.note },
      });
      matched++;
    }
    await this.audit.log(userId, 'LMS_RESULTS_REAPPLIED', INT_AUDIT.LMS, 'reapply', { matched });
    return { checked: pending.length, matched };
  }

  async results(q: PageQueryDto & { unmatchedOnly?: boolean }) {
    const tenantId = await this.ctx.tenantId();
    const page = q.page ?? 1;
    const limit = q.limit ?? 25;
    const where: Prisma.IntLmsResultWhereInput = {
      tenantId,
      ...(q.unmatchedOnly ? { OR: [{ userId: null }, { courseId: null }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.intLmsResult.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.intLmsResult.count({ where }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map(r => r.userId).filter((x): x is number => x !== null) } },
      select: { id: true, fullName: true },
    });
    const courses = await this.prisma.course.findMany({
      where: { id: { in: rows.map(r => r.courseId).filter((x): x is number => x !== null) } },
      select: { id: true, title: true },
    });
    const un = new Map(users.map(u => [u.id, u.fullName]));
    const cn = new Map(courses.map(c => [c.id, c.title]));
    return paged(
      rows.map(r => ({
        ...r,
        userName: r.userId ? (un.get(r.userId) ?? null) : null,
        courseTitle: r.courseId ? (cn.get(r.courseId) ?? null) : null,
      })),
      total,
      page,
      limit,
    );
  }

  /** IDs externos por mapear (distintos), para o ecrã de mapeamento. */
  async unmapped() {
    const tenantId = await this.ctx.tenantId();
    const [users, courses] = await Promise.all([
      this.prisma.intLmsResult.groupBy({
        by: ['connectorId', 'externalUserId'],
        where: { tenantId, userId: null },
        _count: { _all: true },
        orderBy: { externalUserId: 'asc' },
        take: 100,
      }),
      this.prisma.intLmsResult.groupBy({
        by: ['connectorId', 'externalCourseId'],
        where: { tenantId, courseId: null },
        _count: { _all: true },
        orderBy: { externalCourseId: 'asc' },
        take: 100,
      }),
    ]);
    return {
      users: users.map(u => ({
        connectorId: u.connectorId,
        externalId: u.externalUserId,
        results: u._count._all,
      })),
      courses: courses.map(c => ({
        connectorId: c.connectorId,
        externalId: c.externalCourseId,
        results: c._count._all,
      })),
    };
  }

  async catalogCourses(search?: string) {
    return this.prisma.course.findMany({
      where: { ...(search ? { title: { contains: search, mode: 'insensitive' } } : {}) },
      select: { id: true, title: true },
      orderBy: { title: 'asc' },
      take: 50,
    });
  }

  async summary() {
    const tenantId = await this.ctx.tenantId();
    const [total, applied, unmatched] = await Promise.all([
      this.prisma.intLmsResult.count({ where: { tenantId } }),
      this.prisma.intLmsResult.count({ where: { tenantId, applied: true } }),
      this.prisma.intLmsResult.count({
        where: { tenantId, OR: [{ userId: null }, { courseId: null }] },
      }),
    ]);
    const active = await this.connectors.getActive('LMS').catch((): null => null);
    return {
      total,
      applied,
      unmatched,
      connector: active ? { id: active.id, name: active.name } : null,
    };
  }
}
