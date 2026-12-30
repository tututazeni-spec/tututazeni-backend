// src/recruitment/candidates/candidates.service.ts
// Aba 2.4 — Gestão de candidatos (ATS): perfil, consentimento (Lei n.º 22/11), documentos,
// deteção de duplicados, fusão de perfis, anonimização e exportação (portabilidade).
import { platformCurrency } from '../../common/utils/money-format.util';
import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RecruitmentDocumentType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { decryptPii, encryptPii } from '../../common/security/pii-crypto';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { RECRUITMENT_AUDIT } from '../recruitment.constants';
import { ApplicationsService } from '../applications/applications.service';
import { extractCvText } from '../cv-screening/cv-text.extractor';
import { CvPrefill, prefillFromCvText } from './cv-prefill';
import { assertCanWrite, isRecruitmentAdmin, pageParams, roleNameOf } from '../recruitment-access';
import {
  AddConsentDto,
  AddDocumentDto,
  AnonymizeCandidateDto,
  CandidateQueryDto,
  RegisterCandidateDto,
  UpdateCandidateDto,
} from './candidates.dto';

const DAY_MS = 86_400_000;
const RESTRICTED_TYPES: RecruitmentDocumentType[] = ['CRIMINAL_RECORD', 'ID_DOCUMENT'];
const ANON_NAME = 'Candidato anonimizado';

type CandidateRow = Prisma.CandidateGetPayload<{
  include: { documents: true; consents: true };
}>;

