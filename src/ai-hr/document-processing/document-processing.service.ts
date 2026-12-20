// src/ai-hr/document-processing/document-processing.service.ts
// 16.9 AI Document Processing. O ficheiro original fica em StoredFile (não é copiado para
// terceiros). A classificação e a extracção são locais (regras); a IA só completa campos em falta
// de certificados e diplomas, sobre texto já redigido, e só se o valor existir mesmo no documento.
// Documentos sensíveis (identificação, atestados, contratos) nunca saem do servidor. O texto
// extraído não é guardado — só campos, avisos e a decisão do revisor. Nada passa a registo oficial
// sem confirmação humana, e a confirmação só grava na própria extracção.
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AiDataClass, AiExtractionStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { Role } from '../../auth/enums/role.enum';
import { UploadsService } from '../../uploads/uploads.service';
import { AiGatewayService, aiOk } from '../core/ai-gateway.service';
import { AiSettingsService } from '../core/ai-settings.service';
import { AiPromptsService } from '../core/ai-prompts.service';
import { JsonSchema } from '../core/ai-output';
import { AI_ADMIN_ROLES, AI_AUDIT } from '../core/ai-hr.constants';
import {
  DOCUMENTS_DISCLAIMER,
  DOCUMENTS_FEATURE,
  DOCUMENTS_LIMITS,
  DOCUMENTS_OWNER_TYPE,
  DOCUMENTS_PROMPT_KEY,
  DOCUMENTS_PROMPT_SEED,
  DOCUMENTS_UPLOAD_PURPOSE,
} from './document-processing.constants';
import {
  ConfirmExtractionDto,
  ExtractBatchDto,
  ExtractDocumentDto,
  ListExtractionsQueryDto,
  RejectExtractionDto,
} from './document-processing.dto';
import {
  DOC_TYPES,
  DOC_TYPE_CODES,
  DocTypeCode,
  DocWarning,
  ExtractedValue,
  WARNING_LABELS,
  buildWarnings,
  classify,
  displayValue,
  extractFields,
  fitnessLabel,
  groundedInText,
  isLegible,
} from './document-logic';
import { extractText } from './document-text';

const GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;

const AI_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    fields: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        props: {
          key: { type: 'string', maxLength: 40 },
          value: { type: 'string', maxLength: 200 },
          confidence: { type: 'number', min: 0, max: 1 },
        },
        optional: ['confidence'],
      },
    },
  },
};

interface AiFields {
  fields: { key: string; value: string; confidence?: number }[];
}

/** Dados auxiliares guardados em AiDocumentExtraction.checks. */
interface Checks {
  warnings: DocWarning[];
  sha256: string;
  mimeType: string;
  usedAi: boolean;
  sources: Record<string, 'RULE' | 'AI'>;
  batchId?: string;
  docTypeCorrectedTo?: DocTypeCode;
  fieldsCorrected?: number;
  rejectionReason?: string;
  requestLogId?: string;
}

function readChecks(raw: Prisma.JsonValue | null): Checks {
  const c = (raw ?? {}) as Partial<Checks>;
  return {
    warnings: c.warnings ?? [],
    sha256: c.sha256 ?? '',
    mimeType: c.mimeType ?? '',
    usedAi: Boolean(c.usedAi),
    sources: c.sources ?? {},
    batchId: c.batchId,
    docTypeCorrectedTo: c.docTypeCorrectedTo,
    fieldsCorrected: c.fieldsCorrected,
    rejectionReason: c.rejectionReason,
    requestLogId: c.requestLogId,
  };
}

function typeOf(code: string | null): DocTypeCode {
  return DOC_TYPE_CODES.includes(code as DocTypeCode) ? (code as DocTypeCode) : 'OTHER';
}

type ExtractionRow = Prisma.AiDocumentExtractionGetPayload<{ include: { fields: true } }>;

export interface BatchItemResult {
  fileId: string;
  ok: boolean;
  extractionId?: string;
  error?: string;
}

