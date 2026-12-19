// src/ai-hr/core/ai-prompts.service.ts
// Registo de prompts versionado (1.3.2). Os valores do utilizador entram sempre como dados
// delimitados (wrapUntrusted), nunca concatenados no texto do prompt.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AiFeature } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { AI_AUDIT } from './ai-hr.constants';
import { UNTRUSTED_NOTICE, wrapUntrusted } from './ai-privacy';
import { CreatePromptVersionDto } from './ai-hr.dto';

export interface RenderedPrompt {
  system: string;
  user: string;
  key: string;
  version: number;
}

/** Prompts por omissão que as abas registam no arranque (idempotente, por tenant). */
export interface PromptSeed {
  key: string;
  feature: AiFeature;
  system: string;
  userTemplate: string;
  description?: string;
}

@Injectable()
export class AiPromptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Substitui {{var}} por valores delimitados; variáveis em falta ficam vazias. */
  static renderTemplate(template: string, vars: Record<string, string>): string {
    return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, name: string) =>
      wrapUntrusted(name, vars[name] ?? ''),
    );
  }

  async render(
    tenantId: string,
    key: string,
    vars: Record<string, string>,
  ): Promise<RenderedPrompt> {
    const prompt = await this.prisma.aiPrompt.findUnique({
      where: { tenantId_key: { tenantId, key } },
      include: { versions: true },
    });
    if (!prompt) throw new NotFoundException(`Prompt «${key}» não registado.`);
    const v = prompt.versions.find(x => x.version === prompt.activeVersion);
    if (!v) throw new NotFoundException(`Versão activa do prompt «${key}» não existe.`);
    return {
      key,
      version: v.version,
      system: `${v.system}\n\n${UNTRUSTED_NOTICE}`,
      user: AiPromptsService.renderTemplate(v.userTemplate, vars),
    };
  }

  /** Garante que um prompt por omissão existe (não sobrepõe edições do tenant). */
  async ensureDefault(tenantId: string, seed: PromptSeed): Promise<void> {
    const found = await this.prisma.aiPrompt.findUnique({
      where: { tenantId_key: { tenantId, key: seed.key } },
    });
    if (found) return;
    await this.prisma.aiPrompt.create({
      data: {
        tenantId,
        key: seed.key,
        feature: seed.feature,
        description: seed.description,
        activeVersion: 1,
        versions: { create: { version: 1, system: seed.system, userTemplate: seed.userTemplate } },
      },
    });
  }

  list(tenantId: string) {
    return this.prisma.aiPrompt.findMany({
      where: { tenantId },
      orderBy: { key: 'asc' },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          select: { version: true, notes: true, createdAt: true },
        },
      },
    });
  }

  async get(tenantId: string, key: string) {
    const p = await this.prisma.aiPrompt.findUnique({
      where: { tenantId_key: { tenantId, key } },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (!p) throw new NotFoundException(`Prompt «${key}» não registado.`);
    return p;
  }

  /** Nova versão (não activa): activar é um passo explícito, para testar/comparar antes. */
  async createVersion(
    user: CurrentUserData,
    tenantId: string,
    key: string,
    dto: CreatePromptVersionDto,
  ) {
    const prompt = await this.prisma.aiPrompt.upsert({
      where: { tenantId_key: { tenantId, key } },
      update: dto.description ? { description: dto.description } : {},
      create: {
        tenantId,
        key,
        feature: dto.feature,
        description: dto.description,
        activeVersion: 0,
      },
      include: { versions: { select: { version: true } } },
    });
    const next = prompt.versions.reduce((m, v) => Math.max(m, v.version), 0) + 1;
    const version = await this.prisma.aiPromptVersion.create({
      data: {
        promptId: prompt.id,
        version: next,
        system: dto.system,
        userTemplate: dto.userTemplate,
        notes: dto.notes,
        createdById: user.id,
      },
    });
    if (prompt.activeVersion === 0) {
      await this.prisma.aiPrompt.update({
        where: { id: prompt.id },
        data: { activeVersion: next },
      });
    }
    await this.audit.logEntity(user.id, 'CREATE_VERSION', AI_AUDIT.PROMPT, prompt.id, {
      key,
      version: next,
    });
    return version;
  }

  async activate(user: CurrentUserData, tenantId: string, key: string, version: number) {
    const prompt = await this.get(tenantId, key);
    if (!prompt.versions.some(v => v.version === version)) {
      throw new BadRequestException('Essa versão não existe.');
    }
    const row = await this.prisma.aiPrompt.update({
      where: { id: prompt.id },
      data: { activeVersion: version },
    });
    await this.audit.logEntity(user.id, 'ACTIVATE_VERSION', AI_AUDIT.PROMPT, prompt.id, {
      key,
      version,
    });
    return row;
  }
}
