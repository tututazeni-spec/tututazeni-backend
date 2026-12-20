// src/ai-hr/core/ai-settings.service.ts
// Governação por tenant: definições, interruptor de emergência (1.3.11), funcionalidades
// (opt-in, desactivadas por defeito — 1.4) e fornecedores (limite de classificação — 1.3.3).
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AiDataClass,
  AiFeature,
  AiFeatureConfig,
  AiProviderConfig,
  AiSettings,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveDefaultTenantId } from '../../common/helpers/tenant.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { AI_AUDIT, DEFAULT_ENABLED_FEATURES } from './ai-hr.constants';
import { rankOf } from './ai-privacy';
import { UpdateAiSettingsDto, UpdateFeatureDto, UpdateProviderDto } from './ai-hr.dto';

const FEATURES = Object.values(AiFeature);

@Injectable()
export class AiSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  resolveTenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }

  /** Sem upsert: leituras paralelas criavam a linha em corrida (P2002 → 500). */
  async get(tenantId?: string): Promise<AiSettings> {
    const id = tenantId ?? (await this.resolveTenantId());
    const existing = await this.prisma.aiSettings.findUnique({ where: { tenantId: id } });
    if (existing) return existing;
    try {
      return await this.prisma.aiSettings.create({ data: { tenantId: id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.prisma.aiSettings.findUniqueOrThrow({ where: { tenantId: id } });
      }
      throw e;
    }
  }

  async update(user: CurrentUserData, dto: UpdateAiSettingsDto): Promise<AiSettings> {
    const tenantId = await this.resolveTenantId();
    await this.get(tenantId);
    const after = await this.prisma.aiSettings.update({ where: { tenantId }, data: dto });
    await this.audit.logEntity(user.id, 'UPDATE', AI_AUDIT.SETTINGS, after.id, {
      changed: Object.keys(dto),
    });
    return after;
  }

  /** Interruptor de emergência: efeito imediato, sem deploy. */
  async setKillSwitch(user: CurrentUserData, active: boolean): Promise<AiSettings> {
    const tenantId = await this.resolveTenantId();
    await this.get(tenantId);
    const after = await this.prisma.aiSettings.update({
      where: { tenantId },
      data: { killSwitch: active },
    });
    await this.audit.logEntity(
      user.id,
      active ? 'AI_KILL_ON' : 'AI_KILL_OFF',
      AI_AUDIT.KILL_SWITCH,
      after.id,
      {},
    );
    return after;
  }

  /** Todas as funcionalidades, mesmo as nunca configuradas (desactivadas por defeito, salvo DEFAULT_ENABLED_FEATURES). */
  async listFeatures(tenantId?: string): Promise<AiFeatureConfig[]> {
    const id = tenantId ?? (await this.resolveTenantId());
    const rows = await this.prisma.aiFeatureConfig.findMany({ where: { tenantId: id } });
    const byFeature = new Map(rows.map(r => [r.feature, r]));
    return FEATURES.map(
      feature =>
        byFeature.get(feature) ??
        ({
          id: '',
          tenantId: id,
          feature,
          enabled: DEFAULT_ENABLED_FEATURES.has(feature),
          maxDataClass: AiDataClass.PSEUDONYMIZED,
          modelOverride: null,
          options: null,
          enabledAt: null,
          enabledById: null,
          updatedAt: new Date(0),
          createdAt: new Date(0),
        } satisfies AiFeatureConfig),
    );
  }

  async getFeature(feature: AiFeature, tenantId?: string): Promise<AiFeatureConfig> {
    const all = await this.listFeatures(tenantId);
    return all.find(f => f.feature === feature);
  }

  async updateFeature(
    user: CurrentUserData,
    feature: AiFeature,
    dto: UpdateFeatureDto,
  ): Promise<AiFeatureConfig> {
    const tenantId = await this.resolveTenantId();
    const data: Prisma.AiFeatureConfigUncheckedUpdateInput = {
      maxDataClass: dto.maxDataClass,
      modelOverride: dto.modelOverride,
      options: dto.options as Prisma.InputJsonValue | undefined,
    };
    if (dto.enabled !== undefined) {
      data.enabled = dto.enabled;
      data.enabledAt = dto.enabled ? new Date() : null;
      data.enabledById = dto.enabled ? user.id : null;
    }
    const row = await this.prisma.aiFeatureConfig.upsert({
      where: { tenantId_feature: { tenantId, feature } },
      update: data,
      create: {
        tenantId,
        feature,
        enabled: dto.enabled ?? DEFAULT_ENABLED_FEATURES.has(feature),
        maxDataClass: dto.maxDataClass ?? AiDataClass.PSEUDONYMIZED,
        modelOverride: dto.modelOverride ?? null,
        options: (dto.options as Prisma.InputJsonValue | undefined) ?? undefined,
        enabledAt: dto.enabled ? new Date() : null,
        enabledById: dto.enabled ? user.id : null,
      },
    });
    await this.audit.logEntity(user.id, 'UPDATE', AI_AUDIT.FEATURE, row.id, {
      feature,
      changed: Object.keys(dto),
    });
    return row;
  }

  listProviders(tenantId?: string): Promise<AiProviderConfig[]> {
    return this.resolveTenantId().then(id =>
      this.prisma.aiProviderConfig.findMany({ where: { tenantId: tenantId ?? id } }),
    );
  }

  /** Sem configuração explícita, um fornecedor só aceita dados pseudonimizados (plano gratuito). */
  async providerMax(provider: string, tenantId: string): Promise<AiDataClass> {
    const row = await this.prisma.aiProviderConfig.findUnique({
      where: { tenantId_provider: { tenantId, provider } },
    });
    return row?.maxDataClass ?? AiDataClass.PSEUDONYMIZED;
  }

  async updateProvider(
    user: CurrentUserData,
    provider: string,
    dto: UpdateProviderDto,
  ): Promise<AiProviderConfig> {
    const tenantId = await this.resolveTenantId();
    const existing = await this.prisma.aiProviderConfig.findUnique({
      where: { tenantId_provider: { tenantId, provider } },
    });
    const paid = dto.paidPlan ?? existing?.paidPlan ?? false;
    const noTraining = dto.excludesTraining ?? existing?.excludesTraining ?? false;
    const max = dto.maxDataClass ?? existing?.maxDataClass ?? AiDataClass.PSEUDONYMIZED;
    // 1.3.3: dados pessoais só com plano pago cujos termos excluam treino com dados do cliente.
    if (rankOf(max) > rankOf(AiDataClass.PSEUDONYMIZED) && !(paid && noTraining)) {
      throw new BadRequestException(
        'Para enviar dados pessoais é preciso confirmar plano pago com termos que excluam treino com os dados da empresa.',
      );
    }
    const confirmTerms = paid && noTraining;
    const row = await this.prisma.aiProviderConfig.upsert({
      where: { tenantId_provider: { tenantId, provider } },
      update: {
        ...dto,
        ...(dto.paidPlan !== undefined || dto.excludesTraining !== undefined
          ? {
              termsConfirmedAt: confirmTerms ? new Date() : null,
              termsConfirmedById: confirmTerms ? user.id : null,
            }
          : {}),
      },
      create: {
        tenantId,
        provider,
        ...dto,
        termsConfirmedAt: confirmTerms ? new Date() : null,
        termsConfirmedById: confirmTerms ? user.id : null,
      },
    });
    await this.audit.logEntity(user.id, 'UPDATE', AI_AUDIT.PROVIDER, row.id, {
      provider,
      changed: Object.keys(dto),
    });
    return row;
  }
}
