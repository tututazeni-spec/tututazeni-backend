// src/ai-hr/knowledge-assistant/knowledge-index.service.ts
// Indexação incremental (16.10): lê as fontes que já existem (Base de conhecimento, Biblioteca,
// Documentos institucionais) e mantém AiKnowledgeChunk com as permissões do original. Só altera
// o que mudou (hash de conteúdo+ACL); remove o que foi arquivado, apagado ou deixou de ser
// elegível. Conteúdo confidencial por engano fica de fora (título/etiquetas e nível de acesso).
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DocSensitivity, DocStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AiSettingsService } from '../core/ai-settings.service';
import { AI_LEADER_ROLES } from '../core/ai-hr.constants';
import { AUTHORIZED_DOC_CATEGORIES } from '../../ai-tutor/ai-knowledge.service';
import {
  DEFAULT_SOURCES,
  KNOWLEDGE_FEATURE,
  KNOWLEDGE_LIMITS,
  KNOWLEDGE_SOURCE_TYPES,
  KnowledgeOptions,
  KnowledgeSourceType,
} from './knowledge-assistant.constants';
import { chunkText, hashContent, isExcluded } from './knowledge-text';

/** Item de uma fonte já reduzido ao que o índice precisa. */
export interface IndexableItem {
  sourceId: string;
  title: string;
  version: string | null;
  text: string;
  allowedRoles: string[];
  departmentId: number | null;
}

export interface SyncStats {
  type: KnowledgeSourceType;
  scanned: number;
  indexed: number;
  unchanged: number;
  skipped: number;
  removed: number;
}

export function readOptions(raw: unknown): KnowledgeOptions {
  const o = (raw ?? {}) as Partial<KnowledgeOptions>;
  const sources = { ...DEFAULT_SOURCES };
  for (const t of KNOWLEDGE_SOURCE_TYPES) {
    const v = (o.sources as Record<string, unknown> | undefined)?.[t];
    if (typeof v === 'boolean') sources[t] = v;
  }
  return {
    sources,
    excludeKeywords: Array.isArray(o.excludeKeywords)
      ? o.excludeKeywords.filter((k): k is string => typeof k === 'string').slice(0, 50)
      : [],
    minutesPerAnswer: typeof o.minutesPerAnswer === 'number' ? o.minutesPerAnswer : undefined,
  };
}

@Injectable()
export class KnowledgeIndexService {
  private readonly logger = new Logger(KnowledgeIndexService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
  ) {}

  /** Reindexação incremental a cada 15 minutos, só se a funcionalidade estiver activa. */
  @Cron('*/15 * * * *')
  async scheduled(): Promise<void> {
    try {
      const tenantId = await this.settings.resolveTenantId();
      const [s, feat] = await Promise.all([
        this.settings.get(tenantId),
        this.settings.getFeature(KNOWLEDGE_FEATURE, tenantId),
      ]);
      if (s.killSwitch || !feat.enabled) return;
      await this.syncAll(tenantId);
    } catch (e) {
      this.logger.error(
        `Indexação falhou: ${e instanceof Error ? e.message : 'erro desconhecido'}`,
      );
    }
  }

  async syncAll(tenantId: string): Promise<SyncStats[]> {
    if (this.running) return [];
    this.running = true;
    try {
      const feat = await this.settings.getFeature(KNOWLEDGE_FEATURE, tenantId);
      const opts = readOptions(feat.options);
      const stats: SyncStats[] = [];
      for (const type of KNOWLEDGE_SOURCE_TYPES) {
        stats.push(
          opts.sources[type]
            ? await this.syncType(tenantId, type, opts)
            : await this.removeType(tenantId, type),
        );
      }
      return stats;
    } finally {
      this.running = false;
    }
  }

  /** Fonte desligada: tudo o que veio dela sai do índice imediatamente. */
  private async removeType(tenantId: string, type: KnowledgeSourceType): Promise<SyncStats> {
    const res = await this.prisma.aiKnowledgeChunk.deleteMany({
      where: { tenantId, sourceType: type },
    });
    return { type, scanned: 0, indexed: 0, unchanged: 0, skipped: 0, removed: res.count };
  }