@Injectable()
export class DocumentProcessingService {
  private readonly seeded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
    private readonly gateway: AiGatewayService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly audit: AuditService,
  ) {}

  private isPrivileged(user: CurrentUserData): boolean {
    return GLOBAL_ROLES.includes(user.role?.name ?? '');
  }

  private assertCanUse(user: CurrentUserData): void {
    if ((user.role?.name ?? '') === Role.AUDITOR) {
      throw new ForbiddenException(
        'O perfil de auditoria não pode usar o processamento de documentos.',
      );
    }
  }

  private async ensurePrompt(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    await this.prompts.ensureDefault(tenantId, DOCUMENTS_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  /** Filtro de visibilidade: perfis globais vêem tudo; os outros só o que carregaram ou lhes diz respeito. */
  private scope(user: CurrentUserData, tenantId: string): Prisma.AiDocumentExtractionWhereInput {
    if (this.isPrivileged(user)) return { tenantId };
    return { tenantId, OR: [{ uploadedById: user.id }, { targetUserId: user.id }] };
  }

  private async load(user: CurrentUserData, id: string): Promise<ExtractionRow> {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiDocumentExtraction.findFirst({
      where: { id, ...this.scope(user, tenantId) },
      include: { fields: true },
    });
    // Mesma resposta para «não existe» e «não é seu»: sem enumeração.
    if (!row) throw new NotFoundException('Documento não encontrado.');
    return row;
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(DOCUMENTS_FEATURE, tenantId),
    ]);
    const privileged = this.isPrivileged(user);
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canUse: (user.role?.name ?? '') !== Role.AUDITOR,
      canBatch: privileged,
      canReveal: privileged,
      canChooseSubject: privileged,
      disclaimer: DOCUMENTS_DISCLAIMER,
      uploadPurpose: DOCUMENTS_UPLOAD_PURPOSE,
      batchMax: DOCUMENTS_LIMITS.batchMax,
      types: DOC_TYPE_CODES.map(code => ({
        code,
        label: DOC_TYPES[code].label,
        sensitive: DOC_TYPES[code].sensitive,
      })),
      kpis: await this.kpis(user, tenantId),
    };
  }

  // ── Extracção ──────────────────────────────────────────────────────────────
  async extract(user: CurrentUserData, dto: ExtractDocumentDto, batchId?: string) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(DOCUMENTS_FEATURE, tenantId),
    ]);
    if (s.killSwitch) throw new ForbiddenException('A IA está desactivada pelo administrador.');
    if (!feat.enabled) {
      throw new ForbiddenException('O processamento de documentos não está activo.');
    }
    await this.ensurePrompt(tenantId);

    const privileged = this.isPrivileged(user);
    if (dto.subjectUserId && dto.subjectUserId !== user.id && !privileged) {
      throw new ForbiddenException('Só o RH pode carregar documentos de outro colaborador.');
    }
    const subjectId = dto.subjectUserId ?? user.id;
    const subject = await this.prisma.user.findUnique({
      where: { id: subjectId },
      select: { id: true, fullName: true, birthDate: true },
    });
    if (!subject) throw new NotFoundException('Colaborador não encontrado.');

    const extractionId = randomUUID();
    const owner = {
      type: DOCUMENTS_OWNER_TYPE,
      id: extractionId,
      purpose: DOCUMENTS_UPLOAD_PURPOSE,
    };
    const meta = await this.uploads.claim(dto.fileId, user.id, owner);
    try {
      const { bytes } = await this.uploads.readForOwner(dto.fileId, {
        type: owner.type,
        id: owner.id,
      });
      const text = await extractText(meta.mimeType, bytes);
      const legible = isLegible(text);

      const cls = legible ? classify(text) : { type: 'OTHER' as DocTypeCode, confidence: 0 };
      const spec = DOC_TYPES[cls.type];
      const fields: ExtractedValue[] = legible ? extractFields(cls.type, text) : [];

      // A IA só completa o que as regras não acharam, em tipos não sensíveis, e só com valores
      // que existam mesmo no texto original.
      let usedAi = false;
      let requestLogId: string | undefined;
      const missing = fields.filter(f => !f.value && !f.masked).map(f => f.key);
      if (legible && spec.aiAllowed && !spec.sensitive && missing.length > 0) {
        const out = await this.gateway.run<AiFields>({
          user,
          feature: DOCUMENTS_FEATURE,
          purpose: 'Completar campos em falta de um documento',
          promptKey: DOCUMENTS_PROMPT_KEY,
          vars: {
            tipo: spec.label,
            chaves: missing.join(', '),
            texto: text.slice(0, DOCUMENTS_LIMITS.aiTextChars),
          },
          dataClass: AiDataClass.PSEUDONYMIZED,
          dataCategories: ['document_text'],
          knownNames: [subject.fullName],
          schema: AI_SCHEMA,
          maxTokens: 600,
          temperature: 0,
        });
        requestLogId = out.requestLogId || undefined;
        if (aiOk(out)) {
          for (const r of out.data.fields) {
            const f = fields.find(x => x.key === r.key && !x.value);
            const fieldSpec = spec.fields.find(x => x.key === r.key);
            if (!f || !fieldSpec || !r.value) continue;
            if (!groundedInText(r.value, fieldSpec.kind, text)) continue;
            f.value = r.value.trim().slice(0, 200);
            f.confidence = Math.min(0.8, r.confidence ?? 0.6);
            f.source = 'AI';
            usedAi = true;
          }
        }
      }

      const duplicate = await this.prisma.aiDocumentExtraction.findFirst({
        where: { tenantId, checks: { path: ['sha256'], equals: meta.sha256 } },
        select: { id: true },
      });
      const warnings: DocWarning[] = legible
        ? buildWarnings({
            type: cls.type,
            text,
            fields,
            registry: {
              fullName: subject.fullName,
              birthDate: subject.birthDate ? subject.birthDate.toISOString().slice(0, 10) : null,
            },
          })
        : ['ILLEGIBLE'];
      if (duplicate) warnings.push('DUPLICATE');

      const checks: Checks = {
        warnings,
        sha256: meta.sha256,
        mimeType: meta.mimeType,
        usedAi,
        sources: Object.fromEntries(fields.map(f => [f.key, f.source])),
        batchId,
        requestLogId,
      };
      const row = await this.prisma.aiDocumentExtraction.create({
        data: {
          id: extractionId,
          tenantId,
          uploadedById: user.id,
          fileName: meta.fileName,
          fileRef: meta.id,
          docType: cls.type,
          docTypeConfidence: cls.confidence,
          sensitive: spec.sensitive,
          status: AiExtractionStatus.PENDING_REVIEW,
          targetUserId: subject.id,
          checks: checks as unknown as Prisma.InputJsonValue,
          fields: {
            create: fields.map(f => ({
              key: f.key,
              value: f.value,
              confidence: f.confidence,
              masked: f.masked,
            })),
          },
        },
        include: { fields: true },
      });
      await this.audit.logEntity(user.id, 'EXTRACT', AI_AUDIT.DOCUMENTS, row.id, {
        docType: cls.type,
        sensitive: spec.sensitive,
        usedAi,
        warnings,
        subjectUserId: subject.id,
      });
      return this.toDetail(user, row);
    } catch (err) {
      await this.uploads.release(dto.fileId);
      throw err;
    }
  }

  /** Lote: processa um a um e devolve um relatório; um ficheiro com erro não pára os outros. */
  async extractBatch(user: CurrentUserData, dto: ExtractBatchDto) {
    this.assertCanUse(user);
    if (!this.isPrivileged(user)) {
      throw new ForbiddenException('O processamento em lote é reservado ao RH.');
    }
    const batchId = randomUUID();
    const items: BatchItemResult[] = [];
    for (const fileId of [...new Set(dto.fileIds)].slice(0, DOCUMENTS_LIMITS.batchMax)) {
      try {
        const r = await this.extract(user, { fileId, subjectUserId: dto.subjectUserId }, batchId);
        items.push({ fileId, ok: true, extractionId: r.id });
      } catch (e) {
        items.push({
          fileId,
          ok: false,
          error: e instanceof Error ? e.message : 'Erro desconhecido.',
        });
      }
    }
    await this.audit.logEntity(user.id, 'BATCH', AI_AUDIT.DOCUMENTS, batchId, {
      total: items.length,
      failed: items.filter(i => !i.ok).length,
    });
    return {
      batchId,
      processed: items.filter(i => i.ok).length,
      failed: items.filter(i => !i.ok).length,
      items,
    };
  }

  // ── Consulta ───────────────────────────────────────────────────────────────
  async list(user: CurrentUserData, q: ListExtractionsQueryDto) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.aiDocumentExtraction.findMany({
      where: { ...this.scope(user, tenantId), ...(q.status ? { status: q.status } : {}) },
      orderBy: { createdAt: 'desc' },
      take: DOCUMENTS_LIMITS.listMax,
      include: { _count: { select: { fields: true } } },
    });
    const ids = [...new Set(rows.map(r => r.targetUserId).filter((v): v is number => v !== null))];
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true },
        })
      : [];
    const names = new Map(users.map(u => [u.id, u.fullName]));
    return {
      items: rows.map(r => {
        const c = readChecks(r.checks);
        const t = typeOf(r.docType);
        return {
          id: r.id,
          fileName: r.fileName,
          docType: t,
          docTypeLabel: DOC_TYPES[t].label,
          sensitive: r.sensitive,
          status: r.status,
          warnings: c.warnings,
          subjectName: r.targetUserId ? (names.get(r.targetUserId) ?? null) : null,
          batchId: c.batchId ?? null,
          fieldCount: r._count.fields,
          createdAt: r.createdAt,
        };
      }),
    };
  }

  async detail(user: CurrentUserData, id: string) {
    const row = await this.load(user, id);
    return this.toDetail(user, row);
  }

  private async toDetail(user: CurrentUserData, row: ExtractionRow) {
    const c = readChecks(row.checks);
    const t = typeOf(row.docType);
    const spec = DOC_TYPES[t];
    const subject = row.targetUserId
      ? await this.prisma.user.findUnique({
          where: { id: row.targetUserId },
          select: { id: true, fullName: true },
        })
      : null;
    return {
      id: row.id,
      fileName: row.fileName,
      mimeType: c.mimeType,
      docType: t,
      docTypeLabel: spec.label,
      docTypeConfidence: row.docTypeConfidence ?? 0,
      docTypeCorrectedTo: c.docTypeCorrectedTo ?? null,
      sensitive: row.sensitive,
      status: row.status,
      usedAi: c.usedAi,
      subject,
      warnings: c.warnings.map(code => ({ code, label: WARNING_LABELS[code] })),
      rejectionReason: c.rejectionReason ?? null,
      reviewedAt: row.reviewedAt,
      createdAt: row.createdAt,
      fields: [...row.fields]
        .sort(
          (a, b) =>
            spec.fields.findIndex(x => x.key === a.key) -
            spec.fields.findIndex(x => x.key === b.key),
        )
        .map(f => {
          const fs = spec.fields.find(x => x.key === f.key);
          const shown = displayValue(f, false);
          return {
            id: f.id,
            key: f.key,
            label: fs?.label ?? f.key,
            kind: fs?.kind ?? 'text',
            value: f.key === 'fitness' && shown ? fitnessLabel(shown) : shown,
            confidence: f.confidence,
            source: c.sources[f.key] ?? 'RULE',
            masked: f.masked,
            corrected: f.correctedValue !== null,
            missing: (f.correctedValue ?? f.value) === null,
          };
        }),
      canReveal: this.isPrivileged(user),
      disclaimer: DOCUMENTS_DISCLAIMER,
    };
  }

  /** Original para a revisão lado a lado (só quem o carregou, o colaborador visado ou o RH). */
  async file(user: CurrentUserData, id: string) {
    const row = await this.load(user, id);
    if (!row.fileRef) throw new NotFoundException('Ficheiro não encontrado.');
    const { meta, bytes } = await this.uploads.readForOwner(row.fileRef, {
      type: DOCUMENTS_OWNER_TYPE,
      id: row.id,
    });
    await this.audit.logEntity(user.id, 'VIEW_FILE', AI_AUDIT.DOCUMENTS, row.id, {});
    return {
      fileName: meta.fileName,
      mimeType: meta.mimeType,
      dataUrl: `data:${meta.mimeType};base64,${bytes.toString('base64')}`,
    };
  }

  // ── Decisão humana ─────────────────────────────────────────────────────────
  async confirm(user: CurrentUserData, id: string, dto: ConfirmExtractionDto) {
    const row = await this.load(user, id);
    if (row.status !== AiExtractionStatus.PENDING_REVIEW) {
      throw new BadRequestException('Esta extracção já foi revista.');
    }
    const byId = new Map(row.fields.map(f => [f.id, f]));
    let corrected = 0;
    const updates: Prisma.PrismaPromise<unknown>[] = [];
    for (const c of dto.corrections ?? []) {
      const f = byId.get(c.fieldId);
      if (!f) throw new BadRequestException('Campo inexistente neste documento.');
      const next = c.value.trim();
      if (!next) throw new BadRequestException('O valor corrigido não pode ficar vazio.');
      if (next === (f.correctedValue ?? f.value)) continue;
      corrected++;
      updates.push(
        this.prisma.aiExtractedField.update({
          where: { id: f.id },
          data: { correctedValue: next },
        }),
      );
    }
    const c = readChecks(row.checks);
    const newType = dto.docType && dto.docType !== row.docType ? dto.docType : undefined;
    if (newType) c.docTypeCorrectedTo = newType;
    c.fieldsCorrected = corrected;
    updates.push(
      this.prisma.aiDocumentExtraction.update({
        where: { id: row.id },
        data: {
          status: AiExtractionStatus.CONFIRMED,
          reviewedById: user.id,
          reviewedAt: new Date(),
          checks: c as unknown as Prisma.InputJsonValue,
          ...(newType ? { docType: newType, sensitive: DOC_TYPES[newType].sensitive } : {}),
        },
      }),
    );
    await this.prisma.$transaction(updates);
    await this.audit.logEntity(user.id, 'CONFIRM', AI_AUDIT.DOCUMENTS, row.id, {
      fieldsCorrected: corrected,
      docTypeChanged: Boolean(newType),
    });
    return this.detail(user, row.id);
  }

  async reject(user: CurrentUserData, id: string, dto: RejectExtractionDto) {
    const row = await this.load(user, id);
    if (row.status !== AiExtractionStatus.PENDING_REVIEW) {
      throw new BadRequestException('Esta extracção já foi revista.');
    }
    const c = readChecks(row.checks);
    c.rejectionReason = dto.reason?.trim() || undefined;
    await this.prisma.aiDocumentExtraction.update({
      where: { id: row.id },
      data: {
        status: AiExtractionStatus.REJECTED,
        reviewedById: user.id,
        reviewedAt: new Date(),
        checks: c as unknown as Prisma.InputJsonValue,
      },
    });
    await this.audit.logEntity(user.id, 'REJECT', AI_AUDIT.DOCUMENTS, row.id, {});
    return this.detail(user, row.id);
  }

  /** Mostra um campo mascarado em claro. Só ADMIN/RH, e cada acesso fica em auditoria. */
  async reveal(user: CurrentUserData, fieldId: string) {
    this.assertCanUse(user);
    if (!this.isPrivileged(user)) {
      throw new ForbiddenException('Só o RH pode ver números de identificação completos.');
    }
    const tenantId = await this.settings.resolveTenantId();
    const f = await this.prisma.aiExtractedField.findFirst({
      where: { id: fieldId, extraction: { tenantId } },
    });
    if (!f) throw new NotFoundException('Campo não encontrado.');
    await this.audit.logEntity(user.id, 'REVEAL_FIELD', AI_AUDIT.DOCUMENTS, f.extractionId, {
      key: f.key,
    });
    return { id: f.id, value: f.correctedValue ?? f.value };
  }

  // ── KPIs ───────────────────────────────────────────────────────────────────
  private async kpis(user: CurrentUserData, tenantId: string) {
    const since = new Date(Date.now() - DOCUMENTS_LIMITS.kpiWindowDays * 86_400_000);
    const rows = await this.prisma.aiDocumentExtraction.findMany({
      where: { ...this.scope(user, tenantId), createdAt: { gte: since } },
      select: { status: true, checks: true },
      take: 5000,
    });
    const confirmed = rows.filter(r => r.status === AiExtractionStatus.CONFIRMED);
    const checks = confirmed.map(r => readChecks(r.checks));
    const typeOk = checks.filter(c => !c.docTypeCorrectedTo).length;
    return {
      windowDays: DOCUMENTS_LIMITS.kpiWindowDays,
      scope: this.isPrivileged(user) ? ('organization' as const) : ('self' as const),
      processed: rows.length,
      pending: rows.filter(r => r.status === AiExtractionStatus.PENDING_REVIEW).length,
      confirmed: confirmed.length,
      rejected: rows.filter(r => r.status === AiExtractionStatus.REJECTED).length,
      classifiedCorrectPct: confirmed.length ? Math.round((typeOk / confirmed.length) * 100) : null,
      fieldsCorrected: checks.reduce((n, c) => n + (c.fieldsCorrected ?? 0), 0),
      estimatedMinutesSaved: confirmed.length * DOCUMENTS_LIMITS.minutesSavedPerDoc,
    };
  }
}