@Injectable()
export class CandidatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly applications: ApplicationsService,
  ) {}

  // ─── Criação e consulta ──────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: RegisterCandidateDto) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const {
      consentObtained: _c,
      retentionDays,
      documentNumber,
      birthDate,
      vacancyId,
      stageId,
      recruiterId,
      priority,
      internalNote,
      cv,
      cvFileName,
      ...fields
    } = dto;
    const email = dto.email.trim().toLowerCase();

    if (!vacancyId && (stageId || recruiterId || priority || internalNote)) {
      throw new BadRequestException(
        'Escolha a vaga para atribuir recrutador, prioridade, etapa ou nota interna.',
      );
    }
    // Valida a vaga antes de criar o candidato, para não deixar um perfil órfão.
    if (vacancyId) await this.assertVacancyAcceptsApplications(tenantId, vacancyId, stageId);

    await this.assertNoDuplicate(tenantId, email, documentNumber);
    const cfg = await this.settings.get();
    const days = retentionDays ?? cfg.defaultRetentionDays;

    const created = await this.prisma.candidate.create({
      data: {
        ...fields,
        currency: platformCurrency(),
        tenantId,
        email,
        birthDate: birthDate ? new Date(birthDate) : undefined,
        documentNumberEnc: encryptPii(documentNumber),
        documentNumberHash: documentNumber ? this.hashDoc(tenantId, documentNumber) : undefined,
        source: dto.source ?? 'MANUAL',
        skills: dto.skills ?? [],
        tags: dto.tags ?? [],
        consents: {
          create: {
            tenantId,
            purpose: 'RECRUITMENT_PROCESS',
            retentionUntil: new Date(Date.now() + days * DAY_MS),
          },
        },
        documents: cv
          ? {
              create: {
                tenantId,
                type: 'CV',
                fileName: cvFileName ?? 'CV',
                fileUrl: cv,
                mimeType: cv.slice(5, cv.indexOf(';')) || null,
              },
            }
          : undefined,
      },
      include: { documents: true, consents: true },
    });
    await this.audit.log(user.id, 'CREATE', RECRUITMENT_AUDIT.candidate, created.id, {
      source: created.source,
    });

    let applicationId: string | undefined;
    if (vacancyId) {
      const app = await this.applications.create(user, {
        candidateId: created.id,
        vacancyId,
        stageId,
        recruiterId,
        priority,
      });
      applicationId = app.id;
      if (internalNote?.trim()) {
        await this.applications.addNote(user, app.id, {
          body: internalNote.trim(),
          isPrivate: true,
        });
      }
    }
    return { ...this.present(created, user), applicationId };
  }

  /** CV → sugestões para pré-preencher o formulário (regras locais; nada sai para IA externa). */
  async parseCv(user: CurrentUserData, cv: string): Promise<CvPrefill> {
    this.assertAdmin(user);
    let text: string;
    try {
      text = await extractCvText(cv);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Não foi possível ler o CV.');
    }
    if (text.length < 30) {
      throw new BadRequestException(
        'Não foi possível extrair texto deste CV (ficheiro digitalizado?). Preencha os campos manualmente.',
      );
    }
    return prefillFromCvText(text);
  }

  /** Aviso prévio de duplicado (e-mail ou telefone) enquanto o recrutador preenche o formulário. */
  async checkDuplicate(user: CurrentUserData, email?: string, phone?: string) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const or: Prisma.CandidateWhereInput[] = [];
    if (email?.trim()) or.push({ email: email.trim().toLowerCase() });
    if (phone?.trim()) or.push({ phone: phone.trim() });
    if (or.length === 0) return { duplicate: null };
    const found = await this.prisma.candidate.findFirst({
      where: { tenantId, anonymizedAt: null, mergedIntoId: null, OR: or },
      select: { id: true, fullName: true, email: true, phone: true },
    });
    if (!found) return { duplicate: null };
    return {
      duplicate: {
        id: found.id,
        fullName: found.fullName,
        field: found.email === email?.trim().toLowerCase() ? 'email' : 'phone',
      },
    };
  }

  private async assertVacancyAcceptsApplications(
    tenantId: string,
    vacancyId: string,
    stageId?: string,
  ): Promise<void> {
    const vacancy = await this.prisma.vacancy.findFirst({
      where: { id: vacancyId, tenantId },
      select: { status: true, stages: { select: { id: true } } },
    });
    if (!vacancy) throw new NotFoundException('Vaga não encontrada.');
    if (vacancy.status !== 'PUBLISHED' && vacancy.status !== 'PAUSED') {
      throw new ConflictException('Só é possível candidatar a vagas publicadas ou pausadas.');
    }
    if (stageId && !vacancy.stages.some(st => st.id === stageId)) {
      throw new NotFoundException('Etapa não encontrada nesta vaga.');
    }
  }

  async list(user: CurrentUserData, query: CandidateQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.CandidateWhereInput = {
      tenantId,
      anonymizedAt: null,
      mergedIntoId: null,
    };
    if (query.q) {
      where.OR = [
        { fullName: { contains: query.q, mode: 'insensitive' } },
        { email: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    const skills = query.skills
      ?.split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (skills?.length) where.skills = { hasSome: skills };
    if (query.tag) where.tags = { has: query.tag };
    if (query.location) where.residence = { contains: query.location, mode: 'insensitive' };
    if (query.source) where.source = query.source;
    this.applyScope(where, user);

    const [rows, total] = await Promise.all([
      this.prisma.candidate.findMany({
        where,
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          photoUrl: true,
          headline: true,
          residence: true,
          skills: true,
          tags: true,
          source: true,
          createdAt: true,
          _count: { select: { applications: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.candidate.count({ where }),
    ]);
    return buildPaginatedResponse(rows, total, page, limit);
  }

  async findOne(user: CurrentUserData, id: string) {
    const c = await this.findOrThrow(id);
    await this.assertCanAccess(user, c.id, c.tenantId);
    const applications = await this.prisma.jobApplication.findMany({
      where: { tenantId: c.tenantId, candidateId: id },
      select: {
        id: true,
        status: true,
        score: true,
        appliedAt: true,
        vacancy: { select: { id: true, code: true, title: true } },
        stage: { select: { id: true, name: true } },
      },
      orderBy: { appliedAt: 'desc' },
    });
    // Registo de acesso a dados pessoais (proteção de dados).
    await this.audit.log(user.id, 'VIEW', RECRUITMENT_AUDIT.candidate, id, {});
    return { ...this.present(c, user), applications };
  }

  async update(user: CurrentUserData, id: string, dto: UpdateCandidateDto) {
    this.assertAdmin(user);
    const c = await this.findOrThrow(id);
    if (c.anonymizedAt) throw new ConflictException('Este perfil foi anonimizado.');
    const {
      consentObtained: _c,
      retentionDays: _r,
      documentNumber,
      birthDate,
      email,
      ...fields
    } = dto;

    const data: Prisma.CandidateUncheckedUpdateInput = { ...fields };
    if (email !== undefined) {
      const normalized = email.trim().toLowerCase();
      if (normalized !== c.email)
        await this.assertNoDuplicate(c.tenantId, normalized, undefined, id);
      data.email = normalized;
    }
    if (documentNumber !== undefined) {
      if (documentNumber) await this.assertNoDuplicate(c.tenantId, undefined, documentNumber, id);
      data.documentNumberEnc = encryptPii(documentNumber);
      data.documentNumberHash = documentNumber ? this.hashDoc(c.tenantId, documentNumber) : null;
    }
    if (birthDate !== undefined) data.birthDate = birthDate ? new Date(birthDate) : null;

    await this.prisma.candidate.update({ where: { id }, data });
    // Só os nomes dos campos — nunca os valores pessoais.
    await this.audit.log(user.id, 'UPDATE', RECRUITMENT_AUDIT.candidate, id, {
      changed: Object.keys(dto),
    });
    return this.findOne(user, id);
  }

  // ─── Consentimento e documentos ──────────────────────────────────────────

  async addConsent(user: CurrentUserData, id: string, dto: AddConsentDto) {
    this.assertAdmin(user);
    const c = await this.findOrThrow(id);
    const cfg = await this.settings.get();
    const days = dto.retentionDays ?? cfg.defaultRetentionDays;
    const consent = await this.prisma.candidateConsent.create({
      data: {
        tenantId: c.tenantId,
        candidateId: id,
        purpose: dto.purpose,
        policyVersion: dto.policyVersion,
        retentionUntil: new Date(Date.now() + days * DAY_MS),
      },
    });
    await this.audit.log(user.id, 'CONSENT_GRANT', RECRUITMENT_AUDIT.consent, id, {
      consentId: consent.id,
      purpose: dto.purpose,
    });
    return consent;
  }

  async revokeConsent(user: CurrentUserData, id: string, consentId: string) {
    this.assertAdmin(user);
    const c = await this.findOrThrow(id);
    const { count } = await this.prisma.candidateConsent.updateMany({
      where: { id: consentId, candidateId: id, tenantId: c.tenantId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException('Consentimento não encontrado ou já revogado.');
    await this.audit.log(user.id, 'CONSENT_REVOKE', RECRUITMENT_AUDIT.consent, id, { consentId });
    return { revoked: true };
  }

  async addDocument(user: CurrentUserData, id: string, dto: AddDocumentDto) {
    this.assertAdmin(user);
    const c = await this.findOrThrow(id);
    const doc = await this.prisma.candidateDocument.create({
      data: {
        tenantId: c.tenantId,
        candidateId: id,
        type: dto.type,
        fileName: dto.fileName,
        fileUrl: dto.fileUrl,
        mimeType: dto.mimeType,
        sizeBytes: dto.sizeBytes,
        restricted: RESTRICTED_TYPES.includes(dto.type),
      },
    });
    await this.audit.log(user.id, 'DOCUMENT_ADD', RECRUITMENT_AUDIT.candidate, id, {
      documentId: doc.id,
      type: dto.type,
    });
    return doc;
  }

  async removeDocument(user: CurrentUserData, id: string, documentId: string) {
    this.assertAdmin(user);
    const c = await this.findOrThrow(id);
    const { count } = await this.prisma.candidateDocument.deleteMany({
      where: { id: documentId, candidateId: id, tenantId: c.tenantId },
    });
    if (count === 0) throw new NotFoundException('Documento não encontrado.');
    await this.audit.log(user.id, 'DOCUMENT_REMOVE', RECRUITMENT_AUDIT.candidate, id, {
      documentId,
    });
    return { removed: true };
  }

  // ─── Duplicados, fusão, anonimização, exportação ─────────────────────────

  async duplicates(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const c = await this.findOrThrow(id);
    const or: Prisma.CandidateWhereInput[] = [];
    if (c.documentNumberHash) or.push({ documentNumberHash: c.documentNumberHash });
    if (c.phone) or.push({ phone: c.phone });
    if (c.fullName && c.birthDate) or.push({ fullName: c.fullName, birthDate: c.birthDate });
    if (or.length === 0) return [];
    const rows = await this.prisma.candidate.findMany({
      where: {
        tenantId: c.tenantId,
        id: { not: id },
        anonymizedAt: null,
        mergedIntoId: null,
        OR: or,
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        documentNumberHash: true,
        birthDate: true,
      },
      take: 20,
    });
    return rows.map(r => ({
      id: r.id,
      fullName: r.fullName,
      email: r.email,
      matchedBy:
        c.documentNumberHash && r.documentNumberHash === c.documentNumberHash
          ? 'DOCUMENT'
          : c.phone && r.phone === c.phone
            ? 'PHONE'
            : 'NAME_BIRTHDATE',
    }));
  }

  /** Funde `sourceId` em `targetId`: move candidaturas, documentos, consentimentos e pools. */
  async merge(user: CurrentUserData, targetId: string, sourceId: string) {
    this.assertAdmin(user);
    if (targetId === sourceId) throw new ConflictException('Os perfis têm de ser diferentes.');
    const target = await this.findOrThrow(targetId);
    const source = await this.findOrThrow(sourceId);
    if (source.anonymizedAt || target.anonymizedAt) {
      throw new ConflictException('Não é possível fundir perfis anonimizados.');
    }
    const tenantId = target.tenantId;

    const stats = await this.prisma.$transaction(async tx => {
      const targetApps = await tx.jobApplication.findMany({
        where: { tenantId, candidateId: targetId },
        select: { vacancyId: true },
      });
      const taken = new Set(targetApps.map(a => a.vacancyId));
      const sourceApps = await tx.jobApplication.findMany({
        where: { tenantId, candidateId: sourceId },
        select: { id: true, vacancyId: true },
      });
      let moved = 0;
      let dropped = 0;
      for (const a of sourceApps) {
        // Candidatura repetida à mesma vaga: fica a do perfil de destino.
        if (a.vacancyId && taken.has(a.vacancyId)) {
          await tx.jobApplication.delete({ where: { id: a.id } });
          dropped++;
        } else {
          await tx.jobApplication.update({ where: { id: a.id }, data: { candidateId: targetId } });
          moved++;
        }
      }
      const targetPools = await tx.talentPoolMember.findMany({
        where: { tenantId, candidateId: targetId },
        select: { poolId: true },
      });
      const poolsTaken = new Set(targetPools.map(p => p.poolId));
      const sourcePools = await tx.talentPoolMember.findMany({
        where: { tenantId, candidateId: sourceId },
        select: { id: true, poolId: true },
      });
      for (const p of sourcePools) {
        if (poolsTaken.has(p.poolId)) await tx.talentPoolMember.delete({ where: { id: p.id } });
        else
          await tx.talentPoolMember.update({
            where: { id: p.id },
            data: { candidateId: targetId },
          });
      }
      await tx.candidateDocument.updateMany({
        where: { tenantId, candidateId: sourceId },
        data: { candidateId: targetId },
      });
      await tx.candidateConsent.updateMany({
        where: { tenantId, candidateId: sourceId },
        data: { candidateId: targetId },
      });
      await tx.recruitmentCommunication.updateMany({
        where: { tenantId, candidateId: sourceId },
        data: { candidateId: targetId },
      });
      // Etiquetas e competências do duplicado passam para o perfil principal.
      await tx.candidate.update({
        where: { id: targetId },
        data: {
          skills: [...new Set([...target.skills, ...source.skills])],
          tags: [...new Set([...target.tags, ...source.tags])],
        },
      });
      await tx.candidate.update({
        where: { id: sourceId },
        data: { ...this.anonymizedFields(sourceId), mergedIntoId: targetId },
      });
      return { moved, dropped };
    });

    await this.audit.log(user.id, 'MERGE', RECRUITMENT_AUDIT.candidate, targetId, {
      sourceId,
      ...stats,
    });
    return { merged: true, ...stats };
  }

  /** Direito ao esquecimento: remove os dados pessoais mantendo as estatísticas agregadas. */
  async anonymize(user: CurrentUserData, id: string, dto: AnonymizeCandidateDto) {
    this.assertAdmin(user);
    const c = await this.findOrThrow(id);
    if (c.anonymizedAt) throw new ConflictException('Este perfil já foi anonimizado.');
    await this.prisma.$transaction([
      this.prisma.candidateDocument.deleteMany({
        where: { tenantId: c.tenantId, candidateId: id },
      }),
      this.prisma.candidateConsent.updateMany({
        where: { tenantId: c.tenantId, candidateId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.recruitmentCommunication.deleteMany({
        where: { tenantId: c.tenantId, candidateId: id },
      }),
      this.prisma.jobApplication.updateMany({
        where: { tenantId: c.tenantId, candidateId: id },
        data: { coverLetter: null, answers: Prisma.DbNull, accessTokenHash: null },
      }),
      this.prisma.candidate.update({ where: { id }, data: this.anonymizedFields(id) }),
    ]);
    await this.audit.log(user.id, 'ANONYMIZE', RECRUITMENT_AUDIT.candidate, id, {
      reason: dto.reason,
    });
    return { anonymized: true };
  }

  /** Portabilidade: todos os dados do titular num só objeto. */
  async exportData(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const c = await this.findOrThrow(id);
    const [applications, communications] = await Promise.all([
      this.prisma.jobApplication.findMany({
        where: { tenantId: c.tenantId, candidateId: id },
        include: { vacancy: { select: { code: true, title: true } }, stage: true },
      }),
      this.prisma.recruitmentCommunication.findMany({
        where: { tenantId: c.tenantId, candidateId: id },
      }),
    ]);
    await this.audit.log(user.id, 'EXPORT', RECRUITMENT_AUDIT.candidate, id, {});
    return {
      exportedAt: new Date().toISOString(),
      candidate: this.present(c, user),
      applications,
      communications,
    };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  /** Campos pessoais substituídos por valores neutros; o e-mail único fica irreconhecível. */
  private anonymizedFields(id: string): Prisma.CandidateUncheckedUpdateInput {
    return {
      fullName: ANON_NAME,
      email: `anon-${id}@anonymized.invalid`,
      phone: null,
      birthDate: null,
      nationality: null,
      residence: null,
      documentNumberEnc: null,
      documentNumberHash: null,
      headline: null,
      summary: null,
      experience: Prisma.DbNull,
      education: Prisma.DbNull,
      certifications: Prisma.DbNull,
      languages: Prisma.DbNull,
      skills: [],
      tags: [],
      expectedSalary: null,
      availability: null,
      mobility: null,
      sourceDetail: null,
      userId: null,
      referredById: null,
      anonymizedAt: new Date(),
    };
  }

  /** Remove campos cifrados/hash e só devolve BI e documentos restritos a ADMIN/RH. */
  private present(c: CandidateRow, user: CurrentUserData) {
    const { documentNumberEnc, documentNumberHash: _h, documents, ...rest } = c;
    const admin = isRecruitmentAdmin(user);
    return {
      ...rest,
      documentNumber: admin ? decryptPii(documentNumberEnc) : null,
      documents: admin ? documents : documents.filter(d => !d.restricted),
    };
  }

  /** Gestores só vêem candidatos com candidaturas a vagas que gerem; admin/RH/auditoria vêem tudo. */
  private applyScope(where: Prisma.CandidateWhereInput, user: CurrentUserData): void {
    if (isRecruitmentAdmin(user) || roleNameOf(user) === 'AUDITOR') return;
    where.applications = {
      some: {
        vacancy: {
          OR: [{ hiringManagerId: user.id }, { createdById: user.id }, { recruiterId: user.id }],
        },
      },
    };
  }

  private async assertCanAccess(user: CurrentUserData, id: string, tenantId: string) {
    if (isRecruitmentAdmin(user) || roleNameOf(user) === 'AUDITOR') return;
    const link = await this.prisma.jobApplication.count({
      where: {
        tenantId,
        candidateId: id,
        vacancy: {
          OR: [{ hiringManagerId: user.id }, { createdById: user.id }, { recruiterId: user.id }],
        },
      },
    });
    if (link === 0) throw new ForbiddenException('Sem acesso a este candidato.');
  }

  private assertAdmin(user: CurrentUserData): void {
    assertCanWrite(user);
    if (!isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Só o RH ou o administrador gerem candidatos.');
    }
  }

  private async assertNoDuplicate(
    tenantId: string,
    email?: string,
    documentNumber?: string,
    exceptId?: string,
  ) {
    const or: Prisma.CandidateWhereInput[] = [];
    if (email) or.push({ email });
    if (documentNumber) or.push({ documentNumberHash: this.hashDoc(tenantId, documentNumber) });
    if (or.length === 0) return;
    const dup = await this.prisma.candidate.findFirst({
      where: { tenantId, OR: or, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true, email: true },
    });
    if (dup) {
      throw new ConflictException(
        `Já existe um candidato com este ${dup.email === email ? 'e-mail' : 'documento'} (id ${dup.id}). Considere fundir os perfis.`,
      );
    }
  }

  private hashDoc(tenantId: string, documentNumber: string): string {
    const normalized = documentNumber.replace(/\s+/g, '').toUpperCase();
    return createHash('sha256').update(`${tenantId}:${normalized}`).digest('hex');
  }

  private async findOrThrow(id: string): Promise<CandidateRow> {
    const tenantId = await this.settings.resolveTenantId();
    const c = await this.prisma.candidate.findFirst({
      where: { id, tenantId },
      include: { documents: true, consents: true },
    });
    if (!c) throw new NotFoundException('Candidato não encontrado.');
    return c;
  }
}
