// src/compliance/retention/retention.service.ts
// Aba 17.9 — Retenção documental. Regras por tipo de documento (Document e CompanyDocument),
// execução em duas fases (marcar → eliminar/arquivar só depois do período de segurança), nunca
// com legal hold activo, tudo registado no Audit Trail e no registo de execuções.
// Dados pessoais de utilizadores (anonimização) têm o seu próprio job em settings/privacy-retention.
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  ComplianceLegalHold,
  ComplianceRetentionRule,
  ComplianceRetentionTarget,
  DocCategoryType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { ComplianceAuditService, SYSTEM_ACTOR } from '../compliance-audit.service';
import { assertCanWrite, pageParams } from '../compliance-access';
import { COMPLIANCE_AUDIT } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import { blockingHoldFor, LegalHoldScope, listActiveLegalHolds } from './legal-hold.helper';
import {
  CandidateQueryDto,
  CreateLegalHoldDto,
  CreateRetentionRuleDto,
  HoldQueryDto,
  UpdateRetentionRuleDto,
} from './retention.dto';

const DAY_MS = 86_400_000;
const BATCH = 500;
const PREVIEW_SAMPLE = 20;

interface Eligible {
  id: string;
  label: string;
  createdAt: Date;
  scopes: LegalHoldScope[];
}