  private async syncType(
    tenantId: string,
    type: KnowledgeSourceType,
    opts: KnowledgeOptions,
  ): Promise<SyncStats> {
    const stats: SyncStats = { type, scanned: 0, indexed: 0, unchanged: 0, skipped: 0, removed: 0 };
    const eligibleIds = new Set<string>();
    let cursor: string | number | undefined;
    for (;;) {
      const items = await this.loadBatch(type, cursor, opts);
      if (items.rows.length === 0) break;
      for (const item of items.rows) {
        stats.scanned += 1;
        if (isExcluded(item.title, items.tags.get(item.sourceId) ?? [], opts.excludeKeywords)) {
          stats.skipped += 1;
          continue;
        }
        eligibleIds.add(item.sourceId);
        const changed = await this.upsertItem(tenantId, type, item);
        if (changed) stats.indexed += 1;
        else stats.unchanged += 1;
      }
      cursor = items.next;
      if (cursor === undefined) break;
    }
    // Remove o que já não é elegível (arquivado, apagado, retirado o acesso, expirado).
    const existing = await this.prisma.aiKnowledgeChunk.findMany({
      where: { tenantId, sourceType: type },
      select: { sourceId: true },
      distinct: ['sourceId'],
    });
    const stale = existing.map(e => e.sourceId).filter(id => !eligibleIds.has(id));
    if (stale.length > 0) {
      const res = await this.prisma.aiKnowledgeChunk.deleteMany({
        where: { tenantId, sourceType: type, sourceId: { in: stale } },
      });
      stats.removed = res.count;
    }
    return stats;
  }

  /** Substitui os pedaços de um item se o conteúdo ou a ACL mudaram. Devolve true se mudou. */
  async upsertItem(
    tenantId: string,
    type: KnowledgeSourceType,
    item: IndexableItem,
  ): Promise<boolean> {
    const chunks = chunkText(`${item.text}`);
    const fullHash = hashContent([
      item.title,
      item.version,
      item.allowedRoles.join(','),
      String(item.departmentId),
      ...chunks.map(c => c.content),
    ]);
    const current = await this.prisma.aiKnowledgeChunk.findFirst({
      where: { tenantId, sourceType: type, sourceId: item.sourceId },
      select: { contentHash: true },
    });
    if (current && current.contentHash === fullHash) return false;
    if (chunks.length === 0) {
      await this.prisma.aiKnowledgeChunk.deleteMany({
        where: { tenantId, sourceType: type, sourceId: item.sourceId },
      });
      return false;
    }
    await this.prisma.$transaction([
      this.prisma.aiKnowledgeChunk.deleteMany({
        where: { tenantId, sourceType: type, sourceId: item.sourceId },
      }),
      this.prisma.aiKnowledgeChunk.createMany({
        data: chunks.map(c => ({
          tenantId,
          sourceType: type,
          sourceId: item.sourceId,
          title: item.title.slice(0, 300),
          section: c.section,
          version: item.version,
          content: c.content,
          contentHash: fullHash,
          allowedRoles: item.allowedRoles,
          departmentId: item.departmentId,
        })),
      }),
    ]);
    return true;
  }

