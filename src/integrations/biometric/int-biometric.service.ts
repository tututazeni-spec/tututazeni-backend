// src/integrations/biometric/int-biometric.service.ts
// 19.11 Integração biométrica. O INNOVA recebe só o ID do utilizador no relógio e o instante da
// marcação — NUNCA modelos de impressão digital/rosto (ficam no dispositivo). As marcações em bruto
// (IntRawAttendanceEvent) não se editam; um processador converte-as em marcações do módulo de
// Assiduidade (AttTimeEntry), que aplica as suas próprias regras (sequência, duplicados, período).
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AttEntryType } from '@prisma/client';
import { TimeClockService } from '../../attendance/time-clock/time-clock.service';
import { PrismaService } from '../../prisma/prisma.service';
import { INT_AUDIT } from '../int.constants';
import {
  CreateDeviceDto,
  IngestEventsDto,
  PageQueryDto,
  UnmatchedQueryDto,
  UpdateDeviceDto,
  UserMapDto,
  UserMapQueryDto,
} from '../int.dto';
import { IntAuditService } from '../int-audit.service';
import { paged } from '../lib/paged';
import { IntContextService } from '../int-context.service';
import { IntSyncService } from '../sync/int-sync.service';
import { eventHash, newToken, sha256 } from '../lib/bio';

const ONLINE_WINDOW_MS = 15 * 60 * 1000;
const MAX_PAST_MS = 60 * 24 * 3600 * 1000; // relógios desligados enviam atrasados: aceita até 60 dias
const MAX_FUTURE_MS = 24 * 3600 * 1000; // tolerância a relógios adiantados

const toType = (t?: string | null): AttEntryType | undefined =>
  t === 'IN' ? 'CLOCK_IN' : t === 'OUT' ? 'CLOCK_OUT' : undefined;

@Injectable()
export class IntBiometricService {
  private readonly logger = new Logger(IntBiometricService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
    private readonly clock: TimeClockService,
    private readonly sync: IntSyncService,
  ) {}

  // ─── Dispositivos ──────────────────────────────────────────────────────
  private deviceView(d: {
    id: string;
    name: string;
    brand: string;
    serialNumber: string;
    facilityId: string | null;
    mode: string;
    timezone: string;
    tokenPreview: string;
    active: boolean;
    lastContactAt: Date | null;
    createdAt: Date;
  }) {
    const online = !!d.lastContactAt && Date.now() - d.lastContactAt.getTime() < ONLINE_WINDOW_MS;
    return { ...d, status: !d.active ? 'DISABLED' : online ? 'ONLINE' : 'OFFLINE' };
  }

