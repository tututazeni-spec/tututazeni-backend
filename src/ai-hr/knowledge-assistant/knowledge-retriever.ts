// src/ai-hr/knowledge-assistant/knowledge-retriever.ts
// Recuperação de pedaços relevantes. A interface permite trocar a implementação (ex.: embeddings
// com pgvector) sem mexer no assistente. A implementação por omissão usa pesquisa de texto
// integral do Postgres (config «portuguese»), com filtro de permissões FEITO NA CONSULTA — um
// pedaço a que o utilizador não tem acesso nunca chega ao serviço nem ao modelo.
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { KNOWLEDGE_LIMITS } from './knowledge-assistant.constants';
import { buildTsQuery } from './knowledge-text';

export interface KnowledgeViewer {
  roleName: string;
  departmentId: number | null;
  /** ADMIN/RH: vêem tudo o que está indexado (gerem os conteúdos). */
  global: boolean;
}

export interface KnowledgeHit {
  id: string;
  sourceType: string;
  sourceId: string;
  title: string;
  section: string | null;
  version: string | null;
  content: string;
  score: number;
}

export abstract class KnowledgeRetriever {
  abstract search(
    tenantId: string,
    question: string,
    viewer: KnowledgeViewer,
    limit?: number,
  ): Promise<KnowledgeHit[]>;
}

@Injectable()
export class PgFtsRetriever extends KnowledgeRetriever {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async search(
    tenantId: string,
    question: string,
    viewer: KnowledgeViewer,
    limit: number = KNOWLEDGE_LIMITS.topK,
  ): Promise<KnowledgeHit[]> {
    const tsq = buildTsQuery(question);
    if (!tsq) return [];
    const dept = viewer.departmentId ?? -1;
    const rows = await this.prisma.$queryRaw<KnowledgeHit[]>(Prisma.sql`
      SELECT c.id, c."sourceType", c."sourceId", c.title, c.section, c.version, c.content,
             ts_rank_cd(c.vec, q.query)::float8 AS score
      FROM (
        SELECT k.*, to_tsvector('portuguese', translate(lower(k.title || ' ' || coalesce(k.section, '') || ' ' || k.content),
          'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')) AS vec
        FROM ai_knowledge_chunks k
        WHERE k."tenantId" = ${tenantId}
          AND k.archived = false
          AND (${viewer.global} OR cardinality(k."allowedRoles") = 0 OR ${viewer.roleName} = ANY (k."allowedRoles"))
          AND (${viewer.global} OR k."departmentId" IS NULL OR k."departmentId" = ${dept})
      ) c, to_tsquery('portuguese', ${tsq}) AS q(query)
      WHERE c.vec @@ q.query
      ORDER BY score DESC
      LIMIT ${limit}
    `);
    return rows.filter(r => r.score >= KNOWLEDGE_LIMITS.minScore);
  }
}