  // ── Leitura das fontes ─────────────────────────────────────────────────────
  private async loadBatch(
    type: KnowledgeSourceType,
    cursor: string | number | undefined,
    _opts: KnowledgeOptions,
  ): Promise<{ rows: IndexableItem[]; tags: Map<string, string[]>; next?: string | number }> {
    const now = new Date();
    const take = KNOWLEDGE_LIMITS.batch;
    const tags = new Map<string, string[]>();
    if (type === 'KNOWLEDGE_ARTICLE') {
      const where: Prisma.KnowledgeArticleWhereInput = {
        status: 'PUBLISHED',
        accessLevel: { not: 'CONFIDENTIAL' },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] },
        ],
      };
      const list = await this.prisma.knowledgeArticle.findMany({
        where,
        orderBy: { id: 'asc' },
        take,
        ...(typeof cursor === 'number' ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: {
          id: true,
          title: true,
          summary: true,
          content: true,
          accessLevel: true,
          restrictedDepartmentId: true,
          updatedAt: true,
          tags: { select: { name: true } },
          versions: { select: { version: true }, orderBy: { version: 'desc' }, take: 1 },
        },
      });
      const rows: IndexableItem[] = [];
      for (const a of list) {
        tags.set(
          String(a.id),
          a.tags.map(t => t.name),
        );
        // DEPARTMENT sem departamento definido não se consegue restringir: não se indexa.
        if (a.accessLevel === 'DEPARTMENT' && a.restrictedDepartmentId === null) continue;
        const v = a.versions[0]?.version;
        rows.push({
          sourceId: String(a.id),
          title: a.title,
          version: v ? `v${v}` : `actualizado em ${a.updatedAt.toISOString().slice(0, 10)}`,
          text: [a.summary ?? '', a.content].filter(Boolean).join('\n'),
          // ROLE: o artigo não guarda a lista de papéis; assume-se o conjunto das chefias.
          allowedRoles: a.accessLevel === 'ROLE' ? [...AI_LEADER_ROLES] : [],
          departmentId: a.accessLevel === 'DEPARTMENT' ? a.restrictedDepartmentId : null,
        });
      }
      return { rows, tags, next: list.length === take ? list[list.length - 1].id : undefined };
    }
    if (type === 'LIBRARY') {
      const list = await this.prisma.libraryItem.findMany({
        where: {
          deletedAt: null,
          isApproved: true,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        orderBy: { id: 'asc' },
        take,
        ...(typeof cursor === 'string' ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: {
          id: true,
          title: true,
          subtitle: true,
          description: true,
          version: true,
          tags: true,
          keywords: true,
          categories: true,
          targetRoles: true,
          departmentId: true,
        },
      });
      const rows: IndexableItem[] = list.map(i => {
        tags.set(i.id, [...i.tags, ...i.categories]);
        return {
          sourceId: i.id,
          title: i.title,
          version: `v${i.version}`,
          text: [i.subtitle, i.description, [...i.keywords, ...i.tags].join(', ')]
            .filter(Boolean)
            .join('\n'),
          allowedRoles: i.targetRoles,
          departmentId: i.departmentId,
        };
      });
      return { rows, tags, next: list.length === take ? list[list.length - 1].id : undefined };
    }
    // DOCUMENT: só conteúdo institucional público/interno, sem permissões individuais nem
    // departamento em texto livre (não se consegue mapear com segurança).
    const list = await this.prisma.document.findMany({
      where: {
        status: DocStatus.ACTIVE,
        deletedAt: null,
        archivedAt: null,
        category: { in: [...AUTHORIZED_DOC_CATEGORIES] },
        sensitivity: { in: [DocSensitivity.PUBLIC, DocSensitivity.INTERNAL] },
        department: null,
        permissions: { none: {} },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: { id: 'asc' },
      take,
      ...(typeof cursor === 'number' ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        title: true,
        description: true,
        ocrText: true,
        version: true,
        tags: true,
      },
    });
    // Documentos institucionais: sem restrição por papel nem departamento.
    const noRoles: string[] = [];
    const noDept: number | null = null;
    const rows: IndexableItem[] = list.map(d => {
      tags.set(String(d.id), d.tags);
      return {
        sourceId: String(d.id),
        title: d.title,
        version: `v${d.version}`,
        text: [d.description ?? '', d.ocrText ?? ''].filter(Boolean).join('\n'),
        allowedRoles: noRoles,
        departmentId: noDept,
      };
    });
    return { rows, tags, next: list.length === take ? list[list.length - 1].id : undefined };
  }

  /** Estado do índice por fonte (lista de fontes indexadas, auditável). */
  async stats(tenantId: string) {
    const rows = await this.prisma.aiKnowledgeChunk.groupBy({
      by: ['sourceType'],
      where: { tenantId },
      _count: { _all: true },
      _max: { indexedAt: true },
    });
    const docs = await Promise.all(
      KNOWLEDGE_SOURCE_TYPES.map(async t => ({
        type: t,
        documents: (
          await this.prisma.aiKnowledgeChunk.findMany({
            where: { tenantId, sourceType: t },
            select: { sourceId: true },
            distinct: ['sourceId'],
          })
        ).length,
      })),
    );
    return KNOWLEDGE_SOURCE_TYPES.map(t => ({
      type: t,
      documents: docs.find(d => d.type === t)?.documents ?? 0,
      chunks: rows.find(r => r.sourceType === t)?._count._all ?? 0,
      lastIndexedAt: rows.find(r => r.sourceType === t)?._max.indexedAt ?? null,
    }));
  }
}
