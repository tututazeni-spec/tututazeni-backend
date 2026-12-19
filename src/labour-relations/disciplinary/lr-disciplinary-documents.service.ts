// src/labour-relations/disciplinary/lr-disciplinary-documents.service.ts
// Documentos do processo (nota de culpa, ata, decisão) a partir de modelos configuráveis por tenant.
// Cada geração fica guardada (imutável, com SHA-256) e o que se entrega é sempre a versão registada.
// O acesso é o do caso (regra 14): o colaborador só vê a nota de culpa, atas realizadas e a decisão
// DEPOIS de comunicada; gerar exige o papel adequado dentro do caso.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  LrCaseRole,
  LrDecisionOutcome,
  LrDisciplinaryDocument,
  LrDocumentKind,
  LrDocumentTemplate,
  LrHearingStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PdfService } from '../../pdf/pdf.service';
import { UploadsService } from '../../uploads/uploads.service';
import { resolveExportBranding } from '../../common/helpers/export-branding';
import { CurrentUserData } from '../../common/types/current-user';
import { LrSettingsService } from '../settings/lr-settings.service';
import { LrAuditService } from '../lr-audit.service';
import { assertCanWrite } from '../lr-access';
import { LR_AUDIT } from '../lr.constants';
import { LrDisciplinaryService, caseRef } from './lr-disciplinary.service';
import {
  DEFAULT_TEMPLATES,
  DOCUMENT_VARIABLES,
  formatDate,
  formatDateTime,
  renderTemplate,
  unknownVariables,
} from './lr-document-templates';
import {
  GenerateDocumentDto,
  CreateTemplateDto,
  UpdateTemplateDto,
} from './lr-disciplinary-documents.dto';

const R = LrCaseRole;
export const DOCUMENT_OWNER_TYPE = 'LR_DISCIPLINARY_DOCUMENT';

/** Quem pode gerar cada tipo de documento (papel dentro do caso). */
const GENERATE_ROLES: Record<LrDocumentKind, readonly LrCaseRole[]> = {
  CHARGE: [R.OWNER, R.INSTRUCTOR],
  MINUTES: [R.OWNER, R.INSTRUCTOR],
  DECISION: [R.OWNER, R.DECISION_MAKER],
};

const OUTCOME_LABEL: Record<LrDecisionOutcome, string> = {
  ARCHIVE: 'Arquivamento do processo.',
  SANCTION: 'Aplicação de sanção disciplinar.',
};

