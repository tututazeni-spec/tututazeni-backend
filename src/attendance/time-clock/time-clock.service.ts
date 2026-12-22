// src/attendance/time-clock/time-clock.service.ts
// Aba 8.1 — Registo de ponto: marcação do colaborador (web/telemóvel/QR), terminais com chave,
// importação de ficheiro, marcação manual com motivo, correcção com aprovação e vista de gestão.
// As marcações são imutáveis: nada aqui faz UPDATE/DELETE sobre AttTimeEntry.
import * as crypto from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AttEntrySource, AttEntryType, AttTimeEntry, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaSettings } from '../core/ta-context.service';
import { TaNotifyService } from '../core/ta-notify.service';
import { TA_AUDIT } from '../core/ta.constants';
import { assertCanWrite, isTaAdmin, pageParams } from '../core/ta-access';
import {
  ClockState,
  buildSessions,
  effectiveEntries,
  inferNextType,
  nextValidTypes,
  stateAt,
  workedMinutesOf,
} from '../core/ta-entries';
import {
  Ymd,
  addDays,
  dateToYmd,
  isYmd,
  minToHhmm,
  zonedParts,
  zonedToUtc,
  ymdToDate,
} from '../core/ta-time.util';
import { SchedulesService } from '../schedules/schedules.service';
import { AttendanceRecordsService } from '../attendance-records/attendance-records.service';
import { nearestAllowedPlace } from './ta-geo.util';
import {
  BulkManualDto,
  CorrectionQueryDto,
  CorrectionRequestDto,
  CreateDeviceDto,
  DayBoardQueryDto,
  DecideDto,
  DevicePunchDto,
  EntriesQueryDto,
  ImportEntriesDto,
  ManualEntryDto,
  PunchDto,
} from './time-clock.dto';

const TYPE_LABEL: Record<AttEntryType, string> = {
  CLOCK_IN: 'Entrada',
  BREAK_START: 'Início de intervalo',
  BREAK_END: 'Fim de intervalo',
  CLOCK_OUT: 'Saída',
};

const LOOKAROUND_MS = 36 * 3_600_000;
const MAX_OFFLINE_AGE_MS = 72 * 3_600_000;
const FUTURE_TOLERANCE_MS = 5 * 60_000;

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

interface CreateEntryParams {
  settings: TaSettings;
  tenantId: string;
  userId: number;
  type?: AttEntryType;
  occurredAt: Date;
  source: AttEntrySource;
  deviceId?: string | null;
  note?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  meta?: RequestMeta;
  offline?: boolean;
  createdById?: number | null;
  reason?: string | null;
  correctsId?: string | null;
  isVoid?: boolean;
  /** Valida a sequência/duplicados (colaborador, terminal, importação). Manual e correcções não. */
  strict: boolean;
}

export interface BoardRow {
  userId: number;
  fullName: string;
  departmentId: number | null;
  state: ClockState;
  status: 'WORKING' | 'BREAK' | 'DONE' | 'ABSENT' | 'OFF';
  expected: boolean;
  firstIn: Date | null;
  lastOut: Date | null;
  entries: number;
  workedMinutes: number;
  pending: boolean;
  pendingReasons: string[];
  outsideLocation: boolean;
}

