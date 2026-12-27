// src/recruitment/settings/recruitment-settings.service.ts
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma, RecruitmentApprovalRole, RecruitmentSettings } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveDefaultTenantId } from '../../common/helpers/tenant.helper';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import {
  DEFAULT_OFFER_CHAIN,
  DEFAULT_REQUISITION_CHAIN,
  DEFAULT_RETENTION_DAYS,
  RECRUITMENT_AUDIT,
} from '../recruitment.constants';
import { UpdateRecruitmentSettingsDto } from './recruitment-settings.dto';

/** Definições devolvidas à API: cadeias sempre preenchidas (por omissão se ainda não configuradas). */
export type RecruitmentSettingsView = Omit<
  RecruitmentSettings,
  'requisitionChain' | 'offerChain'
> & {
  requisitionChain: RecruitmentApprovalRole[];
  offerChain: RecruitmentApprovalRole[];
};

/** Segmentos fixos das rotas públicas (/public/careers/<segmento>/…): não podem ser slugs de portal. */
const RESERVED_SLUGS = ['applications', 'assessments', 'references', 'offers'];

@Injectable()
export class RecruitmentSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: RecruitmentAuditService,
  ) {}

  /** Id do tenant corrente — TODA query do módulo filtra por este valor. */
  resolveTenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }

  async get(): Promise<RecruitmentSettingsView> {
    const tenantId = await this.resolveTenantId();
    const row = await this.prisma.recruitmentSettings.upsert({
      where: { tenantId },
      update: {},
      create: { tenantId, defaultRetentionDays: DEFAULT_RETENTION_DAYS },
    });
    return this.toView(row);
  }

  async update(
    userId: number,
    dto: UpdateRecruitmentSettingsDto,
  ): Promise<RecruitmentSettingsView> {
    const tenantId = await this.resolveTenantId();
    const { requisitionChain, offerChain, ...rest } = dto;
    // 'applications' é um segmento fixo das rotas públicas (/public/careers/applications/:token).
    if (dto.portalSlug && RESERVED_SLUGS.includes(dto.portalSlug)) {
      throw new BadRequestException('Esse endereço (slug) é reservado. Escolha outro.');
    }
    if (requisitionChain && requisitionChain.length === 0) {
      throw new BadRequestException('A cadeia de aprovação de requisições não pode ficar vazia.');
    }
    if (offerChain && offerChain.length === 0) {
      throw new BadRequestException('A cadeia de aprovação de propostas não pode ficar vazia.');
    }

    const before = await this.get();
    const data: Prisma.RecruitmentSettingsUncheckedUpdateInput = { ...rest };
    if (requisitionChain) data.requisitionChain = requisitionChain;
    if (offerChain) data.offerChain = offerChain;

    let row: RecruitmentSettings;
    try {
      row = await this.prisma.recruitmentSettings.update({ where: { tenantId }, data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Esse endereço (slug) do portal já está em uso.');
      }
      throw e;
    }

    await this.audit.log(userId, 'UPDATE', RECRUITMENT_AUDIT.settings, row.id, {
      changed: Object.keys(dto),
      before: this.pick(before, dto),
      after: this.pick(this.toView(row), dto),
    });
    return this.toView(row);
  }

  private toView(row: RecruitmentSettings): RecruitmentSettingsView {
    return {
      ...row,
      requisitionChain: this.chain(row.requisitionChain, DEFAULT_REQUISITION_CHAIN),
      offerChain: this.chain(row.offerChain, DEFAULT_OFFER_CHAIN),
    };
  }

  private chain(value: Prisma.JsonValue, fallback: readonly string[]): RecruitmentApprovalRole[] {
    const valid = Object.values(RecruitmentApprovalRole) as string[];
    const list = Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string' && valid.includes(v))
      : [];
    return (list.length > 0 ? list : [...fallback]) as RecruitmentApprovalRole[];
  }

  /** Só os campos alterados, para o registo de auditoria. */
  private pick(
    view: RecruitmentSettingsView,
    dto: UpdateRecruitmentSettingsDto,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(dto) as (keyof RecruitmentSettingsView)[]) {
      const value = view[key];
      // O AuditLog é append-only: regista que há imagem, nunca o base64 inteiro.
      out[key] = typeof value === 'string' && value.startsWith('data:') ? '[imagem]' : value;
    }
    return out;
  }
}