/** Data limite: tudo o que foi criado antes dela excedeu o prazo. */
export function cutoffFor(months: number, now: Date): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
  ) {}

  // ─── Regras ──────────────────────────────────────────────────────────────

  async listRules() {
    const tenantId = await this.settings.resolveTenantId();
    const rules = await this.prisma.complianceRetentionRule.findMany({
      where: { tenantId },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      include: {
        candidates: { select: { status: true } },
      },
    });
    return rules.map(({ candidates, ...r }) => ({
      ...r,
      marked: candidates.filter(c => c.status === 'MARKED').length,
      blocked: candidates.filter(c => c.status === 'BLOCKED').length,
      executed: candidates.filter(c => c.status === 'EXECUTED').length,
    }));
  }

  async createRule(user: CurrentUserData, dto: CreateRetentionRuleDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    await this.assertNoDuplicate(tenantId, dto.target, dto.documentCategory ?? null);
    const row = await this.prisma.complianceRetentionRule.create({
      data: { ...dto, tenantId, createdById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.RETENTION_RULE, row.id, {
      name: row.name,
      target: row.target,
      months: row.retentionMonths,
      action: row.action,
    });
    return row;
  }

  async updateRule(user: CurrentUserData, id: string, dto: UpdateRetentionRuleDto) {
    assertCanWrite(user);
    const current = await this.getRule(id);
    if (dto.target || dto.documentCategory !== undefined) {
      await this.assertNoDuplicate(
        current.tenantId,
        dto.target ?? current.target,
        dto.documentCategory ?? current.documentCategory,
        id,
      );
    }
    const row = await this.prisma.complianceRetentionRule.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.RETENTION_RULE, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  async removeRule(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const current = await this.getRule(id);
    await this.prisma.complianceRetentionRule.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', COMPLIANCE_AUDIT.RETENTION_RULE, id, {
      name: current.name,
    });
    return { deleted: true };
  }

  /** «O que será eliminado»: elegíveis agora, já marcados e bloqueados por legal hold. */
  async preview(id: string, now = new Date()) {
    const rule = await this.getRule(id);
    const holds = await listActiveLegalHolds(this.prisma, rule.tenantId, now);
    const eligible = await this.findEligible(rule, now, PREVIEW_SAMPLE * 25);
    const alreadyMarked = new Set(
      (
        await this.prisma.complianceRetentionCandidate.findMany({
          where: { ruleId: id, targetId: { in: eligible.map(e => e.id) } },
          select: { targetId: true },
        })
      ).map(c => c.targetId),
    );
    const fresh = eligible.filter(e => !alreadyMarked.has(e.id));
    const held = fresh.filter(e => blockingHoldFor(holds, e.scopes));
    const markable = fresh.filter(e => !blockingHoldFor(holds, e.scopes));
    const queue = await this.prisma.complianceRetentionCandidate.groupBy({
      by: ['status'],
      where: { ruleId: id },
      _count: { _all: true },
    });
    return {
      rule: {
        id: rule.id,
        name: rule.name,
        action: rule.action,
        retentionMonths: rule.retentionMonths,
      },
      cutoff: cutoffFor(rule.retentionMonths, now),
      toMark: markable.length,
      blockedByHold: held.length,
      globalHold: holds.some(h => h.targetType === null),
      queue: Object.fromEntries(queue.map(q => [q.status, q._count._all])),
      sample: markable.slice(0, PREVIEW_SAMPLE).map(e => ({
        id: e.id,
        label: e.label,
        createdAt: e.createdAt,
      })),
    };
  }

  // ─── Execução ────────────────────────────────────────────────────────────

  /** Execução manual de uma fase para uma regra. */
  async run(user: CurrentUserData, id: string, phase: 'MARK' | 'EXECUTE') {
    assertCanWrite(user);
    const rule = await this.getRule(id);
    if (!rule.active) throw new BadRequestException('A regra está desactivada.');
    return this.runRule(rule, phase, 'MANUAL', user.id);
  }

  @Cron('30 3 * * *')
  async nightly(): Promise<void> {
    try {
      const tenantId = await this.settings.resolveTenantId();
      const rules = await this.prisma.complianceRetentionRule.findMany({
        where: { tenantId, active: true },
      });
      for (const rule of rules) {
        await this.runRule(rule, 'MARK', 'CRON', SYSTEM_ACTOR);
        await this.runRule(rule, 'EXECUTE', 'CRON', SYSTEM_ACTOR);
      }
    } catch (e) {
      this.logger.error(`Falha no job de retenção: ${e instanceof Error ? e.message : e}`);
    }
  }

  async runRule(
    rule: ComplianceRetentionRule,
    phase: 'MARK' | 'EXECUTE',
    triggeredBy: 'CRON' | 'MANUAL',
    actorId: number,
    now = new Date(),
  ) {
    const holds = await listActiveLegalHolds(this.prisma, rule.tenantId, now);
    const counters = { matched: 0, marked: 0, executed: 0, blocked: 0 };
    let result = 'OK';
    try {
      if (phase === 'MARK') await this.markPhase(rule, holds, now, counters);
      else await this.executePhase(rule, holds, now, actorId, counters);
    } catch (e) {
      result = `ERRO: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500);
      this.logger.error(`Retenção «${rule.name}» (${phase}): ${result}`);
    }
    const log = await this.prisma.complianceRetentionJobLog.create({
      data: {
        tenantId: rule.tenantId,
        ruleId: rule.id,
        phase,
        ...counters,
        triggeredBy,
        triggeredById: actorId === SYSTEM_ACTOR ? null : actorId,
        result,
      },
    });
    await this.audit.log(actorId, `RETENTION_${phase}`, COMPLIANCE_AUDIT.RETENTION_RUN, log.id, {
      rule: rule.name,
      ...counters,
      result,
    });
    return log;
  }

  private async markPhase(
    rule: ComplianceRetentionRule,
    holds: ComplianceLegalHold[],
    now: Date,
    c: { matched: number; marked: number; blocked: number },
  ) {
    // Retenção global suspensa por um legal hold sem alvo.
    if (holds.some(h => h.targetType === null)) return;
    const cfg = await this.settings.get(rule.tenantId);
    const executeAfter = new Date(now.getTime() + cfg.retentionGraceDays * DAY_MS);
    const eligible = await this.findEligible(rule, now, 5000);
    const existing = new Set(
      (
        await this.prisma.complianceRetentionCandidate.findMany({
          where: { ruleId: rule.id, target: rule.target },
          select: { targetId: true },
        })
      ).map(x => x.targetId),
    );
    const fresh = eligible.filter(e => !existing.has(e.id));
    c.matched = fresh.length;
    const markable = fresh.filter(e => {
      const held = blockingHoldFor(holds, e.scopes);
      if (held) c.blocked++;
      return !held;
    });
    for (let i = 0; i < markable.length; i += BATCH) {
      const chunk = markable.slice(i, i + BATCH);
      const r = await this.prisma.complianceRetentionCandidate.createMany({
        data: chunk.map(e => ({
          tenantId: rule.tenantId,
          ruleId: rule.id,
          target: rule.target,
          targetId: e.id,
          executeAfter,
        })),
        skipDuplicates: true,
      });
      c.marked += r.count;
    }
  }

  private async executePhase(
    rule: ComplianceRetentionRule,
    holds: ComplianceLegalHold[],
    now: Date,
    actorId: number,
    c: { matched: number; executed: number; blocked: number },
  ) {
    const due = await this.prisma.complianceRetentionCandidate.findMany({
      where: {
        ruleId: rule.id,
        status: { in: ['MARKED', 'BLOCKED'] },
        executeAfter: { lte: now },
      },
      take: 5000,
      orderBy: { executeAfter: 'asc' },
    });
    c.matched = due.length;
    const globalHold = holds.find(h => h.targetType === null);

    for (const cand of due) {
      const item = await this.loadTarget(rule.target, cand.targetId);
      // O documento já não existe (apagado à mão) ou mudou de estado: nada a fazer.
      if (!item) {
        await this.prisma.complianceRetentionCandidate.update({
          where: { id: cand.id },
          data: {
            status: 'RELEASED',
            blockedReason: 'O documento já não existe ou já foi tratado.',
          },
        });
        continue;
      }
      const held = globalHold ?? blockingHoldFor(holds, item.scopes);
      if (held) {
        c.blocked++;
        if (cand.status !== 'BLOCKED') {
          await this.prisma.complianceRetentionCandidate.update({
            where: { id: cand.id },
            data: { status: 'BLOCKED', blockedReason: `Legal hold: ${held.reason}`.slice(0, 300) },
          });
        }
        continue;
      }
      await this.apply(rule, cand.targetId);
      await this.prisma.complianceRetentionCandidate.update({
        where: { id: cand.id },
        data: { status: 'EXECUTED', executedAt: now, blockedReason: null },
      });
      await this.audit.log(
        actorId,
        `RETENTION_${rule.action}`,
        COMPLIANCE_AUDIT.RETENTION_RULE,
        rule.id,
        { target: rule.target, targetId: cand.targetId, label: item.label, rule: rule.name },
      );
      c.executed++;
    }
  }

  private async apply(rule: ComplianceRetentionRule, targetId: string) {
    const reason = `Retenção documental: ${rule.name}`.slice(0, 300);
    if (rule.target === 'DOCUMENT') {
      const id = Number(targetId);
      await this.prisma.document.update({
        where: { id },
        data:
          rule.action === 'DELETE'
            ? { status: 'DELETED', deletedAt: new Date(), deleteReason: reason }
            : { status: 'ARCHIVED', archivedAt: new Date(), archiveReason: reason },
      });
    } else if (rule.action === 'DELETE') {
      await this.prisma.companyDocument.delete({ where: { id: Number(targetId) } });
    } else {
      await this.prisma.companyDocument.update({
        where: { id: Number(targetId) },
        data: { active: false },
      });
    }
  }

  // ─── Fila e registos ─────────────────────────────────────────────────────

  async listCandidates(query: CandidateQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.ComplianceRetentionCandidateWhereInput = { tenantId };
    if (query.ruleId) where.ruleId = query.ruleId;
    if (query.status) where.status = query.status;
    const [rows, total] = await Promise.all([
      this.prisma.complianceRetentionCandidate.findMany({
        where,
        orderBy: { executeAfter: 'asc' },
        skip,
        take,
        include: { rule: { select: { name: true, action: true } } },
      }),
      this.prisma.complianceRetentionCandidate.count({ where }),
    ]);
    const labels = await this.labelsFor(rows);
    return buildPaginatedResponse(
      rows.map(r => ({ ...r, label: labels.get(`${r.target}:${r.targetId}`) ?? null })),
      total,
      page,
      limit,
    );
  }

  /** Tira um item da fila (decisão humana de o manter). */
  async releaseCandidate(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const cand = await this.prisma.complianceRetentionCandidate.findFirst({
      where: { id, tenantId },
    });
    if (!cand) throw new NotFoundException('Item não encontrado.');
    if (cand.status === 'EXECUTED') throw new BadRequestException('O item já foi tratado.');
    const row = await this.prisma.complianceRetentionCandidate.update({
      where: { id },
      data: { status: 'RELEASED', blockedReason: 'Retirado da fila por decisão manual.' },
    });
    await this.audit.log(
      user.id,
      'RETENTION_RELEASE',
      COMPLIANCE_AUDIT.RETENTION_RULE,
      cand.ruleId,
      {
        target: cand.target,
        targetId: cand.targetId,
      },
    );
    return row;
  }

  async listLogs(page?: number, limit?: number) {
    const tenantId = await this.settings.resolveTenantId();
    const p = pageParams(page, limit);
    const where = { tenantId };
    const [rows, total] = await Promise.all([
      this.prisma.complianceRetentionJobLog.findMany({
        where,
        orderBy: { runAt: 'desc' },
        skip: p.skip,
        take: p.take,
        include: { rule: { select: { name: true } } },
      }),
      this.prisma.complianceRetentionJobLog.count({ where }),
    ]);
    return buildPaginatedResponse(rows, total, p.page, p.limit);
  }

  // ─── Legal holds ─────────────────────────────────────────────────────────

  async listHolds(query: HoldQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const now = new Date();
    const where: Prisma.ComplianceLegalHoldWhereInput = { tenantId };
    if (query.activeOnly === 'true') {
      where.releasedAt = null;
      where.OR = [{ activeUntil: null }, { activeUntil: { gt: now } }];
    }
    const [rows, total] = await Promise.all([
      this.prisma.complianceLegalHold.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.complianceLegalHold.count({ where }),
    ]);
    return buildPaginatedResponse(
      rows.map(h => ({
        ...h,
        inForce: !h.releasedAt && (!h.activeUntil || h.activeUntil > now) && h.activeFrom <= now,
      })),
      total,
      page,
      limit,
    );
  }

  async createHold(user: CurrentUserData, dto: CreateLegalHoldDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    if (dto.targetType && !dto.targetId) {
      throw new BadRequestException('Indique o alvo do legal hold.');
    }
    if (dto.targetType) await this.assertTargetExists(dto.targetType, dto.targetId as string);
    const row = await this.prisma.complianceLegalHold.create({
      data: {
        tenantId,
        reason: dto.reason,
        targetType: dto.targetType ?? null,
        targetId: dto.targetType ? dto.targetId : null,
        activeUntil: dto.activeUntil ? new Date(dto.activeUntil) : null,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.LEGAL_HOLD, row.id, {
      targetType: row.targetType,
      targetId: row.targetId,
      global: !row.targetType,
    });
    return row;
  }

  async releaseHold(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const hold = await this.prisma.complianceLegalHold.findFirst({ where: { id, tenantId } });
    if (!hold) throw new NotFoundException('Legal hold não encontrado.');
    if (hold.releasedAt) return hold;
    const row = await this.prisma.complianceLegalHold.update({
      where: { id },
      data: { releasedAt: new Date(), releasedById: user.id },
    });
    await this.audit.log(user.id, 'RELEASE', COMPLIANCE_AUDIT.LEGAL_HOLD, id, {
      targetType: hold.targetType,
      targetId: hold.targetId,
    });
    return row;
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  /** Itens que excederam o prazo da regra (sem os já tratados). */
  private async findEligible(
    rule: ComplianceRetentionRule,
    now: Date,
    take: number,
  ): Promise<Eligible[]> {
    const cutoff = cutoffFor(rule.retentionMonths, now);
    if (rule.target === 'DOCUMENT') {
      const rows = await this.prisma.document.findMany({
        where: {
          createdAt: { lt: cutoff },
          // Respeita o prazo próprio já definido no repositório de documentos.
          OR: [{ retentionUntil: null }, { retentionUntil: { lt: now } }],
          deletedAt: null,
          status:
            rule.action === 'DELETE' ? { not: 'DELETED' } : { notIn: ['ARCHIVED', 'DELETED'] },
          ...(rule.documentCategory ? { category: rule.documentCategory } : {}),
        },
        select: { id: true, title: true, createdAt: true, ownerId: true, createdById: true },
        orderBy: { createdAt: 'asc' },
        take,
      });
      return rows.map(r => ({
        id: String(r.id),
        label: r.title,
        createdAt: r.createdAt,
        scopes: this.documentScopes('DOCUMENT', r.id, [r.ownerId, r.createdById]),
      }));
    }
    const rows = await this.prisma.companyDocument.findMany({
      where: {
        createdAt: { lt: cutoff },
        ...(rule.action === 'ARCHIVE' ? { active: true } : {}),
        ...(rule.documentCategory ? { category: rule.documentCategory } : {}),
      },
      select: { id: true, title: true, createdAt: true, createdById: true },
      orderBy: { createdAt: 'asc' },
      take,
    });
    return rows.map(r => ({
      id: String(r.id),
      label: r.title,
      createdAt: r.createdAt,
      scopes: this.documentScopes('COMPANY_DOCUMENT', r.id, [r.createdById]),
    }));
  }

  private documentScopes(
    type: 'DOCUMENT' | 'COMPANY_DOCUMENT',
    id: number,
    userIds: (number | null)[],
  ): LegalHoldScope[] {
    return [
      { targetType: type, targetId: String(id) },
      ...userIds
        .filter((u): u is number => u != null)
        .map(u => ({ targetType: 'USER' as const, targetId: String(u) })),
    ];
  }

  /** Estado actual do alvo; null se já não existe ou já foi tratado por outra via. */
  private async loadTarget(
    target: ComplianceRetentionTarget,
    targetId: string,
  ): Promise<{ label: string; scopes: LegalHoldScope[] } | null> {
    const id = Number(targetId);
    if (target === 'DOCUMENT') {
      const d = await this.prisma.document.findUnique({
        where: { id },
        select: { title: true, ownerId: true, createdById: true, status: true },
      });
      if (!d || d.status === 'DELETED') return null;
      return {
        label: d.title,
        scopes: this.documentScopes('DOCUMENT', id, [d.ownerId, d.createdById]),
      };
    }
    const d = await this.prisma.companyDocument.findUnique({
      where: { id },
      select: { title: true, createdById: true },
    });
    if (!d) return null;
    return { label: d.title, scopes: this.documentScopes('COMPANY_DOCUMENT', id, [d.createdById]) };
  }

  private async labelsFor(rows: { target: ComplianceRetentionTarget; targetId: string }[]) {
    const out = new Map<string, string>();
    const docs = rows.filter(r => r.target === 'DOCUMENT').map(r => Number(r.targetId));
    const company = rows.filter(r => r.target === 'COMPANY_DOCUMENT').map(r => Number(r.targetId));
    const [a, b] = await Promise.all([
      docs.length
        ? this.prisma.document.findMany({
            where: { id: { in: docs } },
            select: { id: true, title: true },
          })
        : [],
      company.length
        ? this.prisma.companyDocument.findMany({
            where: { id: { in: company } },
            select: { id: true, title: true },
          })
        : [],
    ]);
    a.forEach(d => out.set(`DOCUMENT:${d.id}`, d.title));
    b.forEach(d => out.set(`COMPANY_DOCUMENT:${d.id}`, d.title));
    return out;
  }

  private async assertTargetExists(type: string, targetId: string) {
    const id = Number(targetId);
    if (!Number.isInteger(id)) throw new BadRequestException('O alvo indicado é inválido.');
    const found =
      type === 'DOCUMENT'
        ? await this.prisma.document.findUnique({ where: { id }, select: { id: true } })
        : type === 'COMPANY_DOCUMENT'
          ? await this.prisma.companyDocument.findUnique({ where: { id }, select: { id: true } })
          : await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!found) throw new BadRequestException('O alvo do legal hold não existe.');
  }

  private async assertNoDuplicate(
    tenantId: string,
    target: ComplianceRetentionTarget,
    documentCategory: DocCategoryType | null,
    exceptId?: string,
  ) {
    const dup = await this.prisma.complianceRetentionRule.findFirst({
      where: {
        tenantId,
        target,
        documentCategory,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (dup) {
      throw new BadRequestException('Já existe uma regra para este tipo de documento e categoria.');
    }
  }

  private async getRule(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.complianceRetentionRule.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Regra de retenção não encontrada.');
    return row;
  }
}
