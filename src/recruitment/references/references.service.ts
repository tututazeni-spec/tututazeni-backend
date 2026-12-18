// src/recruitment/references/references.service.ts
// Aba 2.11 — Verificação de referências e validações (identidade, formação, cadastro
// criminal, empregos anteriores). Só se contacta um referente com CONSENTIMENTO do candidato
// (finalidade REFERENCE_CHECK); o questionário vai por link único (token só em hash).
import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { RECRUITMENT_AUDIT } from '../recruitment.constants';
import { assertCanWrite, isRecruitmentAdmin, roleNameOf } from '../recruitment-access';
import {
  CreateCheckDto,
  RecordCheckDto,
  REFERENCE_QUESTIONS,
  RequestCheckDto,
  SubmitReferenceDto,
} from './references.dto';

export const REFERENCE_CONSENT_PURPOSE = 'REFERENCE_CHECK';
const LINK_DAYS = 14;

@Injectable()
export class ReferencesService {
  private readonly logger = new Logger(ReferencesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly mail: MailService,
  ) {}

  async create(user: CurrentUserData, dto: CreateCheckDto) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: dto.applicationId, tenantId },
      select: { id: true },
    });
    if (!app) throw new NotFoundException('Candidatura não encontrada.');
    const check = await this.prisma.referenceCheck.create({
      data: { ...dto, tenantId, createdById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', RECRUITMENT_AUDIT.referenceCheck, check.id, {
      kind: dto.kind,
      mandatory: Boolean(dto.mandatory),
    });
    return this.safe(check);
  }

  async listForApplication(user: CurrentUserData, applicationId: string) {
    this.assertCanRead(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.referenceCheck.findMany({
      where: { tenantId, applicationId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(r => this.safe(r));
  }

  /** Envia o questionário ao referente (exige consentimento do candidato). */
  async request(user: CurrentUserData, id: string, dto: RequestCheckDto) {
    this.assertAdmin(user);
    const check = await this.findOrThrow(id);
    if (check.kind !== 'PROFESSIONAL_REFERENCE') {
      throw new BadRequestException('Só referências profissionais têm questionário por e-mail.');
    }
    if (check.status === 'COMPLETED')
      throw new ConflictException('Esta verificação já está concluída.');
    const app = await this.prisma.jobApplication.findUnique({
      where: { id: check.applicationId },
      select: {
        candidateId: true,
        candidate: { select: { fullName: true } },
        vacancy: { select: { title: true } },
      },
    });
    if (!app) throw new NotFoundException('Candidatura não encontrada.');
    await this.assertReferenceConsent(check.tenantId, app.candidateId);

    const token = randomBytes(32).toString('hex');
    await this.prisma.referenceCheck.update({
      where: { id },
      data: {
        tokenHash: this.hash(token),
        status: 'IN_PROGRESS',
        requestedAt: new Date(),
        refereeContact: dto.email,
      },
    });
    const base = (
      process.env.FRONTEND_URL?.split(',')[0]?.trim() ||
      process.env.APP_URL ||
      'http://localhost:3000'
    ).replace(/\/+$/, '');
    try {
      await this.mail.sendNotification(
        dto.email,
        'Pedido de referência profissional',
        `Olá ${check.refereeName ?? ''},\n\n${app.candidate.fullName} indicou-o/a como referência profissional` +
          `${app.vacancy ? ` para a vaga "${app.vacancy.title}"` : ''}. ` +
          `Agradecemos que responda ao breve questionário (válido ${LINK_DAYS} dias):\n` +
          `${base}/carreiras/referencia/${token}\n\nAs respostas são confidenciais e tratadas apenas para fins de recrutamento.\n\nEquipa de Recrutamento`,
      );
    } catch (e) {
      this.logger.warn(`Falha ao enviar pedido de referência: ${(e as Error).message}`);
    }
    await this.audit.log(user.id, 'REQUEST', RECRUITMENT_AUDIT.referenceCheck, id, {});
    return { requested: true };
  }

  /** Registo manual (telefone/validação documental) e fecho: concluída, sem resposta… */
  async record(user: CurrentUserData, id: string, dto: RecordCheckDto) {
    this.assertAdmin(user);
    const check = await this.findOrThrow(id);
    if (dto.status === 'COMPLETED' && !dto.verdict) {
      throw new BadRequestException('Indique o parecer (positivo, com reservas ou negativo).');
    }
    const updated = await this.prisma.referenceCheck.update({
      where: { id },
      data: {
        status: dto.status,
        verdict: dto.verdict,
        notes: dto.notes,
        completedAt: dto.status === 'COMPLETED' ? new Date() : null,
        // Fecha o link do questionário quando a verificação termina.
        ...(dto.status === 'COMPLETED' || dto.status === 'NO_RESPONSE' ? { tokenHash: null } : {}),
      },
    });
    await this.audit.log(user.id, 'RECORD', RECRUITMENT_AUDIT.referenceCheck, id, {
      from: check.status,
      to: dto.status,
      verdict: dto.verdict,
    });
    return this.safe(updated);
  }

  async remove(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const check = await this.findOrThrow(id);
    await this.prisma.referenceCheck.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', RECRUITMENT_AUDIT.referenceCheck, id, {
      applicationId: check.applicationId,
    });
    return { removed: true };
  }

  /** Há verificações obrigatórias por concluir? Usado para bloquear o envio da proposta. */
  async pendingMandatory(tenantId: string, applicationId: string): Promise<number> {
    return this.prisma.referenceCheck.count({
      where: { tenantId, applicationId, mandatory: true, status: { not: 'COMPLETED' } },
    });
  }

  // ─── Referente (público, por token) ──────────────────────────────────────

  async publicForm(token: string) {
    const check = await this.findByToken(token);
    return {
      refereeName: check.refereeName,
      candidateFirstName: check.application.candidate.fullName.split(' ')[0],
      questions: REFERENCE_QUESTIONS,
    };
  }

  async publicSubmit(token: string, dto: SubmitReferenceDto) {
    const check = await this.findByToken(token);
    const allowed = new Set<string>(REFERENCE_QUESTIONS.map(q => q.id));
    const answers: Record<string, string> = {};
    for (const [k, v] of Object.entries(dto.answers)) {
      if (allowed.has(k)) answers[k] = String(v).slice(0, 2000);
    }
    if (Object.keys(answers).length === 0)
      throw new BadRequestException('Responda a pelo menos uma pergunta.');
    // O parecer final continua a ser do recrutador; aqui só se guarda a resposta e uma sugestão.
    await this.prisma.referenceCheck.update({
      where: { id: check.id },
      data: {
        answers: {
          ...answers,
          ...(dto.rehire ? { rehire: dto.rehire } : {}),
        } as Prisma.InputJsonValue,
        status: 'COMPLETED',
        completedAt: new Date(),
        tokenHash: null,
      },
    });
    return { submitted: true };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private async assertReferenceConsent(tenantId: string, candidateId: string) {
    const ok = await this.prisma.candidateConsent.count({
      where: {
        tenantId,
        candidateId,
        purpose: REFERENCE_CONSENT_PURPOSE,
        revokedAt: null,
        OR: [{ retentionUntil: null }, { retentionUntil: { gt: new Date() } }],
      },
    });
    if (ok === 0) {
      throw new ConflictException(
        'O candidato ainda não autorizou o contacto com referências. Registe o consentimento (finalidade REFERENCE_CHECK) no perfil.',
      );
    }
  }

  private async findByToken(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new NotFoundException('Pedido não encontrado.');
    const check = await this.prisma.referenceCheck.findUnique({
      where: { tokenHash: this.hash(token) },
      include: {
        application: { select: { candidate: { select: { fullName: true, anonymizedAt: true } } } },
      },
    });
    if (
      !check ||
      check.status !== 'IN_PROGRESS' ||
      check.application.candidate.anonymizedAt ||
      (check.requestedAt && check.requestedAt.getTime() + LINK_DAYS * 86_400_000 < Date.now())
    ) {
      throw new NotFoundException('Pedido não encontrado ou expirado.');
    }
    return check;
  }

  /** Nunca devolve o hash do token. */
  private safe<T extends { tokenHash: string | null }>(c: T): Omit<T, 'tokenHash'> {
    const { tokenHash: _t, ...rest } = c;
    return rest;
  }

  private hash(t: string): string {
    return createHash('sha256').update(t).digest('hex');
  }

  private assertAdmin(user: CurrentUserData) {
    assertCanWrite(user);
    if (!isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Só o RH ou o administrador gerem verificações de referências.');
    }
  }

  private assertCanRead(user: CurrentUserData) {
    if (isRecruitmentAdmin(user) || roleNameOf(user) === 'AUDITOR') return;
    throw new ForbiddenException('Sem acesso às verificações de referências.');
  }

  private async findOrThrow(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const c = await this.prisma.referenceCheck.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('Verificação não encontrada.');
    return c;
  }
}
