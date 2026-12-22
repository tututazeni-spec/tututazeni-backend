// src/administration/monitoring/adm-monitoring.service.ts
// 20.12 Monitorização da plataforma — NÃO duplica o módulo Monitorização existente: reutiliza
// o seu MonitoringHealthService (API, BD, Redis, armazenamento, filas, crons) e acrescenta o
// que é próprio da administração: utilização por empresa e estado da versão/manutenção.
import { Injectable } from '@nestjs/common';
import { runAsSystem } from '../../common/rls/rls-context';
import { MonitoringHealthService } from '../../monitoring/monitoring-health.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AdmContextService } from '../adm-context.service';
import { AdmReleasesService } from '../releases/adm-releases.service';

@Injectable()
export class AdmMonitoringService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly health: MonitoringHealthService,
    private readonly releases: AdmReleasesService,
  ) {}

  async overview(fresh: boolean) {
    const [health, usage, rel] = await Promise.all([
      this.health.getHealth(fresh),
      this.usage(),
      this.releases.versionCheck(),
    ]);
    return {
      generatedAt: health.generatedAt,
      overall: health.overall,
      services: health.components
        .filter(c => c.status !== null)
        .map(c => ({
          key: c.key,
          label: c.label,
          group: c.group,
          status: c.status,
          statusLabel: c.statusLabel,
          latencyMs: c.latencyMs,
          detail: c.detail,
          uptimePercent24h: c.uptimePercent24h,
        })),
      usage,
      release: {
        latest: rel.latestVersion,
        minAppVersion: rel.minAppVersion,
        maintenance: rel.maintenance,
      },
      note: health.note,
    };
  }

  /** Utilização por empresa (hoje a base de utilizadores pertence à empresa de trabalho). */
  private async usage() {
    const own = await this.ctx.tenantId();
    const [companies, active, total] = await Promise.all([
      runAsSystem(() =>
        this.prisma.tenantConfig.findMany({
          select: { id: true, tenantName: true, accountStatus: true, maxUsers: true, plan: true },
        }),
      ),
      this.prisma.read.user.count({ where: { accountStatus: 'ACTIVE' } }),
      this.prisma.read.user.count(),
    ]);
    return companies.map(c => ({
      id: c.id,
      name: c.tenantName,
      status: c.accountStatus,
      plan: c.plan,
      maxUsers: c.maxUsers,
      users: c.id === own ? total : null,
      activeUsers: c.id === own ? active : null,
    }));
  }
}
