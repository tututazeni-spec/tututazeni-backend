// src/administration/dashboard/adm-dashboard.service.ts
// Painel inicial /administracao: contagens agregadas (sem dados pessoais).
import { Injectable } from '@nestjs/common';
import { runAsSystem } from '../../common/rls/rls-context';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AdmContextService } from '../adm-context.service';
import { AdmReleasesService } from '../releases/adm-releases.service';

@Injectable()
export class AdmDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly releases: AdmReleasesService,
  ) {}

  async overview(user: CurrentUserData) {
    const tenantId = await this.ctx.tenantId();
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [
      companies,
      departments,
      units,
      facilities,
      users,
      imports,
      fields,
      forms,
      templates,
      rel,
    ] = await Promise.all([
      runAsSystem(() => this.prisma.tenantConfig.count({ where: { accountStatus: 'ACTIVE' } })),
      this.prisma.read.department.count({ where: { active: true } }),
      this.prisma.read.unit.count({ where: { isActive: true } }),
      this.prisma.read.admFacility.count({ where: { tenantId, isActive: true } }),
      this.prisma.read.user.count({ where: { accountStatus: 'ACTIVE' } }),
      this.prisma.read.admDataTransferJob.count({ where: { tenantId, createdAt: { gte: since } } }),
      this.prisma.read.admCustomFieldDefinition.count({ where: { tenantId, isActive: true } }),
      this.prisma.read.admFormDefinition.count({ where: { tenantId, status: 'PUBLISHED' } }),
      this.prisma.read.admDocTemplate.count({
        where: { OR: [{ tenantId }, { tenantId: null }], status: 'ACTIVE' },
      }),
      this.releases.versionCheck(),
    ]);
    return {
      superAdmin: this.ctx.isSuperAdmin(user),
      stats: {
        companies: this.ctx.isSuperAdmin(user) ? companies : null,
        departments,
        units,
        facilities,
        users,
        importsLast30Days: imports,
        customFields: fields,
        publishedForms: forms,
        templates,
      },
      currentVersion: rel.latestVersion,
      maintenance: rel.maintenance,
    };
  }
}