@Injectable()
export class LrDisciplinaryDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LrSettingsService,
    private readonly cases: LrDisciplinaryService,
    private readonly uploads: UploadsService,
    private readonly pdf: PdfService,
    private readonly audit: LrAuditService,
  ) {}

  // ───────────────────────── Modelos ─────────────────────────

  variables() {
    return DOCUMENT_VARIABLES;
  }

  async listTemplates(kind?: LrDocumentKind) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.lrDocumentTemplate.findMany({
      where: { tenantId, ...(kind ? { kind } : {}) },
      orderBy: [{ kind: 'asc' }, { updatedAt: 'desc' }],
    });
    return { templates: rows, defaults: DEFAULT_TEMPLATES };
  }

  async createTemplate(user: CurrentUserData, dto: CreateTemplateDto) {
    assertCanWrite(user);
    this.assertVariables(dto.kind, dto.body);
    const tenantId = await this.settings.resolveTenantId();
    try {
      const row = await this.prisma.lrDocumentTemplate.create({
        data: { ...dto, tenantId, createdById: user.id },
      });
      await this.audit.log(user.id, 'CREATE', LR_AUDIT.DOCUMENT_TEMPLATE, row.id, {
        kind: row.kind,
      });
      return row;
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        throw new ConflictException(
          'Já existe um modelo com este nome para este tipo de documento.',
        );
      }
      throw e;
    }
  }

  async updateTemplate(user: CurrentUserData, id: string, dto: UpdateTemplateDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.lrDocumentTemplate.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Modelo não encontrado.');
    if (dto.body !== undefined) this.assertVariables(found.kind, dto.body);
    const row = await this.prisma.lrDocumentTemplate.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.DOCUMENT_TEMPLATE, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  private assertVariables(kind: LrDocumentKind, body: string): void {
    const bad = unknownVariables(kind, body);
    if (bad.length) {
      throw new BadRequestException(
        `Variáveis desconhecidas para este documento: ${bad.map(v => `{{${v}}}`).join(', ')}.`,
      );
    }
  }

  // ───────────────────────── Geração ─────────────────────────

  async generate(user: CurrentUserData, caseId: string, dto: GenerateDocumentDto) {
    assertCanWrite(user);
    const ctx = await this.cases.authorize(user, caseId, GENERATE_ROLES[dto.kind]);
    const { c } = ctx;
    const [employee, instructor, charge, decision] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: c.employeeId },
        select: { fullName: true, departmentId: true },
      }),
      c.instructorId
        ? this.prisma.user.findUnique({ where: { id: c.instructorId }, select: { fullName: true } })
        : null,
      this.prisma.lrDisciplinaryCharge.findUnique({ where: { caseId } }),
      this.prisma.lrDisciplinaryDecision.findUnique({ where: { caseId } }),
    ]);
    if (!employee) throw new NotFoundException('Colaborador não encontrado.');
    const dept = employee.departmentId
      ? await this.prisma.department.findUnique({
          where: { id: employee.departmentId },
          select: { name: true },
        })
      : null;
    const branding = await resolveExportBranding(this.prisma);
    const values: Record<string, string> = {
      'company.name': branding.name,
      'case.reference': caseRef(c.seq),
      'case.today': formatDate(new Date()),
      'employee.fullName': employee.fullName,
      'employee.department': dept?.name ?? '—',
      'instructor.fullName': instructor?.fullName ?? '—',
    };

    let hearingId: string | null = null;
    if (dto.kind === LrDocumentKind.CHARGE) {
      if (!charge) throw new ConflictException('Ainda não foi emitida a nota de culpa.');
      Object.assign(values, {
        'charge.facts': charge.factsText,
        'charge.rules': charge.violatedRules,
        'charge.issuedAt': formatDate(charge.issuedAt),
        'charge.responseDueAt': formatDate(charge.responseDueAt),
      });
    } else if (dto.kind === LrDocumentKind.MINUTES) {
      if (!dto.hearingId) throw new BadRequestException('Indique a audiência (hearingId).');
      const h = await this.prisma.lrDisciplinaryHearing.findFirst({
        where: { id: dto.hearingId, caseId },
      });
      if (!h) throw new NotFoundException('Audiência não encontrada.');
      if (h.status !== LrHearingStatus.HELD || !h.minutes) {
        throw new ConflictException(
          'A ata só se gera depois de a audiência estar realizada e com ata registada.',
        );
      }
      hearingId = h.id;
      const people =
        (h.participants as { userId?: number; externalName?: string; role: string }[] | null) ?? [];
      const names = await this.prisma.user.findMany({
        where: { id: { in: people.map(p => p.userId).filter((v): v is number => !!v) } },
        select: { id: true, fullName: true },
      });
      const byId = new Map(names.map(n => [n.id, n.fullName]));
      Object.assign(values, {
        'hearing.scheduledAt': formatDateTime(h.scheduledAt),
        'hearing.location': h.location ?? '—',
        'hearing.participants': people.length
          ? people
              .map(
                p => `• ${(p.userId && byId.get(p.userId)) || p.externalName || '—'} (${p.role})`,
              )
              .join('\n')
          : '—',
        'hearing.minutes': h.minutes,
      });
    } else {
      if (!decision) throw new ConflictException('Ainda não há decisão registada.');
      const [sanction, decider] = await Promise.all([
        decision.sanctionTypeId
          ? this.prisma.lrSanctionType.findUnique({ where: { id: decision.sanctionTypeId } })
          : null,
        this.prisma.user.findUnique({
          where: { id: decision.decidedById },
          select: { fullName: true },
        }),
      ]);
      Object.assign(values, {
        'decision.outcome': OUTCOME_LABEL[decision.outcome],
        'decision.justification': decision.justification,
        'decision.date': formatDate(decision.decidedAt),
        'decision.sanction': sanction?.name ?? 'Sem sanção.',
        'decision.durationDays': decision.durationDays ? `${decision.durationDays} dia(s)` : '—',
        'decision.appealDueAt': formatDate(decision.appealDueAt),
        'decidedBy.fullName': decider?.fullName ?? '—',
      });
    }

    const { template, tpl } = await this.pickTemplate(c.tenantId, dto.kind, dto.templateId);
    const body = renderTemplate(tpl.body, values);
    const signatureLines = tpl.signatures.map(s => renderTemplate(s, values));
    const bytes = await this.pdf.generateLabourDocumentPdf({
      title: tpl.title,
      reference: caseRef(c.seq),
      body,
      signatureLines,
      companyName: branding.name,
    });

    const stored = await this.uploads.storeGenerated(user.id, {
      fileName: `${tpl.title}-${caseRef(c.seq)}.pdf`,
      mimeType: 'application/pdf',
      bytes,
      purpose: 'LR_GENERATED_DOCUMENT',
    });
    await this.uploads.claim(stored.id, user.id, {
      type: DOCUMENT_OWNER_TYPE,
      id: caseId,
      purpose: 'LR_GENERATED_DOCUMENT',
    });
    const row = await this.prisma.lrDisciplinaryDocument.create({
      data: {
        caseId,
        kind: dto.kind,
        templateId: template?.id ?? null,
        hearingId,
        fileId: stored.id,
        sha256: stored.sha256,
        generatedById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.DISCIPLINARY, caseId, {
      action: 'DOCUMENT_GENERATED',
      documentId: row.id,
      kind: dto.kind,
      templateId: template?.id ?? null,
    });
    return row;
  }

  /** Modelo pedido, senão o ativo mais recente do tenant, senão o texto por omissão. */
  private async pickTemplate(
    tenantId: string,
    kind: LrDocumentKind,
    templateId?: string,
  ): Promise<{
    template: LrDocumentTemplate | null;
    tpl: { title: string; body: string; signatures: string[] };
  }> {
    const def = DEFAULT_TEMPLATES[kind];
    const row = templateId
      ? await this.prisma.lrDocumentTemplate.findFirst({
          where: { id: templateId, tenantId, kind, isActive: true },
        })
      : await this.prisma.lrDocumentTemplate.findFirst({
          where: { tenantId, kind, isActive: true },
          orderBy: { updatedAt: 'desc' },
        });
    if (templateId && !row)
      throw new BadRequestException('Modelo inválido ou inativo para este documento.');
    // O modelo do tenant substitui o corpo; título e assinaturas mantêm-se (ou seguem o nome do modelo).
    return {
      template: row,
      tpl: row ? { title: row.name, body: row.body, signatures: def.signatures } : def,
    };
  }

  // ───────────────────────── Leitura ─────────────────────────

  async list(user: CurrentUserData, caseId: string) {
    const ctx = await this.cases.authorize(user, caseId);
    if (ctx.view === 'observer')
      throw new ForbiddenException('Sem acesso aos documentos do processo.');
    const rows = await this.prisma.lrDisciplinaryDocument.findMany({
      where: { caseId },
      orderBy: { createdAt: 'desc' },
    });
    const visible = ctx.view === 'internal' ? rows : await this.visibleToParty(caseId, rows);
    await this.audit.log(user.id, 'LIST', LR_AUDIT.DISCIPLINARY, caseId, { view: 'documents' });
    return visible;
  }

  async download(user: CurrentUserData, caseId: string, documentId: string) {
    const ctx = await this.cases.authorize(user, caseId);
    if (ctx.view === 'observer')
      throw new ForbiddenException('Sem acesso aos documentos do processo.');
    const doc = await this.prisma.lrDisciplinaryDocument.findFirst({
      where: { id: documentId, caseId },
    });
    if (!doc) throw new NotFoundException('Documento não encontrado.');
    if (ctx.view === 'party' && (await this.visibleToParty(caseId, [doc])).length === 0) {
      throw new NotFoundException('Documento não encontrado.');
    }
    const file = await this.uploads.readForOwner(doc.fileId, {
      type: DOCUMENT_OWNER_TYPE,
      id: caseId,
    });
    await this.audit.log(user.id, 'READ', LR_AUDIT.DISCIPLINARY, caseId, {
      action: 'DOCUMENT_DOWNLOAD',
      documentId,
      kind: doc.kind,
    });
    return file;
  }

  /** O colaborador só vê a decisão depois de comunicada; nota de culpa e atas são-lhe devidas. */
  private async visibleToParty(
    caseId: string,
    rows: LrDisciplinaryDocument[],
  ): Promise<LrDisciplinaryDocument[]> {
    const decision = await this.prisma.lrDisciplinaryDecision.findUnique({
      where: { caseId },
      select: { communicatedAt: true },
    });
    return rows.filter(d => d.kind !== LrDocumentKind.DECISION || !!decision?.communicatedAt);
  }
}
