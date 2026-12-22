// src/administration/settings/adm-settings.service.ts
// 20.5 Configurações globais (Super Admin) e 20.6 Configurações por módulo (por empresa).
// Só chaves do catálogo (nunca segredos). Antes/depois no Audit Trail. A ativação de módulos
// reutiliza «Licença e Módulos» (TenantConfig.moduleFlagsJson via LicenseSettingsService).
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PermissionSubject } from '@prisma/client';
import { CurrentUserData } from '../../common/types/current-user';
import { LicenseSettingsService } from '../../settings/license-settings.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ADM_AUDIT,
  GLOBAL_SETTINGS_CATALOG,
  MODULE_SETTINGS_CATALOG,
  SETTING_GROUP_LABEL,
} from '../adm.constants';
import { PLAN_BLOCKED_SUBJECTS } from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { AdmContextService } from '../adm-context.service';
import { AdmConfigService, coerceSetting } from './adm-config.service';

@Injectable()
export class AdmSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly audit: AdmAuditService,
    private readonly config: AdmConfigService,
    private readonly license: LicenseSettingsService,
  ) {}

  // ── 20.5 ────────────────────────────────────────────────────────────────
  async listGlobal() {
    const rows = await this.prisma.read.admPlatformSetting.findMany();
    const byKey = new Map(rows.map(r => [r.key, r]));
    const groups = new Map<string, unknown[]>();
    for (const def of GLOBAL_SETTINGS_CATALOG) {
      const row = byKey.get(def.key);
      const item = {
        key: def.key,
        label: def.label,
        description: def.description,
        type: def.type,
        options: def.options ?? null,
        min: def.min ?? null,
        max: def.max ?? null,
        default: def.default,
        value: row ? row.value : def.default,
        isDefault: !row,
        updatedAt: row?.updatedAt ?? null,
      };
      const arr = groups.get(def.group) ?? [];
      arr.push(item);
      groups.set(def.group, arr);
    }
    return {
      groups: [...groups.entries()].map(([group, items]) => ({
        group,
        label: SETTING_GROUP_LABEL[group as keyof typeof SETTING_GROUP_LABEL],
        items,
      })),
    };
  }

  async setGlobal(user: CurrentUserData, key: string, raw: unknown) {
    this.ctx.assertSuperAdmin(user);
    const def = GLOBAL_SETTINGS_CATALOG.find(d => d.key === key);
    if (!def) throw new NotFoundException('Parâmetro desconhecido.');
    const res = coerceSetting(def, raw);
    if (res.error !== undefined) throw new BadRequestException(res.error);
    const before = await this.prisma.admPlatformSetting.findUnique({ where: { key } });
    await this.prisma.admPlatformSetting.upsert({
      where: { key },
      update: { value: res.value, updatedById: user.id },
      create: { key, value: res.value, group: def.group, updatedById: user.id },
    });
    this.config.invalidate(`g:${key}`);
    await this.audit.log(user.id, 'ADM_GLOBAL_SETTING_SET', ADM_AUDIT.GLOBAL_SETTING, key, {
      before: before ? before.value : def.default,
      after: res.value,
    });
    return this.listGlobal();
  }

  async resetGlobal(user: CurrentUserData, key: string) {
    this.ctx.assertSuperAdmin(user);
    const def = GLOBAL_SETTINGS_CATALOG.find(d => d.key === key);
    if (!def) throw new NotFoundException('Parâmetro desconhecido.');
    const before = await this.prisma.admPlatformSetting.findUnique({ where: { key } });
    if (before) await this.prisma.admPlatformSetting.delete({ where: { key } });
    this.config.invalidate(`g:${key}`);
    await this.audit.log(user.id, 'ADM_GLOBAL_SETTING_RESET', ADM_AUDIT.GLOBAL_SETTING, key, {
      before: before ? before.value : def.default,
      after: def.default,
    });
    return this.listGlobal();
  }

  // ── 20.6 ────────────────────────────────────────────────────────────────
  /** Lista de módulos com estado (interruptor da Licença) e nº de parâmetros alterados. */
  async listModules() {
    const tenantId = await this.ctx.tenantId();
    const [lic, rows, plan] = await Promise.all([
      this.license.get(),
      this.prisma.read.admModuleSetting.groupBy({
        by: ['module'],
        where: { tenantId },
        _count: { _all: true },
      }),
      this.planOf(tenantId),
    ]);
    const blocked = PLAN_BLOCKED_SUBJECTS[plan] ?? [];
    const custom = new Map(rows.map(r => [r.module, r._count._all]));
    return {
      data: MODULE_SETTINGS_CATALOG.map(m => ({
        module: m.module,
        label: m.label,
        subject: m.subject,
        enabled: (lic.modules as Record<string, boolean>)[m.subject] ?? true,
        // «Não contratado»: a licença está inativa para toda a plataforma.
        licensed: lic.isActive,
        planAllowed: !blocked.includes(m.subject),
        settingsCount: m.settings.length,
        customized: custom.get(m.module) ?? 0,
      })),
      subjects: lic.moduleOptions,
      modules: lic.modules,
      plan,
    };
  }

  private async planOf(tenantId: string): Promise<string> {
    const t = await this.prisma.tenantConfig.findUnique({
      where: { id: tenantId },
      select: { plan: true },
    });
    return t?.plan ?? 'STARTER';
  }

  async getModule(module: string) {
    const entry = MODULE_SETTINGS_CATALOG.find(m => m.module === module);
    if (!entry) throw new NotFoundException('Módulo desconhecido.');
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.read.admModuleSetting.findMany({ where: { tenantId, module } });
    const byKey = new Map(rows.map(r => [r.key, r]));
    return {
      module,
      label: entry.label,
      items: entry.settings.map(def => {
        const row = byKey.get(def.key);
        return {
          key: def.key,
          label: def.label,
          description: def.description,
          type: def.type,
          options: def.options ?? null,
          min: def.min ?? null,
          max: def.max ?? null,
          default: def.default,
          value: row ? row.value : def.default,
          isDefault: !row,
        };
      }),
    };
  }

  async setModule(user: CurrentUserData, module: string, key: string, raw: unknown) {
    const def = MODULE_SETTINGS_CATALOG.find(m => m.module === module)?.settings.find(
      s => s.key === key,
    );
    if (!def) throw new NotFoundException('Parâmetro desconhecido.');
    const res = coerceSetting(def, raw);
    if (res.error !== undefined) throw new BadRequestException(res.error);
    const tenantId = await this.ctx.tenantId();
    const before = await this.prisma.admModuleSetting.findUnique({
      where: { tenantId_module_key: { tenantId, module, key } },
    });
    await this.prisma.admModuleSetting.upsert({
      where: { tenantId_module_key: { tenantId, module, key } },
      update: { value: res.value, updatedById: user.id },
      create: { tenantId, module, key, value: res.value, updatedById: user.id },
    });
    this.config.invalidate(`m:${tenantId}:${module}:${key}`);
    await this.audit.log(
      user.id,
      'ADM_MODULE_SETTING_SET',
      ADM_AUDIT.MODULE_SETTING,
      `${module}.${key}`,
      {
        before: before ? before.value : def.default,
        after: res.value,
      },
    );
    return this.getModule(module);
  }

  async resetModule(user: CurrentUserData, module: string, key: string) {
    const def = MODULE_SETTINGS_CATALOG.find(m => m.module === module)?.settings.find(
      s => s.key === key,
    );
    if (!def) throw new NotFoundException('Parâmetro desconhecido.');
    const tenantId = await this.ctx.tenantId();
    await this.prisma.admModuleSetting.deleteMany({ where: { tenantId, module, key } });
    this.config.invalidate(`m:${tenantId}:${module}:${key}`);
    await this.audit.log(
      user.id,
      'ADM_MODULE_SETTING_RESET',
      ADM_AUDIT.MODULE_SETTING,
      `${module}.${key}`,
      { after: def.default },
    );
    return this.getModule(module);
  }

  /** Liga/desliga um módulo (esconde o menu mas mantém os dados). Só admin; a licença valida o resto. */
  async setActivation(user: CurrentUserData, subject: string, enabled: boolean) {
    if (!(Object.values(PermissionSubject) as string[]).includes(subject)) {
      throw new BadRequestException('Módulo desconhecido.');
    }
    if (enabled) {
      const plan = await this.planOf(await this.ctx.tenantId());
      if ((PLAN_BLOCKED_SUBJECTS[plan] ?? []).includes(subject)) {
        throw new BadRequestException(
          `O plano ${plan} não inclui este módulo. Mude de plano para o ativar.`,
        );
      }
    }
    const lic = await this.license.get();
    if (!lic.isActive) {
      throw new BadRequestException(
        'A licença da empresa não está ativa: não é possível alterar módulos.',
      );
    }
    await this.license.updateModules({ modules: { [subject]: enabled } }, user.id);
    await this.audit.log(user.id, 'ADM_MODULE_ACTIVATION', ADM_AUDIT.MODULE_ACTIVATION, subject, {
      enabled,
    });
    return this.listModules();
  }
}
