// src/administration/forms/adm-forms.service.ts
// 20.7 Formulários personalizados. Publicado = imutável; editar um publicado cria nova versão
// (rascunho) com o mesmo `rootId`; as submissões guardam a versão com que foram feitas.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ADM_AUDIT, FORM_MODULES } from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { AdmContextService } from '../adm-context.service';
import { CreateFormDto, UpdateFormDto } from '../adm.dto';
import { FormSchema, validateAnswers, validateSchema } from '../lib/form-schema';

@Injectable()
export class AdmFormsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly audit: AdmAuditService,
  ) {}

  async list(status?: string, module?: string) {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.read.admFormDefinition.findMany({
      where: { tenantId, ...(status ? { status } : {}), ...(module ? { module } : {}) },
      orderBy: [{ rootId: 'asc' }, { version: 'desc' }],
      select: {
        id: true,
        rootId: true,
        version: true,
        name: true,
        module: true,
        status: true,
        createdAt: true,
        publishedAt: true,
        _count: { select: { submissions: true } },
      },
    });
    return {
      data: rows.map(({ _count, ...r }) => ({ ...r, submissionCount: _count.submissions })),
      meta: { total: rows.length },
    };
  }

  /** Formulários publicados de um módulo (para o FormRenderer noutros módulos). */
  async published(module?: string) {
    const tenantId = await this.ctx.tenantId();
    const all = await this.prisma.read.admFormDefinition.findMany({
      where: { tenantId, status: 'PUBLISHED', ...(module ? { module } : {}) },
      orderBy: { version: 'desc' },
      select: { id: true, rootId: true, version: true, name: true, module: true },
    });
    const seen = new Set<string>();
    return { data: all.filter(f => (seen.has(f.rootId) ? false : (seen.add(f.rootId), true))) };
  }

  async get(id: string, requirePublished = false) {
    const tenantId = await this.ctx.tenantId();
    const f = await this.prisma.read.admFormDefinition.findFirst({ where: { id, tenantId } });
    if (!f || (requirePublished && f.status !== 'PUBLISHED'))
      throw new NotFoundException('Formulário não encontrado.');
    return f;
  }

  async create(user: CurrentUserData, dto: CreateFormDto) {
    this.assertModule(dto.module);
    this.assertSchema(dto.schema);
    const tenantId = await this.ctx.tenantId();
    const form = await this.prisma.admFormDefinition.create({
      data: {
        tenantId,
        rootId: 'pending',
        name: dto.name,
        module: dto.module,
        schema: dto.schema as Prisma.InputJsonValue,
        createdById: user.id,
      },
    });
    const withRoot = await this.prisma.admFormDefinition.update({
      where: { id: form.id },
      data: { rootId: form.id },
    });
    await this.audit.log(user.id, 'ADM_FORM_CREATE', ADM_AUDIT.FORM, form.id, {
      name: dto.name,
      module: dto.module ?? null,
    });
    return withRoot;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateFormDto) {
    const f = await this.get(id);
    if (f.status !== 'DRAFT') {
      throw new ConflictException(
        'Só os rascunhos se editam. Crie uma nova versão para alterar um formulário publicado.',
      );
    }
    if (dto.module !== undefined) this.assertModule(dto.module);
    if (dto.schema) this.assertSchema(dto.schema);
    const updated = await this.prisma.admFormDefinition.update({
      where: { id },
      data: {
        name: dto.name,
        module: dto.module,
        ...(dto.schema ? { schema: dto.schema as Prisma.InputJsonValue } : {}),
      },
    });
    await this.audit.log(user.id, 'ADM_FORM_UPDATE', ADM_AUDIT.FORM, id, {
      changed: Object.keys(dto),
    });
    return updated;
  }

  async publish(user: CurrentUserData, id: string) {
    const f = await this.get(id);
    if (f.status !== 'DRAFT') throw new ConflictException('Só um rascunho pode ser publicado.');
    this.assertSchema(f.schema);
    // Publicar uma versão arquiva a anterior publicada do mesmo formulário.
    const [, updated] = await this.prisma.$transaction([
      this.prisma.admFormDefinition.updateMany({
        where: { rootId: f.rootId, status: 'PUBLISHED' },
        data: { status: 'ARCHIVED' },
      }),
      this.prisma.admFormDefinition.update({
        where: { id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      }),
    ]);
    await this.audit.log(user.id, 'ADM_FORM_PUBLISH', ADM_AUDIT.FORM, id, { version: f.version });
    return updated;
  }

  async newVersion(user: CurrentUserData, id: string) {
    const f = await this.get(id);
    const draft = await this.prisma.admFormDefinition.findFirst({
      where: { rootId: f.rootId, status: 'DRAFT' },
    });
    if (draft)
      throw new ConflictException(
        'Já existe um rascunho desta versão: edite-o ou publique-o primeiro.',
      );
    const last = await this.prisma.admFormDefinition.aggregate({
      where: { rootId: f.rootId },
      _max: { version: true },
    });
    const created = await this.prisma.admFormDefinition.create({
      data: {
        tenantId: f.tenantId,
        rootId: f.rootId,
        version: (last._max.version ?? f.version) + 1,
        name: f.name,
        module: f.module,
        schema: f.schema,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'ADM_FORM_NEW_VERSION', ADM_AUDIT.FORM, created.id, {
      rootId: f.rootId,
      version: created.version,
    });
    return created;
  }

  async archive(user: CurrentUserData, id: string) {
    const f = await this.get(id);
    const updated = await this.prisma.admFormDefinition.update({
      where: { id },
      data: { status: 'ARCHIVED' },
    });
    await this.audit.log(user.id, 'ADM_FORM_ARCHIVE', ADM_AUDIT.FORM, id, { was: f.status });
    return updated;
  }

  async remove(user: CurrentUserData, id: string) {
    const f = await this.get(id);
    if (f.status !== 'DRAFT')
      throw new ConflictException('Só rascunhos podem ser eliminados; arquive os restantes.');
    const subs = await this.prisma.admFormSubmission.count({ where: { formId: id } });
    if (subs > 0) throw new ConflictException('O rascunho já tem submissões.');
    await this.prisma.admFormDefinition.delete({ where: { id } });
    await this.audit.log(user.id, 'ADM_FORM_DELETE', ADM_AUDIT.FORM, id, { name: f.name });
    return { ok: true };
  }

  /** Submissão: validada no servidor contra a versão publicada. */
  async submit(user: CurrentUserData, id: string, answers: Record<string, unknown>) {
    const f = await this.get(id, true);
    const { clean, errors } = validateAnswers(f.schema as unknown as FormSchema, answers);
    if (errors.length)
      throw new BadRequestException(
        `Há respostas inválidas: ${errors.map(e => e.message).join(' ')}`,
      );
    const s = await this.prisma.admFormSubmission.create({
      data: {
        tenantId: f.tenantId,
        formId: f.id,
        version: f.version,
        submittedBy: user.id,
        answers: clean as Prisma.InputJsonValue,
      },
    });
    // Só ids e versão: as respostas podem ter dados pessoais.
    await this.audit.log(user.id, 'ADM_FORM_SUBMIT', ADM_AUDIT.FORM_SUBMISSION, s.id, {
      formId: f.id,
      version: f.version,
    });
    return { id: s.id, createdAt: s.createdAt };
  }

  async submissions(id: string, page = 1, limit = 20) {
    const f = await this.get(id);
    const where = { tenantId: f.tenantId, form: { rootId: f.rootId } };
    const [total, rows] = await Promise.all([
      this.prisma.read.admFormSubmission.count({ where }),
      this.prisma.read.admFormSubmission.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      data: rows,
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  private assertModule(m?: string) {
    if (m && !(FORM_MODULES as readonly string[]).includes(m))
      throw new BadRequestException('Módulo de utilização inválido.');
  }

  private assertSchema(schema: unknown) {
    const errors = validateSchema(schema);
    if (errors.length)
      throw new BadRequestException(`O esquema do formulário é inválido: ${errors.join(' ')}`);
  }
}
