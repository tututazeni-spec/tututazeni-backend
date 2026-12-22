// src/administration/templates/adm-templates.service.ts
// 20.9 Modelos de documento, e-mail e certificado com variáveis permitidas, versões e catálogo
// global INNOVA. Modelo global (tenantId null) só o Super Admin edita; a empresa duplica.
// HTML sanitizado ao gravar e ao pré-visualizar; variáveis fora da lista são recusadas.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { buildVerifyUrl } from '../../certificates/certificate-renderer';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ADM_AUDIT, TEMPLATE_VARIABLES } from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { AdmContextService } from '../adm-context.service';
import { CreateTemplateDto, UpdateTemplateDto } from '../adm.dto';
import { renderTemplatePdf } from '../lib/template-pdf';
import { renderTemplate, sanitizeHtml, unknownVariables } from '../lib/template-render';
import type { BinaryFile } from '../data-transfer/adm-data-transfer.service';

const PDF_SAMPLE_FOOTER: Record<string, string> = {
  pt: 'Pré-visualização com dados de exemplo',
  en: 'Preview with sample data',
  fr: 'Aperçu avec des données d’exemple',
};

@Injectable()
export class AdmTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly audit: AdmAuditService,
  ) {}

  variables() {
    return {
      data: Object.entries(TEMPLATE_VARIABLES).map(([key, v]) => ({
        key,
        label: v.label,
        sample: v.sample,
      })),
    };
  }

  /** Modelos da empresa + catálogo global. Uma cópia da empresa esconde o global com o mesmo código/idioma. */
  async list(kind?: string, locale?: string) {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.read.admDocTemplate.findMany({
      where: {
        OR: [{ tenantId }, { tenantId: null }],
        ...(kind ? { kind } : {}),
        ...(locale ? { locale } : {}),
      },
      orderBy: [{ code: 'asc' }, { locale: 'asc' }],
      select: {
        id: true,
        tenantId: true,
        kind: true,
        code: true,
        name: true,
        locale: true,
        status: true,
        version: true,
        updatedAt: true,
      },
    });
    const own = new Set(rows.filter(r => r.tenantId).map(r => `${r.code}:${r.locale}`));
    return {
      data: rows
        .filter(r => r.tenantId || !own.has(`${r.code}:${r.locale}`))
        .map(r => ({ ...r, isGlobal: r.tenantId === null, overridden: false })),
    };
  }

  async get(id: string) {
    const t = await this.mustGet(id);
    const versions = await this.prisma.read.admDocTemplateVersion.findMany({
      where: { templateId: id },
      orderBy: { version: 'desc' },
      select: { version: true, createdAt: true, createdById: true },
    });
    return { ...t, isGlobal: t.tenantId === null, versions };
  }

  async create(user: CurrentUserData, dto: CreateTemplateDto) {
    const tenantId = dto.global ? null : await this.ctx.tenantId();
    if (dto.global) this.ctx.assertSuperAdmin(user);
    this.assertBody(dto.body);
    if (dto.kind === 'EMAIL' && !dto.subject?.trim())
      throw new BadRequestException('O modelo de e-mail precisa de assunto.');
    if (
      await this.prisma.admDocTemplate.findFirst({
        where: { tenantId, code: dto.code, locale: dto.locale },
      })
    ) {
      throw new ConflictException('Já existe um modelo com este código e idioma.');
    }
    const body = sanitizeHtml(dto.body);
    const t = await this.prisma.admDocTemplate.create({
      data: {
        tenantId,
        kind: dto.kind,
        code: dto.code,
        name: dto.name,
        locale: dto.locale,
        subject: dto.subject,
        body,
        versions: { create: { version: 1, subject: dto.subject, body, createdById: user.id } },
      },
    });
    await this.audit.log(user.id, 'ADM_TEMPLATE_CREATE', ADM_AUDIT.TEMPLATE, t.id, {
      code: t.code,
      locale: t.locale,
      global: !tenantId,
    });
    return t;
  }

  /** Copia um modelo (global ou da empresa) para a empresa, para o personalizar. */
  async duplicate(user: CurrentUserData, id: string) {
    const src = await this.mustGet(id);
    const tenantId = await this.ctx.tenantId();
    if (
      await this.prisma.admDocTemplate.findFirst({
        where: { tenantId, code: src.code, locale: src.locale },
      })
    ) {
      throw new ConflictException('A empresa já tem um modelo com este código e idioma.');
    }
    const t = await this.prisma.admDocTemplate.create({
      data: {
        tenantId,
        kind: src.kind,
        code: src.code,
        name: src.name,
        locale: src.locale,
        subject: src.subject,
        body: src.body,
        versions: {
          create: { version: 1, subject: src.subject, body: src.body, createdById: user.id },
        },
      },
    });
    await this.audit.log(user.id, 'ADM_TEMPLATE_DUPLICATE', ADM_AUDIT.TEMPLATE, t.id, {
      from: id,
      code: t.code,
    });
    return t;
  }

  /** Editar cria uma nova versão (o histórico fica). */
  async update(user: CurrentUserData, id: string, dto: UpdateTemplateDto) {
    const t = await this.mustGet(id);
    await this.assertEditable(user, t.tenantId);
    if (dto.body !== undefined) this.assertBody(dto.body);
    const bodyChanged = dto.body !== undefined || dto.subject !== undefined;
    const body = dto.body !== undefined ? sanitizeHtml(dto.body) : t.body;
    const subject = dto.subject ?? t.subject;
    const version = bodyChanged ? t.version + 1 : t.version;
    const updated = await this.prisma.$transaction(async tx => {
      if (bodyChanged) {
        await tx.admDocTemplateVersion.create({
          data: { templateId: id, version, subject, body, createdById: user.id },
        });
      }
      return tx.admDocTemplate.update({
        where: { id },
        data: { name: dto.name, status: dto.status, subject, body, version },
      });
    });
    await this.audit.log(user.id, 'ADM_TEMPLATE_UPDATE', ADM_AUDIT.TEMPLATE, id, {
      changed: Object.keys(dto),
      version,
    });
    return updated;
  }

  async restore(user: CurrentUserData, id: string, version: number) {
    const t = await this.mustGet(id);
    await this.assertEditable(user, t.tenantId);
    const v = await this.prisma.admDocTemplateVersion.findUnique({
      where: { templateId_version: { templateId: id, version } },
    });
    if (!v) throw new NotFoundException('Versão não encontrada.');
    return this.update(user, id, { body: v.body, subject: v.subject ?? undefined });
  }

  preview(body: string, locale: string) {
    this.assertBody(body);
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(TEMPLATE_VARIABLES)) values[k] = v.sample;
    return { locale, html: sanitizeHtml(renderTemplate(body, values, TEMPLATE_VARIABLES)) };
  }

  async previewSaved(id: string, draftBody?: string) {
    const t = await this.mustGet(id);
    const out = this.preview(draftBody ?? t.body, t.locale);
    return {
      ...out,
      subject: t.subject
        ? renderTemplate(
            t.subject,
            Object.fromEntries(Object.entries(TEMPLATE_VARIABLES).map(([k, v]) => [k, v.sample])),
            TEMPLATE_VARIABLES,
          )
        : null,
    };
  }

  /**
   * PDF do modelo (documento ou certificado). Sem `overrides` usa os valores de exemplo e marca o rodapé;
   * com `overrides` (só variáveis da lista) imprime os dados dados. Certificados (ou modelos que usam
   * `certificate.verifyUrl`/`certificate.code`) levam um QR para a página pública de verificação.
   */
  async renderPdf(
    user: CurrentUserData,
    id: string,
    overrides?: Record<string, string>,
  ): Promise<BinaryFile> {
    const t = await this.mustGet(id);
    if (t.kind === 'EMAIL')
      throw new BadRequestException('Só modelos de documento e certificado geram PDF.');
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(TEMPLATE_VARIABLES)) values[k] = v.sample;
    let sample = true;
    for (const [k, v] of Object.entries(overrides ?? {})) {
      if (!Object.prototype.hasOwnProperty.call(TEMPLATE_VARIABLES, k)) {
        throw new BadRequestException(`Variável não permitida: {{${k}}}.`);
      }
      if (typeof v !== 'string') continue;
      values[k] = v.slice(0, 500);
      sample = false;
    }
    // Código real sem ligação explícita: a ligação deriva do código (nunca do exemplo).
    if (overrides?.['certificate.code'] && !overrides['certificate.verifyUrl']) {
      values['certificate.verifyUrl'] = buildVerifyUrl(
        encodeURIComponent(overrides['certificate.code']),
      );
    }
    const wantsQr =
      t.kind === 'CERTIFICATE' || /\{\{\s*certificate\.(verifyUrl|code)\s*\}\}/.test(t.body);
    const qrUrl = wantsQr ? values['certificate.verifyUrl'] : undefined;
    if (qrUrl && !/^https?:\/\//i.test(qrUrl)) {
      throw new BadRequestException(
        'A ligação de verificação tem de começar por http:// ou https://.',
      );
    }
    const html = sanitizeHtml(renderTemplate(t.body, values, TEMPLATE_VARIABLES));
    const buffer = await renderTemplatePdf({
      html,
      title: t.name,
      locale: t.locale,
      qrUrl,
      certificate: t.kind === 'CERTIFICATE',
      footer: sample ? (PDF_SAMPLE_FOOTER[t.locale] ?? PDF_SAMPLE_FOOTER.pt) : undefined,
    });
    await this.audit.log(user.id, 'ADM_TEMPLATE_PDF', ADM_AUDIT.TEMPLATE, id, {
      code: t.code,
      locale: t.locale,
      sample,
      qr: !!qrUrl,
    });
    return {
      buffer,
      mime: 'application/pdf',
      filename: `${t.code.toLowerCase()}-${t.locale}.pdf`,
    };
  }

  private assertBody(body: string) {
    const bad = unknownVariables(body, TEMPLATE_VARIABLES);
    if (bad.length) {
      throw new BadRequestException(
        `Variáveis não permitidas: ${bad.map(b => `{{${b}}}`).join(', ')}.`,
      );
    }
  }

  private async assertEditable(user: CurrentUserData, tenantId: string | null) {
    if (tenantId === null) {
      if (!this.ctx.isSuperAdmin(user)) {
        throw new ForbiddenException(
          'Os modelos globais da INNOVA não se editam: duplique o modelo para o personalizar.',
        );
      }
      return;
    }
    if (tenantId !== (await this.ctx.tenantId()))
      throw new ForbiddenException('Modelo de outra empresa.');
  }

  private async mustGet(id: string) {
    const tenantId = await this.ctx.tenantId();
    const t = await this.prisma.read.admDocTemplate.findFirst({
      where: { id, OR: [{ tenantId }, { tenantId: null }] },
    });
    if (!t) throw new NotFoundException('Modelo não encontrado.');
    return t;
  }
}
