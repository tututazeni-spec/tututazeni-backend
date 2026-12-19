// src/ai-hr/core/ai-consent.service.ts
// Transparência e consentimento (1.3.12): aviso por funcionalidade, registo de aceitação
// quando exigido, alinhado com o módulo de consentimentos (Lei n.º 22/11).
import { Injectable, NotFoundException } from '@nestjs/common';
import { AiFeature } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { AI_AUDIT } from './ai-hr.constants';
import { AiSettingsService } from './ai-settings.service';
import { UpsertConsentNoticeDto } from './ai-hr.dto';

@Injectable()
export class AiConsentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly audit: AuditService,
  ) {}

  /** Aviso activo (versão mais recente) de cada funcionalidade, com o estado de aceitação do utilizador. */
  async listForUser(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const notices = await this.prisma.aiConsentNotice.findMany({
      where: { tenantId, active: true },
      orderBy: [{ feature: 'asc' }, { version: 'desc' }],
      include: { acceptances: { where: { userId: user.id }, select: { acceptedAt: true } } },
    });
    const latest = new Map<AiFeature, (typeof notices)[number]>();
    for (const n of notices) if (!latest.has(n.feature)) latest.set(n.feature, n);
    return [...latest.values()].map(n => ({
      id: n.id,
      feature: n.feature,
      version: n.version,
      title: n.title,
      body: n.body,
      requiresAcceptance: n.requiresAcceptance,
      accepted: n.acceptances.length > 0,
      acceptedAt: n.acceptances[0]?.acceptedAt ?? null,
    }));
  }

  /** Nova versão do aviso: a anterior fica inactiva e todos têm de voltar a aceitar. */
  async publish(user: CurrentUserData, dto: UpsertConsentNoticeDto) {
    const tenantId = await this.settings.resolveTenantId();
    const last = await this.prisma.aiConsentNotice.findFirst({
      where: { tenantId, feature: dto.feature },
      orderBy: { version: 'desc' },
    });
    const version = (last?.version ?? 0) + 1;
    const [, row] = await this.prisma.$transaction([
      this.prisma.aiConsentNotice.updateMany({
        where: { tenantId, feature: dto.feature, active: true },
        data: { active: false },
      }),
      this.prisma.aiConsentNotice.create({
        data: {
          tenantId,
          feature: dto.feature,
          version,
          title: dto.title,
          body: dto.body,
          requiresAcceptance: dto.requiresAcceptance ?? false,
        },
      }),
    ]);
    await this.audit.logEntity(user.id, 'PUBLISH', AI_AUDIT.CONSENT, row.id, {
      feature: dto.feature,
      version,
    });
    return row;
  }

  async accept(user: CurrentUserData, noticeId: string) {
    const tenantId = await this.settings.resolveTenantId();
    const notice = await this.prisma.aiConsentNotice.findFirst({
      where: { id: noticeId, tenantId, active: true },
    });
    if (!notice) throw new NotFoundException('Aviso não encontrado ou já substituído.');
    const row = await this.prisma.aiConsentAcceptance.upsert({
      where: { noticeId_userId: { noticeId, userId: user.id } },
      update: {},
      create: { noticeId, userId: user.id },
    });
    await this.audit.logEntity(user.id, 'ACCEPT', AI_AUDIT.CONSENT, noticeId, {
      feature: notice.feature,
    });
    return row;
  }

  /** Verdadeiro se a funcionalidade não exige aceitação ou o utilizador já aceitou a versão activa. */
  async hasAccepted(userId: number, feature: AiFeature): Promise<boolean> {
    const tenantId = await this.settings.resolveTenantId();
    const notice = await this.prisma.aiConsentNotice.findFirst({
      where: { tenantId, feature, active: true, requiresAcceptance: true },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    if (!notice) return true;
    const a = await this.prisma.aiConsentAcceptance.findUnique({
      where: { noticeId_userId: { noticeId: notice.id, userId } },
      select: { id: true },
    });
    return Boolean(a);
  }
}