@Injectable()
export class TimeClockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
    private readonly notify: TaNotifyService,
    private readonly schedules: SchedulesService,
    private readonly records: AttendanceRecordsService,
  ) {}

  // ─── Ecrã do colaborador ────────────────────────────────────────────────────

  async state(user: CurrentUserData) {
    const settings = await this.ctx.settings();
    const tenantId = settings.tenantId;
    const now = new Date();
    const since = new Date(now.getTime() - LOOKAROUND_MS);
    const entries = await this.prisma.attTimeEntry.findMany({
      where: { tenantId, userId: user.id, occurredAt: { gte: since } },
      orderBy: { occurredAt: 'asc' },
    });
    const today = this.ctx.today(settings);
    const eff = effectiveEntries(entries);
    const state = stateAt(entries, now);
    // Sessão aberta (inclui turno que começou ontem): conta as marcações desde a última entrada.
    const lastIn = [...eff].reverse().find(e => e.type === 'CLOCK_IN');
    const sessionEntries =
      state !== 'OUT' && lastIn
        ? eff.filter(e => e.occurredAt.getTime() >= lastIn.occurredAt.getTime())
        : [];
    const todays = eff.filter(e => dateToYmd(e.localDate) === today);
    const { sessions } = buildSessions(sessionEntries.length ? sessionEntries : todays);
    const shown =
      state === 'OUT' ? todays : eff.filter(e => dateToYmd(e.localDate) >= addDays(today, -1));
    const places = settings.geoEnabled ? await this.places() : [];
    const pendingCorrections = await this.prisma.attCorrectionRequest.count({
      where: { tenantId, userId: user.id, status: 'PENDING' },
    });
    return {
      now,
      timezone: settings.timezone,
      today,
      state,
      nextTypes: nextValidTypes(state).map(t => ({ type: t, label: TYPE_LABEL[t] })),
      workedMinutes: workedMinutesOf(sessions, now),
      entries: shown.map(e => this.view(e)),
      methods: settings.enabledMethods,
      requireConsent: settings.requireConsent,
      geo: { enabled: settings.geoEnabled, required: settings.geoRequired, places },
      pendingCorrections,
    };
  }

  /** Marcação do próprio colaborador (web, telemóvel, QR do local; com suporte a fila offline). */
  async punch(user: CurrentUserData, dto: PunchDto, meta: RequestMeta) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const source: AttEntrySource = dto.source ?? 'WEB';
    if (!settings.enabledMethods.includes(source)) {
      throw new BadRequestException('Este método de marcação não está activo na empresa.');
    }
    const hasGeo = dto.latitude !== undefined && dto.longitude !== undefined;
    if (hasGeo && !dto.consentGeo) {
      throw new BadRequestException(
        'A localização só é recolhida com o seu consentimento (Lei n.º 22/11). Autorize-a ou marque sem localização.',
      );
    }
    if (settings.geoRequired && !hasGeo) {
      throw new BadRequestException('A empresa exige a localização para marcar o ponto.');
    }
    let occurredAt = new Date();
    if (dto.offline || dto.occurredAt) {
      occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : occurredAt;
      if (occurredAt.getTime() - Date.now() > FUTURE_TOLERANCE_MS) {
        throw new BadRequestException('A hora da marcação está no futuro.');
      }
      if (dto.offline && Date.now() - occurredAt.getTime() > MAX_OFFLINE_AGE_MS) {
        throw new BadRequestException(
          'A marcação offline tem mais de 72 horas e já não pode ser sincronizada.',
        );
      }
    }
    if (dto.deviceId) {
      const dev = await this.prisma.attClockDevice.findFirst({
        where: { id: dto.deviceId, tenantId: settings.tenantId, active: true },
      });
      if (!dev) throw new BadRequestException('Terminal/QR do local inválido ou desactivado.');
    }
    const entry = await this.createEntry({
      settings,
      tenantId: settings.tenantId,
      userId: user.id,
      type: dto.type,
      occurredAt,
      source,
      deviceId: dto.deviceId,
      note: dto.note,
      latitude: hasGeo ? dto.latitude : null,
      longitude: hasGeo ? dto.longitude : null,
      meta,
      offline: dto.offline,
      createdById: user.id,
      strict: true,
    });
    await this.records.recomputeUserDay(user.id, dateToYmd(entry.localDate));
    return { entry: this.view(entry), label: TYPE_LABEL[entry.type] };
  }

  // ─── Marcação manual (RH/gestor, motivo obrigatório) ────────────────────────

  async manual(user: CurrentUserData, dto: ManualEntryDto) {
    assertCanWrite(user);
    await this.ctx.assertCanManageUser(user, dto.userId);
    if (!dto.reason.trim()) throw new BadRequestException('O motivo é obrigatório.');
    const settings = await this.ctx.settings();
    await this.assertPeriodOpen(settings.tenantId, dto.userId, dto.occurredAt);
    const entry = await this.createEntry({
      settings,
      tenantId: settings.tenantId,
      userId: dto.userId,
      type: dto.type,
      occurredAt: new Date(dto.occurredAt),
      source: 'MANUAL',
      createdById: user.id,
      reason: dto.reason,
      strict: false,
    });
    await this.audit.log(user.id, 'MANUAL_ENTRY', TA_AUDIT.entry, entry.id, {
      userId: dto.userId,
      type: dto.type,
      occurredAt: dto.occurredAt,
      reason: dto.reason,
    });
    await this.notify.notify(
      [dto.userId],
      'Marcação de ponto registada por terceiros',
      `Foi registada uma marcação (${TYPE_LABEL[dto.type]}) no seu ponto. Motivo: ${dto.reason}`,
      { entryId: entry.id },
    );
    await this.records.recomputeUserDay(dto.userId, dateToYmd(entry.localDate));
    return this.view(entry);
  }

  async bulkManual(user: CurrentUserData, dto: BulkManualDto) {
    const results: Array<{ index: number; ok: boolean; entryId?: string; error?: string }> = [];
    for (const [index, item] of dto.items.entries()) {
      try {
        const e = await this.manual(user, item);
        results.push({ index, ok: true, entryId: e.id });
      } catch (err) {
        results.push({ index, ok: false, error: (err as Error).message });
      }
    }
    return { total: results.length, ok: results.filter(r => r.ok).length, results };
  }

  // ─── Terminais e importação ─────────────────────────────────────────────────

  async listDevices() {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.attClockDevice.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
    });
    return rows.map(({ apiKeyHash: _h, ...d }) => d);
  }

  /** Cria o terminal e devolve a chave UMA vez (só o hash fica guardado). */
  async createDevice(user: CurrentUserData, dto: CreateDeviceDto) {
    const tenantId = await this.ctx.tenantId();
    const { key, prefix, hash } = this.newKey();
    const row = await this.prisma.attClockDevice.create({
      data: {
        tenantId,
        name: dto.name,
        kind: dto.kind ?? 'TERMINAL',
        location: dto.location,
        apiKeyHash: hash,
        keyPrefix: prefix,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', TA_AUDIT.device, row.id, {
      name: row.name,
      kind: row.kind,
    });
    const { apiKeyHash: _h, ...safe } = row;
    return { ...safe, apiKey: key };
  }

  async rotateDeviceKey(user: CurrentUserData, id: string) {
    const tenantId = await this.ctx.tenantId();
    const dev = await this.prisma.attClockDevice.findFirst({ where: { id, tenantId } });
    if (!dev) throw new NotFoundException('Terminal não encontrado.');
    const { key, prefix, hash } = this.newKey();
    await this.prisma.attClockDevice.update({
      where: { id },
      data: { apiKeyHash: hash, keyPrefix: prefix },
    });
    await this.audit.log(user.id, 'ROTATE_KEY', TA_AUDIT.device, id, {});
    return { id, apiKey: key, keyPrefix: prefix };
  }

  async setDeviceActive(user: CurrentUserData, id: string, active: boolean) {
    const tenantId = await this.ctx.tenantId();
    const dev = await this.prisma.attClockDevice.findFirst({ where: { id, tenantId } });
    if (!dev) throw new NotFoundException('Terminal não encontrado.');
    await this.prisma.attClockDevice.update({ where: { id }, data: { active } });
    await this.audit.log(user.id, active ? 'ACTIVATE' : 'DEACTIVATE', TA_AUDIT.device, id, {});
    return { id, active };
  }

  /** API para dispositivos: autenticada pela chave do terminal (cabeçalho x-device-key). */
  async devicePunch(deviceKey: string | undefined, dto: DevicePunchDto) {
    if (!deviceKey) throw new UnauthorizedException('Falta a chave do terminal.');
    const hash = crypto.createHash('sha256').update(deviceKey).digest('hex');
    const device = await this.prisma.attClockDevice.findUnique({ where: { apiKeyHash: hash } });
    if (!device || !device.active) throw new UnauthorizedException('Chave de terminal inválida.');
    const settings = await this.ctx.settings(device.tenantId);
    if (!settings.enabledMethods.includes('DEVICE')) {
      throw new ForbiddenException('Os terminais não estão activos nas definições da empresa.');
    }
    const user = await this.prisma.user.findFirst({
      where: { employeeNumber: dto.employeeNumber, active: true },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('Colaborador não encontrado para esse número.');
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    if (occurredAt.getTime() - Date.now() > FUTURE_TOLERANCE_MS) {
      throw new BadRequestException('A hora da marcação está no futuro.');
    }
    await this.prisma.attClockDevice.update({
      where: { id: device.id },
      data: { lastSeenAt: new Date() },
    });
    const entry = await this.createEntry({
      settings,
      tenantId: device.tenantId,
      userId: user.id,
      type: dto.type,
      occurredAt,
      source: 'DEVICE',
      deviceId: device.id,
      createdById: null,
      strict: true,
    });
    return { id: entry.id, type: entry.type, occurredAt: entry.occurredAt };
  }

  /**
   * Módulo 19.11: marcação vinda de um relógio biométrico já mapeado a um colaborador. Sem sessão
   * de utilizador; segue as mesmas regras do terminal (sequência, duplicados, período fechado) e
   * respeita a definição «terminais ativos» da empresa.
   */
  async registerExternalPunch(p: {
    userId: number;
    occurredAt: Date;
    type?: AttEntryType;
    note?: string;
  }) {
    const settings = await this.ctx.settings();
    if (!settings.enabledMethods.includes('DEVICE')) {
      throw new ForbiddenException('Os terminais não estão activos nas definições da empresa.');
    }
    await this.assertPeriodOpen(settings.tenantId, p.userId, p.occurredAt.toISOString());
    return this.createEntry({
      settings,
      tenantId: settings.tenantId,
      userId: p.userId,
      type: p.type,
      occurredAt: p.occurredAt,
      source: 'DEVICE',
      deviceId: null,
      note: p.note ?? null,
      createdById: null,
      strict: true,
    });
  }

  /** Importação de ficheiro do relógio (CSV). Duplicados e erros não param o lote. */
  async importCsv(user: CurrentUserData, dto: ImportEntriesDto) {
    const settings = await this.ctx.settings();
    const lines = dto.csv
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    const rows: Array<{ line: number; employeeNumber: string; at: Date; type?: AttEntryType }> = [];
    const errors: Array<{ line: number; error: string }> = [];
    lines.forEach((raw, i) => {
      const [emp, ts, type] = raw.split(/[;,]/).map(s => s.trim());
      if (i === 0 && /employee|numero|número/i.test(emp)) return;
      const at = this.parseTimestamp(ts, settings.timezone);
      if (!emp || !at) {
        errors.push({ line: i + 1, error: 'Linha inválida (número ou data).' });
        return;
      }
      if (type && !(type in TYPE_LABEL)) {
        errors.push({ line: i + 1, error: `Tipo «${type}» desconhecido.` });
        return;
      }
      rows.push({ line: i + 1, employeeNumber: emp, at, type: type as AttEntryType | undefined });
    });
    rows.sort((a, b) => a.at.getTime() - b.at.getTime());
    const users = await this.prisma.user.findMany({
      where: { employeeNumber: { in: [...new Set(rows.map(r => r.employeeNumber))] } },
      select: { id: true, employeeNumber: true },
    });
    const byNumber = new Map(users.map(u => [u.employeeNumber, u.id]));
    let imported = 0;
    let skipped = 0;
    for (const r of rows) {
      const userId = byNumber.get(r.employeeNumber);
      if (!userId) {
        errors.push({ line: r.line, error: `Colaborador ${r.employeeNumber} não encontrado.` });
        continue;
      }
      try {
        await this.assertPeriodOpen(settings.tenantId, userId, r.at.toISOString());
        await this.createEntry({
          settings,
          tenantId: settings.tenantId,
          userId,
          type: r.type,
          occurredAt: r.at,
          source: 'IMPORT',
          deviceId: dto.deviceId ?? null,
          createdById: user.id,
          strict: true,
        });
        imported++;
      } catch (e) {
        if (e instanceof ConflictException) skipped++;
        else errors.push({ line: r.line, error: (e as Error).message });
      }
    }
    await this.audit.log(user.id, 'IMPORT', TA_AUDIT.entry, 'import', {
      imported,
      skipped,
      errors: errors.length,
    });
    return { imported, skipped, errors: errors.slice(0, 100), errorCount: errors.length };
  }

  // ─── Correcção de ponto ─────────────────────────────────────────────────────

  async requestCorrection(user: CurrentUserData, dto: CorrectionRequestDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const date = dto.date.slice(0, 10);
    if (!isYmd(date)) throw new BadRequestException('Data inválida.');
    if (dto.action === 'ADD' && (!dto.proposedType || !dto.proposedAt)) {
      throw new BadRequestException('Indique o tipo e a hora da marcação em falta.');
    }
    if (dto.action === 'CHANGE' && (!dto.entryId || !dto.proposedAt)) {
      throw new BadRequestException('Indique a marcação a alterar e a nova hora.');
    }
    if (dto.action === 'VOID' && !dto.entryId) {
      throw new BadRequestException('Indique a marcação a anular.');
    }
    if (dto.entryId) {
      const e = await this.prisma.attTimeEntry.findFirst({
        where: { id: dto.entryId, tenantId: settings.tenantId, userId: user.id },
      });
      if (!e) throw new NotFoundException('Marcação não encontrada.');
    }
    await this.assertPeriodOpen(settings.tenantId, user.id, `${date}T12:00:00Z`);
    const row = await this.prisma.attCorrectionRequest.create({
      data: {
        tenantId: settings.tenantId,
        userId: user.id,
        date: ymdToDate(date),
        action: dto.action,
        entryId: dto.entryId,
        proposedType: dto.proposedType,
        proposedAt: dto.proposedAt ? new Date(dto.proposedAt) : null,
        reason: dto.reason,
      },
    });
    await this.audit.log(user.id, 'REQUEST_CORRECTION', TA_AUDIT.correction, row.id, {
      action: dto.action,
      date,
      reason: dto.reason,
    });
    const managers = await this.notify.managersOf(user.id);
    await this.notify.notify(
      managers.length ? managers : await this.notify.hrUserIds(),
      'Pedido de correcção de ponto',
      `Um colaborador pediu a correcção do ponto de ${date}.`,
      { correctionId: row.id },
    );
    return row;
  }

  async listCorrections(user: CurrentUserData, q: CorrectionQueryDto) {
    const settings = await this.ctx.settings();
    const ids = await this.ctx.visibleUserIds(user);
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const where: Prisma.AttCorrectionRequestWhereInput = {
      tenantId: settings.tenantId,
      ...(ids ? { userId: { in: ids } } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.attCorrectionRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.attCorrectionRequest.count({ where }),
    ]);
    const users = await this.ctx.usersByIds(rows.map(r => r.userId));
    const data = rows.map(r => ({
      ...r,
      userName: users.get(r.userId)?.fullName ?? `#${r.userId}`,
    }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  /** Decide um pedido: aprovar cria a nova entrada ligada à original (nunca se apaga a original). */
  async decideCorrection(user: CurrentUserData, id: string, dto: DecideDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const req = await this.prisma.attCorrectionRequest.findFirst({
      where: { id, tenantId: settings.tenantId },
    });
    if (!req) throw new NotFoundException('Pedido não encontrado.');
    if (req.status !== 'PENDING') throw new ConflictException('Este pedido já foi decidido.');
    if (req.userId === user.id && !isTaAdmin(user)) {
      throw new ForbiddenException('Não pode aprovar o seu próprio pedido.');
    }
    await this.ctx.assertCanManageUser(user, req.userId);
    let resultEntryId: string | null = null;
    if (dto.approve) {
      await this.assertPeriodOpen(
        settings.tenantId,
        req.userId,
        `${dateToYmd(req.date)}T12:00:00Z`,
      );
      const original = req.entryId
        ? await this.prisma.attTimeEntry.findFirst({
            where: { id: req.entryId, tenantId: settings.tenantId },
          })
        : null;
      if (req.action !== 'ADD' && !original)
        throw new NotFoundException('A marcação original já não existe.');
      const type = req.action === 'ADD' ? req.proposedType : original?.type;
      const at = req.action === 'VOID' ? original?.occurredAt : req.proposedAt;
      if (!type || !at) throw new BadRequestException('O pedido está incompleto.');
      const entry = await this.createEntry({
        settings,
        tenantId: settings.tenantId,
        userId: req.userId,
        type,
        occurredAt: at,
        source: 'MANUAL',
        createdById: user.id,
        reason: `Correcção aprovada: ${req.reason}`,
        correctsId: req.action === 'ADD' ? null : req.entryId,
        isVoid: req.action === 'VOID',
        strict: false,
      });
      resultEntryId = entry.id;
      await this.records.recomputeUserDay(req.userId, dateToYmd(entry.localDate));
    }
    const row = await this.prisma.attCorrectionRequest.update({
      where: { id },
      data: {
        status: dto.approve ? 'APPROVED' : 'REJECTED',
        reviewedById: user.id,
        reviewedAt: new Date(),
        reviewNote: dto.note,
        resultEntryId,
      },
    });
    await this.audit.log(
      user.id,
      dto.approve ? 'APPROVE_CORRECTION' : 'REJECT_CORRECTION',
      TA_AUDIT.correction,
      id,
      {
        userId: req.userId,
        action: req.action,
        resultEntryId,
        note: dto.note ?? null,
      },
    );
    await this.notify.notify(
      [req.userId],
      dto.approve ? 'Correcção de ponto aprovada' : 'Correcção de ponto rejeitada',
      dto.note
        ? `Nota: ${dto.note}`
        : `O seu pedido de correcção de ${dateToYmd(req.date)} foi decidido.`,
      { correctionId: id },
    );
    return row;
  }

  // ─── Vista de gestão ────────────────────────────────────────────────────────

  async board(user: CurrentUserData, q: DayBoardQueryDto) {
    const settings = await this.ctx.settings();
    const date = q.date ? q.date.slice(0, 10) : this.ctx.today(settings);
    if (!isYmd(date)) throw new BadRequestException('Data inválida.');
    const all = await this.boardRows(user, settings, date, q.departmentId, q.search);
    const filtered = all.filter(r => {
      switch (q.filter) {
        case 'WORKING':
          return r.state !== 'OUT';
        case 'ABSENT':
          return r.status === 'ABSENT';
        case 'PENDING':
          return r.pending;
        default:
          return true;
      }
    });
    const { page, limit, skip, take } = pageParams(q.page, q.limit ?? 50);
    const pendingCorrections = await this.prisma.attCorrectionRequest.count({
      where: {
        tenantId: settings.tenantId,
        status: 'PENDING',
        userId: { in: all.map(r => r.userId) },
      },
    });
    return {
      date,
      kpis: {
        presentNow: all.filter(r => r.state !== 'OUT').length,
        pendingEntries: all.filter(r => r.pending).length,
        pendingCorrections,
        outsideLocation: all.filter(r => r.outsideLocation).length,
        absent: all.filter(r => r.status === 'ABSENT').length,
      },
      ...buildPaginatedResponse(filtered.slice(skip, skip + take), filtered.length, page, limit),
    };
  }

  /** CSV da vista de gestão (devolvido em JSON; o frontend descarrega o ficheiro). */
  async exportBoard(user: CurrentUserData, q: DayBoardQueryDto) {
    const settings = await this.ctx.settings();
    const date = q.date ? q.date.slice(0, 10) : this.ctx.today(settings);
    const rows = await this.boardRows(user, settings, date, q.departmentId, q.search);
    const hhmm = (d: Date | null) =>
      d ? minToHhmm(zonedParts(d, settings.timezone).minuteOfDay) : '';
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const header = [
      'Colaborador',
      'Estado',
      'Primeira entrada',
      'Última saída',
      'Marcações',
      'Horas trabalhadas',
      'Pendências',
      'Fora do local',
    ];
    const lines = rows.map(r =>
      [
        r.fullName,
        r.status,
        hhmm(r.firstIn),
        hhmm(r.lastOut),
        r.entries,
        (r.workedMinutes / 60).toFixed(2),
        r.pendingReasons.join(' | '),
        r.outsideLocation ? 'Sim' : 'Não',
      ]
        .map(esc)
        .join(','),
    );
    return { filename: `ponto-${date}.csv`, csv: [header.map(esc).join(','), ...lines].join('\n') };
  }

  /**
   * Painel «Presenças» do Dashboard RH, alimentado pelo apuramento deste módulo. Devolve null
   * enquanto a empresa não usa o registo de ponto novo (o painel cai então no módulo legado).
   */
  async dashboardPanel(department?: string) {
    const settings = await this.ctx.settings();
    const used = await this.prisma.attTimeEntry.count({
      where: {
        tenantId: settings.tenantId,
        occurredAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
      },
    });
    if (used === 0) return null;
    const date = this.ctx.today(settings);
    let departmentId: number | undefined;
    if (department) {
      const dep = await this.prisma.department.findFirst({
        where: { name: { contains: department, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dep) departmentId = dep.id;
    }
    const rows = await this.boardRows(null, settings, date, departmentId);
    const ids = rows.map(r => r.userId);
    const [lateDays, pendingLeaves, pendingJust, legacyJust, pendingOt, legacyOt] =
      await Promise.all([
        this.prisma.attDay.findMany({
          where: {
            tenantId: settings.tenantId,
            date: ymdToDate(date),
            status: 'LATE',
            userId: { in: ids },
          },
          select: { userId: true, firstIn: true },
        }),
        this.prisma.read.leaveRequest.count({ where: { status: 'PENDING' } }),
        this.prisma.attJustification.count({
          where: { tenantId: settings.tenantId, status: 'PENDING' },
        }),
        this.prisma.read.attendanceJustification.count({ where: { status: 'PENDING' } }),
        this.prisma.attOvertimeRequest.count({
          where: { tenantId: settings.tenantId, status: { in: ['PENDING', 'PENDING_HR'] } },
        }),
        this.prisma.read.overtimeRecord.count({ where: { status: 'PENDING' } }),
      ]);
    const hhmm = (d: Date | null) =>
      d ? minToHhmm(zonedParts(d, settings.timezone).minuteOfDay) : null;
    const present = rows.filter(
      r => r.status === 'WORKING' || r.status === 'BREAK' || r.status === 'DONE',
    );
    const absent = rows.filter(r => r.status === 'ABSENT');
    const lateBy = new Map(lateDays.map(l => [l.userId, l.firstIn]));
    const expected = present.length + absent.length;
    return {
      date,
      kpis: {
        totalPresent: present.length,
        totalAbsent: absent.length,
        totalLate: lateDays.length,
        checkedInNow: rows.filter(r => r.state !== 'OUT').length,
        pendingLeaves,
        pendingJustifications: pendingJust + legacyJust,
        pendingOvertime: pendingOt + legacyOt,
        attendanceRate: expected > 0 ? +((present.length / expected) * 100).toFixed(1) : 0,
      },
      presentList: present.map(r => ({
        id: r.userId,
        name: r.fullName,
        clockIn: hhmm(r.firstIn),
        status: 'PRESENT',
      })),
      absentList: absent.map(r => ({ id: r.userId, name: r.fullName })),
      lateList: rows
        .filter(r => lateBy.has(r.userId))
        .map(r => ({
          id: r.userId,
          name: r.fullName,
          clockIn: hhmm(lateBy.get(r.userId) ?? null),
        })),
    };
  }

  /** Marcações de um colaborador num intervalo (inclui as corrigidas/anuladas, marcadas como tal). */
  async entries(user: CurrentUserData, q: EntriesQueryDto) {
    const settings = await this.ctx.settings();
    const target = q.userId ?? user.id;
    await this.ctx.assertCanAccessUser(user, target);
    const to = q.to ? q.to.slice(0, 10) : this.ctx.today(settings);
    const from = q.from ? q.from.slice(0, 10) : addDays(to, -30);
    if (!isYmd(from) || !isYmd(to)) throw new BadRequestException('Datas inválidas.');
    const rows = await this.prisma.attTimeEntry.findMany({
      where: {
        tenantId: settings.tenantId,
        userId: target,
        localDate: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
      orderBy: { occurredAt: 'asc' },
      take: 2000,
    });
    const replaced = new Set(rows.map(r => r.correctsId).filter((v): v is string => !!v));
    return rows.map(r => ({ ...this.view(r), superseded: replaced.has(r.id) || r.isVoid }));
  }

  // ─── Internos ───────────────────────────────────────────────────────────────

  private async createEntry(p: CreateEntryParams): Promise<AttTimeEntry> {
    const around = await this.prisma.attTimeEntry.findMany({
      where: {
        tenantId: p.tenantId,
        userId: p.userId,
        occurredAt: {
          gte: new Date(p.occurredAt.getTime() - LOOKAROUND_MS),
          lte: new Date(p.occurredAt.getTime() + LOOKAROUND_MS),
        },
      },
      orderBy: { occurredAt: 'asc' },
    });
    const before = around.filter(e => e.occurredAt.getTime() <= p.occurredAt.getTime());
    const state = stateAt(before, p.occurredAt);

    let type = p.type;
    if (p.strict) {
      const dupMs = p.settings.duplicateWindowSeconds * 1000;
      const expectedType = type ?? inferNextType(state);
      const dup = effectiveEntries(around).find(
        e =>
          e.type === expectedType &&
          Math.abs(e.occurredAt.getTime() - p.occurredAt.getTime()) <= dupMs,
      );
      if (dup) {
        throw new ConflictException(
          'Marcação duplicada: já existe uma marcação igual há instantes.',
        );
      }
      type = expectedType;
      const valid = nextValidTypes(state);
      if (!valid.includes(type)) {
        throw new BadRequestException(
          `Sequência inválida: neste momento só pode registar ${valid.map(t => TYPE_LABEL[t]).join(' ou ')}.`,
        );
      }
    }
    if (!type) throw new BadRequestException('Indique o tipo da marcação.');

    // Dia de trabalho: uma marcação dentro de uma sessão aberta pertence ao dia em que a sessão começou
    // (turnos que atravessam a meia-noite); caso contrário, ao dia civil no fuso do tenant.
    const tz = p.settings.timezone;
    let localYmd: Ymd = zonedParts(p.occurredAt, tz).ymd;
    if (type !== 'CLOCK_IN' && state !== 'OUT') {
      const sessionStart = [...effectiveEntries(before)].reverse().find(e => e.type === 'CLOCK_IN');
      if (sessionStart) localYmd = dateToYmd(sessionStart.localDate);
    }

    let outside = false;
    let label: string | null = null;
    if (p.latitude != null && p.longitude != null && p.settings.geoEnabled) {
      const places = await this.places();
      if (places.length) {
        const hit = nearestAllowedPlace(p.latitude, p.longitude, places);
        outside = !hit;
        label = hit?.name ?? null;
      }
    }
    const hour = zonedParts(p.occurredAt, tz).minuteOfDay / 60;
    const unusual =
      hour < p.settings.alertUnusualStartHour || hour >= p.settings.alertUnusualEndHour + 1;

    return this.prisma.attTimeEntry.create({
      data: {
        tenantId: p.tenantId,
        userId: p.userId,
        type,
        occurredAt: p.occurredAt,
        localDate: ymdToDate(localYmd),
        source: p.source,
        deviceId: p.deviceId ?? null,
        note: p.note ?? null,
        latitude: p.latitude ?? null,
        longitude: p.longitude ?? null,
        locationLabel: label,
        outsideLocation: outside,
        ipAddress: p.meta?.ip ?? null,
        userAgent: p.meta?.userAgent?.slice(0, 300) ?? null,
        offline: p.offline ?? false,
        suspicious: outside || (p.source !== 'MANUAL' && unusual),
        correctsId: p.correctsId ?? null,
        isVoid: p.isVoid ?? false,
        reason: p.reason ?? null,
        createdById: p.createdById ?? null,
      },
    });
  }

  /** Impede escritas num período já fechado (as correcções exigem reabertura auditada). */
  async assertPeriodOpen(tenantId: string, userId: number, isoInstant: string): Promise<void> {
    const settings = await this.ctx.settings(tenantId);
    const ymd = zonedParts(new Date(isoInstant), settings.timezone).ymd;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { departmentId: true },
    });
    const closed = await this.prisma.attPeriodClose.findFirst({
      where: {
        tenantId,
        status: 'CLOSED',
        startDate: { lte: ymdToDate(ymd) },
        endDate: { gte: ymdToDate(ymd) },
        OR: [{ departmentId: null }, { departmentId: user?.departmentId ?? -1 }],
      },
    });
    if (closed) {
      throw new ConflictException(
        'Este dia pertence a um período fechado. Peça ao RH para reabrir o período (com motivo).',
      );
    }
  }

  private async places() {
    const rows = await this.prisma.allowedLocation.findMany({ where: { active: true } });
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      latitude: r.latitude,
      longitude: r.longitude,
      radiusMeters: r.radiusMeters,
    }));
  }

  private async boardRows(
    user: CurrentUserData | null,
    settings: TaSettings,
    date: Ymd,
    departmentId?: number,
    search?: string,
  ): Promise<BoardRow[]> {
    const tenantId = settings.tenantId;
    let users = await this.ctx.activeUsersInScope(user, { departmentId });
    if (search) {
      const s = search.toLowerCase();
      users = users.filter(u => u.fullName.toLowerCase().includes(s));
    }
    const ids = users.map(u => u.id);
    const [entries, corrections, book, holidays] = await Promise.all([
      this.prisma.attTimeEntry.findMany({
        where: {
          tenantId,
          userId: { in: ids },
          localDate: { gte: ymdToDate(addDays(date, -1)), lte: ymdToDate(date) },
        },
        orderBy: { occurredAt: 'asc' },
      }),
      this.prisma.attCorrectionRequest.findMany({
        where: { tenantId, userId: { in: ids }, status: 'PENDING' },
        select: { userId: true },
      }),
      this.schedules.loadBook(date, date),
      this.ctx.holidayMap(tenantId, date, date),
    ]);
    const byUser = new Map<number, AttTimeEntry[]>();
    for (const e of entries) byUser.set(e.userId, [...(byUser.get(e.userId) ?? []), e]);
    const pendingCorr = new Set(corrections.map(c => c.userId));
    const today = this.ctx.today(settings);
    const isHoliday = holidays.has(date);
    const at = date === today ? new Date() : zonedToUtc(date, 23 * 60 + 59, settings.timezone);

    return users.map(u => {
      const list = byUser.get(u.id) ?? [];
      const eff = effectiveEntries(list);
      const ofDay = eff.filter(e => dateToYmd(e.localDate) === date);
      const state = stateAt(list, at);
      const { sessions, anomalies } = buildSessions(ofDay);
      const sched = book.dayFor(u, date);
      const expected = !!sched?.isWorkday && !isHoliday && sched.type !== 'EXEMPT';
      const reasons: string[] = [];
      if (anomalies > 0) reasons.push('Marcações fora de sequência');
      if (date < today && state !== 'OUT') reasons.push('Saída em falta');
      if (pendingCorr.has(u.id)) reasons.push('Correcção por aprovar');
      let status: BoardRow['status'] = 'OFF';
      if (state === 'WORKING') status = 'WORKING';
      else if (state === 'BREAK') status = 'BREAK';
      else if (ofDay.length > 0) status = 'DONE';
      else if (expected && date <= today) status = 'ABSENT';
      return {
        userId: u.id,
        fullName: u.fullName,
        departmentId: u.departmentId,
        state,
        status,
        expected,
        firstIn: ofDay.find(e => e.type === 'CLOCK_IN')?.occurredAt ?? null,
        lastOut: [...ofDay].reverse().find(e => e.type === 'CLOCK_OUT')?.occurredAt ?? null,
        entries: ofDay.length,
        workedMinutes: workedMinutesOf(sessions, at),
        pending: reasons.length > 0,
        pendingReasons: reasons,
        outsideLocation: ofDay.some(e => e.outsideLocation),
      };
    });
  }

  private view(e: AttTimeEntry) {
    return {
      id: e.id,
      type: e.type,
      label: TYPE_LABEL[e.type],
      occurredAt: e.occurredAt,
      localDate: dateToYmd(e.localDate),
      source: e.source,
      note: e.note,
      outsideLocation: e.outsideLocation,
      locationLabel: e.locationLabel,
      offline: e.offline,
      suspicious: e.suspicious,
      correctsId: e.correctsId,
      isVoid: e.isVoid,
      reason: e.reason,
    };
  }

  private newKey(): { key: string; prefix: string; hash: string } {
    const prefix = crypto.randomBytes(4).toString('hex');
    const key = `ta_${prefix}_${crypto.randomBytes(24).toString('hex')}`;
    return { key, prefix, hash: crypto.createHash('sha256').update(key).digest('hex') };
  }

  /** ISO com fuso ou «AAAA-MM-DD HH:mm» interpretado no fuso do tenant. */
  private parseTimestamp(raw: string | undefined, tz: string): Date | null {
    if (!raw) return null;
    const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/.exec(raw);
    if (local) return zonedToUtc(local[1], Number(local[2]) * 60 + Number(local[3]), tz);
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
}
