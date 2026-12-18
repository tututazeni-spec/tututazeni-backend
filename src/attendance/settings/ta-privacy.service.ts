// src/attendance/settings/ta-privacy.service.ts
// Lei n.º 22/11 (LPDP) — dois deveres do módulo de ponto:
//  1. Retenção: passado `AttSettings.retentionDays`, a geolocalização das marcações é anonimizada
//     (latitude/longitude a nulo). A marcação em si — hora, tipo, dia — NÃO se apaga: é prova
//     laboral e alimenta a folha. Só deixa de ser possível saber onde o colaborador estava.
//  2. Portabilidade/acesso: o colaborador exporta todos os dados de ponto que o dizem respeito.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { TA_AUDIT } from '../core/ta.constants';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService } from '../core/ta-context.service';
import { addDays, dateToYmd, ymdToDate } from '../core/ta-time.util';

/** Máximo de linhas por tabela na exportação (5 anos de marcações cabem com folga). */
const EXPORT_CAP = 50_000;

export interface RetentionRunResult {
  dryRun: boolean;
  retentionDays: number;
  /** Marcações com data anterior a este dia (exclusive) perdem a localização. */
  cutoff: string;
  /** Marcações abrangidas (com localização ainda por anonimizar). */
  entries: number;
}

@Injectable()
export class TaPrivacyService {
  private readonly logger = new Logger(TaPrivacyService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
  ) {}

  /** Diária (3h45, depois do apuramento e antes dos alertas). O lock de cluster evita duplicados. */
  @Cron('45 3 * * *')
  async scheduledRetention(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.runRetention(null, false);
      if (r.entries > 0) {
        this.logger.log(`Retenção de assiduidade: ${r.entries} marcações sem localização`);
      }
    } catch (e) {
      this.logger.error(`Retenção de assiduidade falhou: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * Anonimiza a localização das marcações anteriores ao prazo de retenção. `user` nulo = job do
   * sistema (auditado como evento de sistema). Com `dryRun` só conta, sem alterar nada.
   */
  async runRetention(user: CurrentUserData | null, dryRun: boolean): Promise<RetentionRunResult> {
    const settings = await this.ctx.settings();
    const cutoff = addDays(this.ctx.today(settings), -settings.retentionDays);
    const where: Prisma.AttTimeEntryWhereInput = {
      tenantId: settings.tenantId,
      localDate: { lt: ymdToDate(cutoff) },
      OR: [{ latitude: { not: null } }, { longitude: { not: null } }],
    };
    const entries = dryRun
      ? await this.prisma.attTimeEntry.count({ where })
      : (
          await this.prisma.attTimeEntry.updateMany({
            where,
            data: { latitude: null, longitude: null },
          })
        ).count;
    if (!dryRun && entries > 0) {
      await this.audit.log(user?.id ?? 0, 'ANONYMIZE_GEOLOCATION', TA_AUDIT.settings, cutoff, {
        entries,
        cutoff,
        retentionDays: settings.retentionDays,
      });
    }
    return { dryRun, retentionDays: settings.retentionDays, cutoff, entries };
  }

  /** Todos os dados de ponto do próprio colaborador (direito de acesso e portabilidade). */
  async exportOwnData(user: CurrentUserData) {
    const settings = await this.ctx.settings();
    const where = { tenantId: settings.tenantId, userId: user.id };
    const take = EXPORT_CAP;
    const [entries, days, justifications, corrections, overtime, timeBank] = await Promise.all([
      this.prisma.attTimeEntry.findMany({ where, orderBy: { occurredAt: 'asc' }, take }),
      this.prisma.attDay.findMany({ where, orderBy: { date: 'asc' }, take }),
      this.prisma.attJustification.findMany({ where, orderBy: { date: 'asc' }, take }),
      this.prisma.attCorrectionRequest.findMany({ where, orderBy: { date: 'asc' }, take }),
      this.prisma.attOvertimeRequest.findMany({ where, orderBy: { date: 'asc' }, take }),
      this.prisma.attTimeBankLedger.findMany({ where, orderBy: { date: 'asc' }, take }),
    ]);

    // `tenantId` é interno; os anexos (data URLs) pesariam MB — indica-se só quantos existem.
    const strip = <T extends { tenantId: string }>({ tenantId: _t, ...rest }: T) => rest;
    const today = this.ctx.today(settings);

    await this.audit.log(user.id, 'EXPORT_OWN_DATA', TA_AUDIT.settings, String(user.id), {
      entries: entries.length,
      days: days.length,
    });

    return {
      filename: `os-meus-dados-de-ponto-${today}.json`,
      data: {
        generatedAt: new Date().toISOString(),
        timezone: settings.timezone,
        retentionDays: settings.retentionDays,
        notice:
          'Localização das marcações é anonimizada passado o prazo de retenção; as marcações em si mantêm-se por obrigação laboral.',
        timeEntries: entries.map(e => ({ ...strip(e), localDate: dateToYmd(e.localDate) })),
        days: days.map(d => ({ ...strip(d), date: dateToYmd(d.date) })),
        justifications: justifications.map(j => ({
          ...strip(j),
          date: dateToYmd(j.date),
          attachments: j.attachments.length,
        })),
        correctionRequests: corrections.map(c => ({ ...strip(c), date: dateToYmd(c.date) })),
        overtimeRequests: overtime.map(o => ({ ...strip(o), date: dateToYmd(o.date) })),
        timeBankLedger: timeBank.map(l => ({ ...strip(l), date: dateToYmd(l.date) })),
      },
    };
  }
}