  async devices() {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.intBiometricDevice.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        brand: true,
        serialNumber: true,
        facilityId: true,
        mode: true,
        timezone: true,
        tokenPreview: true,
        active: true,
        lastContactAt: true,
        createdAt: true,
      },
    });
    return rows.map(r => this.deviceView(r));
  }

  async createDevice(userId: number, dto: CreateDeviceDto) {
    const tenantId = await this.ctx.tenantId();
    const dup = await this.prisma.intBiometricDevice.findFirst({
      where: { tenantId, serialNumber: dto.serialNumber.trim() },
      select: { id: true },
    });
    if (dup) throw new ConflictException('Já existe um dispositivo com este número de série.');
    const token = newToken('ibt');
    const row = await this.prisma.intBiometricDevice.create({
      data: {
        tenantId,
        name: dto.name.trim(),
        brand: dto.brand,
        serialNumber: dto.serialNumber.trim(),
        facilityId: dto.facilityId ?? null,
        mode: dto.mode ?? 'PUSH',
        timezone: this.validTz(dto.timezone),
        tokenHash: token.hash,
        tokenPreview: token.preview,
      },
    });
    await this.audit.log(userId, 'BIOMETRIC_DEVICE_CREATED', INT_AUDIT.BIOMETRIC_DEVICE, row.id, {
      brand: row.brand,
    });
    // O token completo só é mostrado agora, uma única vez.
    return { ...this.deviceView(row), token: token.raw };
  }

  private validTz(tz?: string): string {
    if (!tz) return 'Africa/Luanda';
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: tz });
      return tz;
    } catch {
      throw new BadRequestException('Fuso horário inválido.');
    }
  }

  private async load(id: string) {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.intBiometricDevice.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Dispositivo não encontrado.');
    return row;
  }

  async updateDevice(userId: number, id: string, dto: UpdateDeviceDto) {
    await this.load(id);
    const row = await this.prisma.intBiometricDevice.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.facilityId !== undefined ? { facilityId: dto.facilityId } : {}),
        ...(dto.mode !== undefined ? { mode: dto.mode } : {}),
        ...(dto.timezone !== undefined ? { timezone: this.validTz(dto.timezone) } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
    });
    await this.audit.log(userId, 'BIOMETRIC_DEVICE_UPDATED', INT_AUDIT.BIOMETRIC_DEVICE, id, {
      fields: Object.keys(dto),
    });
    return this.deviceView(row);
  }

  async rotateToken(userId: number, id: string) {
    await this.load(id);
    const token = newToken('ibt');
    await this.prisma.intBiometricDevice.update({
      where: { id },
      data: { tokenHash: token.hash, tokenPreview: token.preview },
    });
    await this.audit.log(userId, 'BIOMETRIC_TOKEN_ROTATED', INT_AUDIT.BIOMETRIC_DEVICE, id);
    return { id, token: token.raw, tokenPreview: token.preview };
  }

  async removeDevice(userId: number, id: string) {
    await this.load(id);
    const events = await this.prisma.intRawAttendanceEvent.count({ where: { deviceId: id } });
    if (events > 0) {
      // Marcações em bruto são prova e nunca se apagam: o dispositivo só se desativa.
      throw new ConflictException(
        'Este dispositivo já tem marcações registadas e não pode ser eliminado. Desative-o.',
      );
    }
    await this.prisma.intBiometricDevice.delete({ where: { id } });
    await this.audit.log(userId, 'BIOMETRIC_DEVICE_DELETED', INT_AUDIT.BIOMETRIC_DEVICE, id);
    return { deleted: true };
  }

  // ─── Mapeamento ID no relógio ↔ colaborador ────────────────────────────
  async userMaps(q: UserMapQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const where = { tenantId, ...(q.deviceId ? { deviceId: q.deviceId } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.intBiometricUserMap.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.intBiometricUserMap.count({ where }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map(r => r.userId) } },
      select: { id: true, fullName: true },
    });
    const names = new Map(users.map(u => [u.id, u.fullName]));
    return paged(
      rows.map(r => ({ ...r, fullName: names.get(r.userId) ?? null })),
      total,
      page,
      limit,
    );
  }

  async upsertMap(userId: number, dto: UserMapDto) {
    const device = await this.load(dto.deviceId);
    const user = await this.prisma.user.findFirst({
      where: { id: dto.userId, active: true },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('Colaborador não encontrado.');
    const existing = await this.prisma.intBiometricUserMap.findUnique({
      where: { deviceId_deviceUserId: { deviceId: device.id, deviceUserId: dto.deviceUserId } },
    });
    if (existing && existing.userId !== dto.userId) {
      throw new ConflictException('Este ID do relógio já está associado a outro colaborador.');
    }
    const row =
      existing ??
      (await this.prisma.intBiometricUserMap.create({
        data: {
          tenantId: device.tenantId,
          deviceId: device.id,
          deviceUserId: dto.deviceUserId,
          userId: dto.userId,
        },
      }));
    await this.audit.log(userId, 'BIOMETRIC_MAP_SAVED', INT_AUDIT.BIOMETRIC_DEVICE, device.id, {
      mappedUserId: dto.userId,
    });
    // Marcações que aguardavam este mapeamento passam agora para a Assiduidade.
    const processed = await this.processPending(device.id);
    return { ...row, reprocessed: processed.created };
  }

  async deleteMap(userId: number, id: string) {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.intBiometricUserMap.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Mapeamento não encontrado.');
    await this.prisma.intBiometricUserMap.delete({ where: { id } });
    await this.audit.log(userId, 'BIOMETRIC_MAP_DELETED', INT_AUDIT.BIOMETRIC_DEVICE, row.deviceId);
    return { deleted: true };
  }

  /** Marcações sem correspondência, agrupadas por ID no relógio, para o utilizador resolver. */
  async unmatched(q: UnmatchedQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const groups = await this.prisma.intRawAttendanceEvent.groupBy({
      by: ['deviceId', 'deviceUserId'],
      where: {
        tenantId,
        unmatched: true,
        processed: false,
        ...(q.deviceId ? { deviceId: q.deviceId } : {}),
      },
      _count: { _all: true },
      _min: { occurredAt: true },
      _max: { occurredAt: true },
      orderBy: { _count: { deviceUserId: 'desc' } },
      take: q.limit ?? 100,
    });
    const devices = await this.prisma.intBiometricDevice.findMany({
      where: { id: { in: [...new Set(groups.map(g => g.deviceId))] } },
      select: { id: true, name: true },
    });
    const names = new Map(devices.map(d => [d.id, d.name]));
    return groups.map(g => ({
      deviceId: g.deviceId,
      deviceName: names.get(g.deviceId) ?? null,
      deviceUserId: g.deviceUserId,
      events: g._count._all,
      firstAt: g._min.occurredAt,
      lastAt: g._max.occurredAt,
    }));
  }

  async rawEvents(q: PageQueryDto & { deviceId?: string }) {
    const tenantId = await this.ctx.tenantId();
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const where = { tenantId, ...(q.deviceId ? { deviceId: q.deviceId } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.intRawAttendanceEvent.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          deviceId: true,
          deviceUserId: true,
          occurredAt: true,
          type: true,
          processed: true,
          unmatched: true,
        },
      }),
      this.prisma.intRawAttendanceEvent.count({ where }),
    ]);
    return paged(items, total, page, limit);
  }

  // ─── Receção (relógio → INNOVA) ────────────────────────────────────────
  async ingest(rawToken: string | undefined, dto: IngestEventsDto, secureTransport: boolean) {
    if (process.env.NODE_ENV === 'production' && !secureTransport) {
      throw new BadRequestException('As marcações só são aceites por HTTPS.');
    }
    if (!rawToken) throw new UnauthorizedException('Falta o token do dispositivo.');
    const device = await this.prisma.intBiometricDevice.findUnique({
      where: { tokenHash: sha256(rawToken.trim()) },
    });
    if (!device || !device.active)
      throw new UnauthorizedException('Token de dispositivo inválido.');
    await this.prisma.intBiometricDevice.update({
      where: { id: device.id },
      data: { lastContactAt: new Date() },
    });

    const now = Date.now();
    const rejected: { reference: string; message: string }[] = [];
    const rows: {
      tenantId: string;
      deviceId: string;
      deviceUserId: string;
      occurredAt: Date;
      type: string | null;
      eventHash: string;
    }[] = [];
    for (const e of dto.events) {
      const at = new Date(e.timestamp);
      if (
        Number.isNaN(at.getTime()) ||
        at.getTime() > now + MAX_FUTURE_MS ||
        at.getTime() < now - MAX_PAST_MS
      ) {
        rejected.push({
          reference: `${e.userId}@${e.timestamp}`,
          message: 'Data/hora fora do intervalo aceite.',
        });
        continue;
      }
      rows.push({
        tenantId: device.tenantId,
        deviceId: device.id,
        deviceUserId: e.userId,
        occurredAt: at,
        type: e.type ?? 'UNKNOWN',
        eventHash: eventHash(device.id, e.userId, at),
      });
    }
    const created = rows.length
      ? await this.prisma.intRawAttendanceEvent.createMany({ data: rows, skipDuplicates: true })
      : { count: 0 };
    const result = await this.processPending(device.id);
    if (rejected.length > 0 || result.errors.length > 0) {
      await this.sync
        .recordCompleted({
          userId: null,
          direction: 'PULL',
          entity: 'ATTENDANCE_EVENTS',
          trigger: 'WEBHOOK',
          total: dto.events.length,
          ok: created.count,
          errors: [
            ...rejected.map(r => ({ reference: r.reference, message: r.message })),
            ...result.errors,
          ],
          summary: { device: device.name, duplicates: rows.length - created.count },
        })
        .catch((): void => undefined);
    }
    return {
      received: dto.events.length,
      stored: created.count,
      duplicates: rows.length - created.count,
      rejected: rejected.length,
      converted: result.created,
    };
  }

  /** Converte marcações em bruto pendentes em marcações de Assiduidade. */
  async processPending(deviceId?: string): Promise<{
    created: number;
    errors: { reference: string; message: string }[];
  }> {
    const events = await this.prisma.intRawAttendanceEvent.findMany({
      where: { processed: false, ...(deviceId ? { deviceId } : {}) },
      orderBy: { occurredAt: 'asc' },
      take: 500,
    });
    if (events.length === 0) return { created: 0, errors: [] };
    const maps = await this.prisma.intBiometricUserMap.findMany({
      where: { deviceId: { in: [...new Set(events.map(e => e.deviceId))] } },
    });
    const byKey = new Map(maps.map(m => [`${m.deviceId}|${m.deviceUserId}`, m.userId]));
    let created = 0;
    const errors: { reference: string; message: string }[] = [];
    for (const ev of events) {
      const userId = byKey.get(`${ev.deviceId}|${ev.deviceUserId}`);
      if (!userId) {
        if (!ev.unmatched) {
          await this.prisma.intRawAttendanceEvent.update({
            where: { id: ev.id },
            data: { unmatched: true },
          });
        }
        continue;
      }
      try {
        await this.clock.registerExternalPunch({
          userId,
          occurredAt: ev.occurredAt,
          type: toType(ev.type),
          note: 'Relógio biométrico',
        });
        created++;
        await this.prisma.intRawAttendanceEvent.update({
          where: { id: ev.id },
          data: { processed: true, unmatched: false },
        });
      } catch (e) {
        if (e instanceof ForbiddenException) {
          // Terminais desativados nas definições: a marcação já tem colaborador (deixa de ser «sem
          // correspondência») e fica pendente até o método ser ativado.
          if (ev.unmatched) {
            await this.prisma.intRawAttendanceEvent.update({
              where: { id: ev.id },
              data: { unmatched: false },
            });
          }
          break;
        }
        // Duplicado/sequência inválida/período fechado: a marcação em bruto fica (prova) e não se repete.
        const message = e instanceof Error ? e.message : 'erro';
        if (!(e instanceof ConflictException)) {
          errors.push({ reference: `${ev.deviceUserId}@${ev.occurredAt.toISOString()}`, message });
        }
        await this.prisma.intRawAttendanceEvent.update({
          where: { id: ev.id },
          data: { processed: true, unmatched: false },
        });
      }
    }
    return { created, errors };
  }

  @Cron('*/5 * * * *')
  async cron(): Promise<void> {
    try {
      await this.processPending();
    } catch (e) {
      this.logger.error(
        `Processamento de marcações falhou: ${e instanceof Error ? e.message : 'erro'}`,
      );
    }
  }

  async summary() {
    const tenantId = await this.ctx.tenantId();
    const devices = await this.devices();
    const [unmatchedEvents, pending] = await Promise.all([
      this.prisma.intRawAttendanceEvent.count({
        where: { tenantId, unmatched: true, processed: false },
      }),
      this.prisma.intRawAttendanceEvent.count({ where: { tenantId, processed: false } }),
    ]);
    return {
      devices: devices.length,
      online: devices.filter(d => d.status === 'ONLINE').length,
      offline: devices.filter(d => d.status === 'OFFLINE').length,
      unmatchedEvents,
      pendingEvents: pending,
    };
  }
}
