// src/attendance/rosters/rosters.service.ts
// Aba 8.11 — Gestão de escalas: regras de cobertura, planeamento por postos (rascunho/publicada com
// versões), sugestão automática com equidade, indicadores de cobertura e vagas de turno.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttCoverageRule, AttRoster, AttRosterSlot, AttShiftKind } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { ABSENCE_PROVIDER, AbsenceProvider } from '../core/absence-provider';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaSettings } from '../core/ta-context.service';
import { TaNotifyService } from '../core/ta-notify.service';
import { TA_AUDIT } from '../core/ta.constants';
import { assertCanWrite, isTaAdmin, roleNameOf } from '../core/ta-access';
import {
  Ymd,
  addDays,
  crossesMidnight,
  dateToYmd,
  diffDays,
  eachDay,
  hhmmToMin,
  isYmd,
  overlapMinutes,
  spanMinutes,
  weekdayOf,
  ymdToDate,
} from '../core/ta-time.util';
import { ShiftDay, ShiftViolation, validateShiftDays } from '../shifts/ta-shift.rules';
import {
  AvailabilityQueryDto,
  CoverageRuleDto,
  CreateSlotsDto,
  PublishRosterDto,
  RosterDto,
  RosterQueryDto,
  SetAvailabilityDto,
  SlotInputDto,
  SuggestDto,
  UpdateSlotDto,
} from './rosters.dto';

const MAX_ROSTER_DAYS = 62;

export type CoverageState = 'GREEN' | 'YELLOW' | 'RED' | 'OVER';

export interface CoverageCell {
  date: Ymd;
  ruleId: string;
  postName: string;
  startTime: string;
  endTime: string;
  required: number;
  ideal: number | null;
  assigned: number;
  open: number;
  state: CoverageState;
}

export interface Proposal {
  date: Ymd;
  postName: string;
  startTime: string;
  endTime: string;
  userId: number | null;
  fullName: string | null;
}

function kindFor(start: string): AttShiftKind {
  const h = hhmmToMin(start) / 60;
  if (h >= 20 || h < 5) return 'NIGHT';
  return h < 12 ? 'MORNING' : 'AFTERNOON';
}

function slotToDay(s: { date: Date; startTime: string; endTime: string }): ShiftDay {
  return {
    date: dateToYmd(s.date),
    start: s.startTime,
    end: s.endTime,
    breakMinutes: 0,
    kind: kindFor(s.startTime),
  };
}

@Injectable()
export class RostersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
    private readonly notify: TaNotifyService,
    @Inject(ABSENCE_PROVIDER) private readonly absences: AbsenceProvider,
  ) {}

  // ─── Regras de cobertura ────────────────────────────────────────────────────

  async listRules(departmentId?: number) {
    const tenantId = await this.ctx.tenantId();
    return this.prisma.attCoverageRule.findMany({
      where: { tenantId, ...(departmentId ? { departmentId } : {}) },
      orderBy: [{ departmentId: 'asc' }, { postName: 'asc' }, { startTime: 'asc' }],
    });
  }

  async saveRule(user: CurrentUserData, dto: CoverageRuleDto, id?: string) {
    const tenantId = await this.ctx.tenantId();
    this.assertRule(dto);
    await this.assertDepartmentScope(user, dto.departmentId);
    const data = {
      departmentId: dto.departmentId ?? null,
      postName: dto.postName,
      weekdays: dto.weekdays,
      startTime: dto.startTime,
      endTime: dto.endTime,
      minPeople: dto.minPeople,
      idealPeople: dto.idealPeople ?? null,
      maxPeople: dto.maxPeople ?? null,
      requiredSkills: dto.requiredSkills ?? [],
      active: dto.active ?? true,
    };
    let row: AttCoverageRule;
    if (id) {
      const cur = await this.prisma.attCoverageRule.findFirst({ where: { id, tenantId } });
      if (!cur) throw new NotFoundException('Regra não encontrada.');
      await this.assertDepartmentScope(user, cur.departmentId);
      row = await this.prisma.attCoverageRule.update({ where: { id }, data });
    } else {
      row = await this.prisma.attCoverageRule.create({ data: { tenantId, ...data } });
    }
    await this.audit.log(user.id, id ? 'UPDATE' : 'CREATE', TA_AUDIT.coverageRule, row.id, {
      post: row.postName,
      min: row.minPeople,
      departmentId: row.departmentId,
    });
    return row;
  }

  async deactivateRule(user: CurrentUserData, id: string) {
    const tenantId = await this.ctx.tenantId();
    const cur = await this.prisma.attCoverageRule.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Regra não encontrada.');
    await this.assertDepartmentScope(user, cur.departmentId);
    const row = await this.prisma.attCoverageRule.update({
      where: { id },
      data: { active: false },
    });
    await this.audit.log(user.id, 'DEACTIVATE', TA_AUDIT.coverageRule, id, {});
    return row;
  }

  // ─── Escalas ────────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, q: RosterQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const seesAll = isTaAdmin(user) || roleNameOf(user) === 'AUDITOR';
    const managed = seesAll ? [] : await this.managedDepartmentIds(user);
    const rows = await this.prisma.attRoster.findMany({
      where: {
        tenantId,
        status: q.status ?? { not: 'ARCHIVED' },
        ...(q.departmentId ? { departmentId: q.departmentId } : {}),
        ...(seesAll ? {} : { OR: [{ createdById: user.id }, { departmentId: { in: managed } }] }),
      },
      include: { _count: { select: { slots: true } } },
      orderBy: { startDate: 'desc' },
      take: 200,
    });
    return rows.map(({ _count, ...r }) => ({
      ...r,
      startDate: dateToYmd(r.startDate),
      endDate: dateToYmd(r.endDate),
      slotCount: _count.slots,
    }));
  }

  async create(user: CurrentUserData, dto: RosterDto) {
    assertCanWrite(user);
    const tenantId = await this.ctx.tenantId();
    const from = dto.startDate.slice(0, 10);
    const to = dto.endDate.slice(0, 10);
    this.assertRange(from, to);
    await this.assertDepartmentScope(user, dto.departmentId);
    const row = await this.prisma.attRoster.create({
      data: {
        tenantId,
        name: dto.name,
        departmentId: dto.departmentId ?? null,
        startDate: ymdToDate(from),
        endDate: ymdToDate(to),
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', TA_AUDIT.roster, row.id, {
      name: row.name,
      from,
      to,
      departmentId: dto.departmentId ?? null,
    });
    return row;
  }

  async get(user: CurrentUserData, id: string) {
    const roster = await this.rosterOrThrow(id, user);
    const settings = await this.ctx.settings();
    const slots = await this.prisma.attRosterSlot.findMany({
      where: { rosterId: id },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }, { postName: 'asc' }],
    });
    const users = await this.ctx.usersByIds(
      slots.map(s => s.userId).filter((v): v is number => !!v),
    );
    const coverage = await this.coverageOf(roster, slots);
    const violations = await this.violationsOf(settings, roster, slots, users);
    return {
      roster: {
        ...roster,
        startDate: dateToYmd(roster.startDate),
        endDate: dateToYmd(roster.endDate),
      },
      slots: slots.map(s => ({
        ...s,
        date: dateToYmd(s.date),
        fullName: s.userId ? (users.get(s.userId)?.fullName ?? `#${s.userId}`) : null,
      })),
      coverage,
      violations,
      summary: this.summarize(coverage),
    };
  }

  async archive(user: CurrentUserData, id: string) {
    const r = await this.rosterOrThrow(id, user);
    if (r.status === 'PUBLISHED')
      throw new ConflictException('Reabra a escala para rascunho antes de a arquivar.');
    const row = await this.prisma.attRoster.update({ where: { id }, data: { status: 'ARCHIVED' } });
    await this.audit.log(user.id, 'ARCHIVE', TA_AUDIT.roster, id, {});
    return row;
  }

  // ─── Slots ──────────────────────────────────────────────────────────────────

  async addSlots(user: CurrentUserData, id: string, dto: CreateSlotsDto) {
    assertCanWrite(user);
    const roster = await this.rosterOrThrow(id, user);
    this.assertDraft(roster);
    const warnings: ShiftViolation[] = [];
    const created: AttRosterSlot[] = [];
    for (const s of dto.slots) {
      this.assertSlot(roster, s);
      if (s.userId) {
        await this.ctx.assertCanManageUser(user, s.userId);
        const w = await this.eligibility(
          roster,
          s.userId,
          s.date.slice(0, 10),
          s.startTime,
          s.endTime,
        );
        warnings.push(...w);
      }
      created.push(
        await this.prisma.attRosterSlot.create({
          data: {
            tenantId: roster.tenantId,
            rosterId: id,
            date: ymdToDate(s.date.slice(0, 10)),
            postName: s.postName,
            startTime: s.startTime,
            endTime: s.endTime,
            shiftTemplateId: s.shiftTemplateId,
            userId: s.userId ?? null,
            status: s.userId ? 'ASSIGNED' : 'OPEN',
            note: s.note,
          },
        }),
      );
    }
    await this.audit.log(user.id, 'ADD_SLOTS', TA_AUDIT.roster, id, { count: created.length });
    return { created: created.length, warnings };
  }

  async updateSlot(user: CurrentUserData, slotId: string, dto: UpdateSlotDto) {
    assertCanWrite(user);
    const slot = await this.slotOrThrow(slotId);
    const roster = await this.rosterOrThrow(slot.rosterId, user);
    this.assertDraft(roster);
    const start = dto.startTime ?? slot.startTime;
    const end = dto.endTime ?? slot.endTime;
    const userId = dto.userId === undefined ? slot.userId : dto.userId;
    let warnings: ShiftViolation[] = [];
    if (userId) {
      await this.ctx.assertCanManageUser(user, userId);
      warnings = await this.eligibility(roster, userId, dateToYmd(slot.date), start, end, slot.id);
      if (warnings.length && !dto.force) {
        throw new ConflictException(
          `Não é possível atribuir: ${warnings.map(w => w.message).join(' ')}`,
        );
      }
      if (warnings.length && dto.force && !isTaAdmin(user)) {
        throw new ForbiddenException('Só o RH pode atribuir ignorando as regras.');
      }
    }
    const row = await this.prisma.attRosterSlot.update({
      where: { id: slotId },
      data: {
        ...(dto.postName ? { postName: dto.postName } : {}),
        startTime: start,
        endTime: end,
        ...(dto.shiftTemplateId ? { shiftTemplateId: dto.shiftTemplateId } : {}),
        ...(dto.note !== undefined ? { note: dto.note } : {}),
        userId: userId ?? null,
        status: userId ? 'ASSIGNED' : 'OPEN',
      },
    });
    await this.audit.log(user.id, 'UPDATE_SLOT', TA_AUDIT.roster, slot.rosterId, {
      slotId,
      userId: userId ?? null,
      previous: slot.userId,
      forced: !!dto.force && warnings.length > 0,
    });
    return { slot: row, warnings };
  }

  async removeSlot(user: CurrentUserData, slotId: string) {
    assertCanWrite(user);
    const slot = await this.slotOrThrow(slotId);
    this.assertDraft(await this.rosterOrThrow(slot.rosterId, user));
    await this.prisma.attRosterSlot.delete({ where: { id: slotId } });
    await this.audit.log(user.id, 'REMOVE_SLOT', TA_AUDIT.roster, slot.rosterId, { slotId });
    return { ok: true };
  }

  // ─── Cobertura, sugestão e lacunas ──────────────────────────────────────────

  async coverage(user: CurrentUserData, id: string) {
    const roster = await this.rosterOrThrow(id, user);
    const slots = await this.prisma.attRosterSlot.findMany({ where: { rosterId: id } });
    const cells = await this.coverageOf(roster, slots);
    return { cells, summary: this.summarize(cells) };
  }

  /**
   * Propõe uma escala que cumpre a cobertura mínima respeitando descanso legal, ausências aprovadas,
   * indisponibilidades e equidade (menos noites/fins de semana → primeiro). Não grava sem `apply`.
   */
  async suggest(user: CurrentUserData, id: string, dto: SuggestDto) {
    assertCanWrite(user);
    const roster = await this.rosterOrThrow(id, user);
    this.assertDraft(roster);
    const slots = await this.prisma.attRosterSlot.findMany({ where: { rosterId: id } });
    const cells = await this.coverageOf(roster, slots);
    const users = await this.ctx.activeUsersInScope(user, {
      departmentId: roster.departmentId ?? undefined,
    });
    const load = new Map<number, number>(users.map(u => [u.id, 0]));
    for (const s of slots)
      if (s.userId)
        load.set(s.userId, (load.get(s.userId) ?? 0) + this.weight(dateToYmd(s.date), s.startTime));
    const proposals: Proposal[] = [];
    const added: Array<{
      date: Ymd;
      userId: number;
      start: string;
      end: string;
      postName: string;
    }> = [];

    for (const c of cells.filter(c => c.state === 'RED' || c.state === 'YELLOW')) {
      const need = Math.max(c.required, c.ideal ?? 0) - c.assigned;
      for (let i = 0; i < need; i++) {
        const ranked = [...users].sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0));
        let picked: (typeof users)[number] | null = null;
        for (const u of ranked) {
          if (added.some(a => a.userId === u.id && a.date === c.date)) continue;
          const dup = slots.some(s => s.userId === u.id && dateToYmd(s.date) === c.date);
          if (dup) continue;
          const extra = added
            .filter(a => a.userId === u.id)
            .map(a => slotToDay({ date: ymdToDate(a.date), startTime: a.start, endTime: a.end }));
          const w = await this.eligibility(
            roster,
            u.id,
            c.date,
            c.startTime,
            c.endTime,
            undefined,
            extra,
          );
          if (w.length === 0) {
            picked = u;
            break;
          }
        }
        if (picked) {
          added.push({
            date: c.date,
            userId: picked.id,
            start: c.startTime,
            end: c.endTime,
            postName: c.postName,
          });
          load.set(picked.id, (load.get(picked.id) ?? 0) + this.weight(c.date, c.startTime));
        }
        proposals.push({
          date: c.date,
          postName: c.postName,
          startTime: c.startTime,
          endTime: c.endTime,
          userId: picked?.id ?? null,
          fullName: picked?.fullName ?? null,
        });
      }
    }
    if (dto.apply && proposals.length) {
      for (const p of proposals) {
        await this.prisma.attRosterSlot.create({
          data: {
            tenantId: roster.tenantId,
            rosterId: id,
            date: ymdToDate(p.date),
            postName: p.postName,
            startTime: p.startTime,
            endTime: p.endTime,
            userId: p.userId,
            status: p.userId ? 'ASSIGNED' : 'OPEN',
            note: 'Sugestão automática',
          },
        });
      }
      await this.audit.log(user.id, 'APPLY_SUGGESTION', TA_AUDIT.roster, id, {
        slots: proposals.length,
        unfilled: proposals.filter(p => !p.userId).length,
      });
    }
    return {
      applied: !!dto.apply,
      proposals,
      filled: proposals.filter(p => p.userId).length,
      unfilled: proposals.filter(p => !p.userId).length,
    };
  }

  /** Substitutos disponíveis para uma vaga/lacuna (cumprem descanso, sem ausência nem indisponibilidade). */
  async substitutes(user: CurrentUserData, slotId: string) {
    const slot = await this.slotOrThrow(slotId);
    const roster = await this.rosterOrThrow(slot.rosterId, user);
    const users = await this.ctx.activeUsersInScope(user, {
      departmentId: roster.departmentId ?? undefined,
    });
    const out: Array<{ userId: number; fullName: string; preferred: boolean }> = [];
    for (const u of users) {
      if (u.id === slot.userId) continue;
      const w = await this.eligibility(
        roster,
        u.id,
        dateToYmd(slot.date),
        slot.startTime,
        slot.endTime,
        slot.id,
      );
      if (w.length === 0) {
        const av = await this.prisma.attAvailability.findUnique({
          where: {
            tenantId_userId_date: { tenantId: roster.tenantId, userId: u.id, date: slot.date },
          },
        });
        out.push({ userId: u.id, fullName: u.fullName, preferred: av?.kind === 'PREFERRED' });
      }
    }
    return out
      .sort(
        (a, b) => Number(b.preferred) - Number(a.preferred) || a.fullName.localeCompare(b.fullName),
      )
      .slice(0, 30);
  }

  /** Vagas de turno abertas em escalas publicadas, a que o colaborador elegível se pode candidatar. */
  async openSlots(user: CurrentUserData) {
    const tenantId = await this.ctx.tenantId();
    const settings = await this.ctx.settings(tenantId);
    const today = this.ctx.today(settings);
    const slots = await this.prisma.attRosterSlot.findMany({
      where: {
        tenantId,
        status: 'OPEN',
        date: { gte: ymdToDate(today) },
        roster: { status: 'PUBLISHED' },
      },
      include: { roster: true },
      orderBy: { date: 'asc' },
      take: 200,
    });
    const me = await this.ctx.userOrThrow(user.id);
    const out = [];
    for (const s of slots) {
      if (s.roster.departmentId && s.roster.departmentId !== me.departmentId && !isTaAdmin(user))
        continue;
      const w = await this.eligibility(
        s.roster,
        user.id,
        dateToYmd(s.date),
        s.startTime,
        s.endTime,
        s.id,
      );
      out.push({
        id: s.id,
        rosterId: s.rosterId,
        rosterName: s.roster.name,
        date: dateToYmd(s.date),
        postName: s.postName,
        startTime: s.startTime,
        endTime: s.endTime,
        eligible: w.length === 0,
        reasons: w.map(x => x.message),
      });
    }
    return out;
  }

  /** O colaborador elegível aceita a vaga; o gestor é notificado e a escala actualiza-se. */
  async claim(user: CurrentUserData, slotId: string) {
    assertCanWrite(user);
    const slot = await this.slotOrThrow(slotId);
    const roster = await this.rosterOrThrow(slot.rosterId);
    if (slot.status !== 'OPEN') throw new ConflictException('Esta vaga já foi preenchida.');
    if (roster.status !== 'PUBLISHED') throw new ConflictException('A escala não está publicada.');
    const w = await this.eligibility(
      roster,
      user.id,
      dateToYmd(slot.date),
      slot.startTime,
      slot.endTime,
      slot.id,
    );
    if (w.length)
      throw new ConflictException(
        `Não é elegível para esta vaga: ${w.map(x => x.message).join(' ')}`,
      );
    await this.ctx.assertPeriodOpen(roster.tenantId, user.id, dateToYmd(slot.date));
    // updateMany garante que duas pessoas não ficam com a mesma vaga.
    const res = await this.prisma.attRosterSlot.updateMany({
      where: { id: slotId, status: 'OPEN' },
      data: { userId: user.id, status: 'ASSIGNED' },
    });
    if (res.count === 0) throw new ConflictException('Esta vaga acabou de ser preenchida.');
    await this.materialize(roster, [{ ...slot, userId: user.id }], user.id);
    await this.audit.log(user.id, 'CLAIM_SLOT', TA_AUDIT.roster, roster.id, {
      slotId,
      date: dateToYmd(slot.date),
    });
    const managers = await this.notify.managersOf(user.id);
    await this.notify.notify(
      managers.length ? managers : await this.notify.hrUserIds(),
      'Vaga de turno preenchida',
      `Um colaborador aceitou a vaga de ${dateToYmd(slot.date)} (${slot.postName}).`,
      { slotId },
    );
    return { ok: true };
  }

  // ─── Publicação e versões ───────────────────────────────────────────────────

  async publish(user: CurrentUserData, id: string, dto: PublishRosterDto) {
    assertCanWrite(user);
    if (dto.force && !isTaAdmin(user))
      throw new ForbiddenException('Só o RH pode publicar com violações ou descobertos.');
    const roster = await this.rosterOrThrow(id, user);
    this.assertDraft(roster);
    const settings = await this.ctx.settings();
    const slots = await this.prisma.attRosterSlot.findMany({ where: { rosterId: id } });
    const users = await this.ctx.usersByIds(
      slots.map(s => s.userId).filter((v): v is number => !!v),
    );
    const cells = await this.coverageOf(roster, slots);
    const violations = await this.violationsOf(settings, roster, slots, users);
    const warnings: string[] = [];
    const red = cells.filter(c => c.state === 'RED').length;
    if (red) warnings.push(`${red} posto(s)/turno(s) descoberto(s).`);
    if (violations.length)
      warnings.push(`${violations.length} violação(ões) das regras de descanso/horas.`);
    if (warnings.length && !dto.force) {
      throw new ConflictException(
        `Não é possível publicar: ${warnings.join(' ')} Corrija a escala ou peça ao RH para forçar.`,
      );
    }
    const assigned = slots.filter(s => s.userId);
    for (const uid of new Set(assigned.map(s => s.userId)))
      await this.ctx.assertCanManageUser(user, uid);
    for (const s of assigned)
      await this.ctx.assertPeriodOpen(roster.tenantId, s.userId, dateToYmd(s.date));

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.attRosterVersion.upsert({
        where: { rosterId_version: { rosterId: id, version: roster.version } },
        update: {},
        create: {
          tenantId: roster.tenantId,
          rosterId: id,
          version: roster.version,
          publishedById: user.id,
          snapshot: slots.map(s => ({
            ...s,
            date: dateToYmd(s.date),
          })),
        },
      }),
      this.prisma.attRoster.update({
        where: { id },
        data: { status: 'PUBLISHED', publishedAt: now, publishedById: user.id },
      }),
    ]);
    const made = await this.materialize(roster, assigned, user.id);
    await this.audit.log(user.id, 'PUBLISH', TA_AUDIT.roster, id, {
      version: roster.version,
      slots: slots.length,
      assigned: assigned.length,
      forced: !!dto.force,
      warnings,
    });
    await this.notify.notify(
      [...new Set(assigned.map(s => s.userId))],
      'Escala publicada',
      `Foi publicada a escala «${roster.name}» (${dateToYmd(roster.startDate)} a ${dateToYmd(roster.endDate)}).`,
      { rosterId: id },
    );
    return { published: true, version: roster.version, shifts: made, warnings };
  }

  /** Reabre uma escala publicada como nova versão em rascunho (as anteriores ficam no histórico). */
  async revise(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const roster = await this.rosterOrThrow(id, user);
    if (roster.status !== 'PUBLISHED')
      throw new ConflictException('Só uma escala publicada pode ser revista.');
    const row = await this.prisma.attRoster.update({
      where: { id },
      data: { status: 'DRAFT', version: roster.version + 1 },
    });
    await this.audit.log(user.id, 'REVISE', TA_AUDIT.roster, id, { newVersion: row.version });
    return row;
  }

  async versions(user: CurrentUserData, id: string) {
    await this.rosterOrThrow(id, user);
    const rows = await this.prisma.attRosterVersion.findMany({
      where: { rosterId: id },
      orderBy: { version: 'desc' },
    });
    const users = await this.ctx.usersByIds(
      rows.map(r => r.publishedById).filter((v): v is number => !!v),
    );
    return rows.map(r => ({
      id: r.id,
      version: r.version,
      publishedAt: r.publishedAt,
      publishedByName: r.publishedById ? (users.get(r.publishedById)?.fullName ?? null) : null,
      slots: Array.isArray(r.snapshot) ? r.snapshot.length : 0,
    }));
  }

  // ─── KPIs ───────────────────────────────────────────────────────────────────

  async kpis(user: CurrentUserData, id: string) {
    const roster = await this.rosterOrThrow(id, user);
    const slots = await this.prisma.attRosterSlot.findMany({ where: { rosterId: id } });
    const cells = await this.coverageOf(roster, slots);
    const summary = this.summarize(cells);
    const users = await this.ctx.usersByIds(
      slots.map(s => s.userId).filter((v): v is number => !!v),
    );
    const per = new Map<
      number,
      { userId: number; fullName: string; nights: number; weekends: number; total: number }
    >();
    for (const s of slots.filter(s => s.userId)) {
      const u = per.get(s.userId) ?? {
        userId: s.userId,
        fullName: users.get(s.userId)?.fullName ?? `#${s.userId}`,
        nights: 0,
        weekends: 0,
        total: 0,
      };
      u.total++;
      if (kindFor(s.startTime) === 'NIGHT') u.nights++;
      if ([0, 6].includes(weekdayOf(dateToYmd(s.date)))) u.weekends++;
      per.set(u.userId, u);
    }
    const loads = [...per.values()].map(p => p.nights * 2 + p.weekends * 2 + p.total);
    const mean = loads.length ? loads.reduce((a, b) => a + b, 0) / loads.length : 0;
    const sd = loads.length
      ? Math.sqrt(loads.reduce((a, b) => a + (b - mean) ** 2, 0) / loads.length)
      : 0;
    const equityIndex = mean > 0 ? Math.max(0, Math.round((1 - sd / mean) * 100)) : 100;
    // Horas extra geradas por falta de cobertura: detectadas no departamento durante a escala.
    const deptUsers = roster.departmentId
      ? (
          await this.prisma.user.findMany({
            where: { departmentId: roster.departmentId },
            select: { id: true },
          })
        ).map(u => u.id)
      : null;
    const ot = await this.prisma.attOvertimeRequest.aggregate({
      where: {
        tenantId: roster.tenantId,
        origin: 'DETECTED',
        status: { in: ['PENDING', 'PENDING_HR', 'APPROVED'] },
        date: { gte: roster.startDate, lte: roster.endDate },
        ...(deptUsers ? { userId: { in: deptUsers } } : {}),
      },
      _sum: { minutes: true },
    });
    return {
      coverageRate: summary.coverageRate,
      uncovered: summary.red,
      overtimeMinutes: ot._sum.minutes ?? 0,
      equityIndex,
      distribution: [...per.values()].sort((a, b) => b.total - a.total),
    };
  }

  // ─── Disponibilidade e preferências ─────────────────────────────────────────

  async getAvailability(user: CurrentUserData, q: AvailabilityQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const target = q.userId ?? user.id;
    await this.ctx.assertCanAccessUser(user, target);
    const from = (q.from ?? this.ctx.today(await this.ctx.settings(tenantId))).slice(0, 10);
    const to = (q.to ?? addDays(from, 30)).slice(0, 10);
    const rows = await this.prisma.attAvailability.findMany({
      where: { tenantId, userId: target, date: { gte: ymdToDate(from), lte: ymdToDate(to) } },
      orderBy: { date: 'asc' },
    });
    return rows.map(r => ({ ...r, date: dateToYmd(r.date) }));
  }

  async setAvailability(user: CurrentUserData, dto: SetAvailabilityDto) {
    assertCanWrite(user);
    const tenantId = await this.ctx.tenantId();
    for (const it of dto.items) {
      const date = ymdToDate(it.date.slice(0, 10));
      if (it.kind === 'AVAILABLE') {
        await this.prisma.attAvailability.deleteMany({
          where: { tenantId, userId: user.id, date },
        });
        continue;
      }
      await this.prisma.attAvailability.upsert({
        where: { tenantId_userId_date: { tenantId, userId: user.id, date } },
        update: { kind: it.kind, note: it.note },
        create: { tenantId, userId: user.id, date, kind: it.kind, note: it.note },
      });
    }
    return { ok: true, saved: dto.items.length };
  }

  // ─── Internos ───────────────────────────────────────────────────────────────

  /** Peso de equidade: noites e fins-de-semana pesam mais. */
  private weight(date: Ymd, start: string): number {
    return 1 + (kindFor(start) === 'NIGHT' ? 2 : 0) + ([0, 6].includes(weekdayOf(date)) ? 2 : 0);
  }

  /** Motivos pelos quais o colaborador NÃO pode fazer o slot (lista vazia = elegível). */
  private async eligibility(
    roster: AttRoster,
    userId: number,
    date: Ymd,
    start: string,
    end: string,
    ignoreSlotId?: string,
    extraDays: ShiftDay[] = [],
  ): Promise<ShiftViolation[]> {
    const settings = await this.ctx.settings(roster.tenantId);
    const out: ShiftViolation[] = [];
    const abs = await this.absences.absencesFor([userId], date, date);
    if (abs.length)
      out.push({ date, rule: 'MIN_REST', message: 'Tem uma ausência aprovada nesse dia.' });
    const av = await this.prisma.attAvailability.findUnique({
      where: { tenantId_userId_date: { tenantId: roster.tenantId, userId, date: ymdToDate(date) } },
    });
    if (av?.kind === 'UNAVAILABLE')
      out.push({ date, rule: 'MIN_REST', message: 'Marcou-se como indisponível nesse dia.' });

    const padFrom = ymdToDate(addDays(date, -8));
    const padTo = ymdToDate(addDays(date, 8));
    const [shifts, slots, templates] = await Promise.all([
      this.prisma.attShiftAssignment.findMany({
        where: {
          tenantId: roster.tenantId,
          userId,
          status: { not: 'CANCELLED' },
          date: { gte: padFrom, lte: padTo },
        },
      }),
      this.prisma.attRosterSlot.findMany({
        where: {
          tenantId: roster.tenantId,
          userId,
          date: { gte: padFrom, lte: padTo },
          roster: { status: { not: 'ARCHIVED' } },
          ...(ignoreSlotId ? { id: { not: ignoreSlotId } } : {}),
        },
      }),
      this.prisma.attShiftTemplate.findMany({ where: { tenantId: roster.tenantId } }),
    ]);
    const tplBy = new Map(templates.map(t => [t.id, t]));
    // Um turno publicado (de outra origem) no mesmo dia impede o slot.
    const sameDayShift = shifts.find(
      s => dateToYmd(s.date) === date && s.templateId && s.source !== 'ROSTER',
    );
    if (sameDayShift)
      out.push({ date, rule: 'MIN_REST', message: 'Já tem um turno atribuído nesse dia.' });
    const sameDaySlot = slots.find(s => dateToYmd(s.date) === date);
    if (sameDaySlot)
      out.push({ date, rule: 'MIN_REST', message: 'Já está noutro posto nesse dia.' });

    const days: ShiftDay[] = [
      ...shifts
        .filter(s => s.templateId && s.source !== 'ROSTER')
        .map(s => {
          const t = tplBy.get(s.templateId);
          return {
            date: dateToYmd(s.date),
            start: t?.startTime ?? null,
            end: t?.endTime ?? null,
            breakMinutes: t?.breakMinutes ?? 0,
            kind: t?.kind ?? null,
          };
        }),
      ...slots.map(slotToDay),
      ...extraDays,
      { date, start, end, breakMinutes: 0, kind: kindFor(start) },
    ];
    const rule = validateShiftDays(days, {
      minRestMinutes: settings.minRestBetweenShiftsMin,
      maxConsecutiveDays: settings.maxConsecutiveDays,
      weeklyMaxMinutes: settings.weeklyNormalMinutes,
    }).filter(v => Math.abs(diffDays(v.date, date)) <= 7);
    return [...out, ...rule];
  }

  /** Violações das regras para todos os colaboradores da escala. */
  private async violationsOf(
    settings: TaSettings,
    roster: AttRoster,
    slots: AttRosterSlot[],
    users: Map<number, { fullName: string }>,
  ) {
    const byUser = new Map<number, AttRosterSlot[]>();
    for (const s of slots) if (s.userId) byUser.set(s.userId, [...(byUser.get(s.userId) ?? []), s]);
    const out: Array<ShiftViolation & { userId: number; fullName: string }> = [];
    for (const [userId, list] of byUser) {
      const v = validateShiftDays(list.map(slotToDay), {
        minRestMinutes: settings.minRestBetweenShiftsMin,
        maxConsecutiveDays: settings.maxConsecutiveDays,
        weeklyMaxMinutes: settings.weeklyNormalMinutes,
      });
      for (const x of v)
        out.push({ ...x, userId, fullName: users.get(userId)?.fullName ?? `#${userId}` });
    }
    void roster;
    return out;
  }

  /** Cobertura por regra/dia: verde (coberto), amarelo (abaixo do ideal), vermelho (descoberto). */
  private async coverageOf(roster: AttRoster, slots: AttRosterSlot[]): Promise<CoverageCell[]> {
    const rules = await this.prisma.attCoverageRule.findMany({
      where: {
        tenantId: roster.tenantId,
        active: true,
        ...(roster.departmentId
          ? { OR: [{ departmentId: roster.departmentId }, { departmentId: null }] }
          : {}),
      },
    });
    const from = dateToYmd(roster.startDate);
    const to = dateToYmd(roster.endDate);
    const cells: CoverageCell[] = [];
    for (const rule of rules) {
      for (const date of eachDay(from, to)) {
        if (!rule.weekdays.includes(weekdayOf(date))) continue;
        const rs = hhmmToMin(rule.startTime);
        const re = rs + spanMinutes(rule.startTime, rule.endTime);
        const matching = slots.filter(s => {
          if (dateToYmd(s.date) !== date || s.postName !== rule.postName) return false;
          const ss = hhmmToMin(s.startTime);
          return overlapMinutes(ss, ss + spanMinutes(s.startTime, s.endTime), rs, re) > 0;
        });
        const assigned = matching.filter(s => s.userId).length;
        const open = matching.length - assigned;
        let state: CoverageState = 'GREEN';
        if (assigned < rule.minPeople) state = 'RED';
        else if (rule.idealPeople && assigned < rule.idealPeople) state = 'YELLOW';
        else if (rule.maxPeople && assigned > rule.maxPeople) state = 'OVER';
        cells.push({
          date,
          ruleId: rule.id,
          postName: rule.postName,
          startTime: rule.startTime,
          endTime: rule.endTime,
          required: rule.minPeople,
          ideal: rule.idealPeople,
          assigned,
          open,
          state,
        });
      }
    }
    return cells.sort(
      (a, b) => a.date.localeCompare(b.date) || a.postName.localeCompare(b.postName),
    );
  }

  private summarize(cells: CoverageCell[]) {
    const red = cells.filter(c => c.state === 'RED').length;
    const yellow = cells.filter(c => c.state === 'YELLOW').length;
    const green = cells.filter(c => c.state === 'GREEN' || c.state === 'OVER').length;
    return {
      total: cells.length,
      red,
      yellow,
      green,
      coverageRate: cells.length
        ? Math.round(((cells.length - red) / cells.length) * 1000) / 10
        : 100,
    };
  }

  /**
   * Publicar uma escala cria/actualiza os turnos (AttShiftAssignment, origem ROSTER) de cada
   * colaborador — assim o apuramento (8.2) e «Os meus turnos» passam a vê-los.
   */
  private async materialize(
    roster: AttRoster,
    slots: Array<
      Pick<AttRosterSlot, 'date' | 'startTime' | 'endTime' | 'shiftTemplateId' | 'userId'>
    >,
    actorId: number,
  ): Promise<number> {
    let n = 0;
    for (const s of slots) {
      if (!s.userId) continue;
      const templateId =
        s.shiftTemplateId ?? (await this.templateFor(roster.tenantId, s.startTime, s.endTime));
      await this.prisma.attShiftAssignment.upsert({
        where: {
          tenantId_userId_date: { tenantId: roster.tenantId, userId: s.userId, date: s.date },
        },
        update: {
          templateId,
          status: 'PUBLISHED',
          source: 'ROSTER',
          publishedAt: new Date(),
          createdById: actorId,
        },
        create: {
          tenantId: roster.tenantId,
          userId: s.userId,
          date: s.date,
          templateId,
          status: 'PUBLISHED',
          source: 'ROSTER',
          publishedAt: new Date(),
          createdById: actorId,
        },
      });
      n++;
    }
    return n;
  }

  /** Modelo de turno com estas horas (cria um automático se ainda não existir). */
  private async templateFor(tenantId: string, start: string, end: string): Promise<string> {
    const found = await this.prisma.attShiftTemplate.findFirst({
      where: { tenantId, startTime: start, endTime: end, active: true },
    });
    if (found) return found.id;
    const created = await this.prisma.attShiftTemplate.create({
      data: {
        tenantId,
        name: `Escala ${start}–${end}`,
        kind: kindFor(start),
        startTime: start,
        endTime: end,
        crossesMidnight: crossesMidnight(start, end),
      },
    });
    return created.id;
  }

  private assertRule(dto: CoverageRuleDto): void {
    if (dto.startTime === dto.endTime)
      throw new BadRequestException('A faixa horária não pode começar e acabar à mesma hora.');
    if (dto.idealPeople && dto.idealPeople < dto.minPeople)
      throw new BadRequestException('O ideal não pode ser inferior ao mínimo.');
    if (dto.maxPeople && dto.maxPeople < dto.minPeople)
      throw new BadRequestException('O máximo não pode ser inferior ao mínimo.');
  }

  private assertRange(from: Ymd, to: Ymd): void {
    if (!isYmd(from) || !isYmd(to) || to < from)
      throw new BadRequestException('Intervalo de datas inválido.');
    if (diffDays(from, to) + 1 > MAX_ROSTER_DAYS)
      throw new BadRequestException(`A escala não pode exceder ${MAX_ROSTER_DAYS} dias.`);
  }

  private assertSlot(roster: AttRoster, s: SlotInputDto): void {
    const d = s.date.slice(0, 10);
    if (!isYmd(d) || d < dateToYmd(roster.startDate) || d > dateToYmd(roster.endDate)) {
      throw new BadRequestException(`A data ${d} está fora do período da escala.`);
    }
    if (s.startTime === s.endTime)
      throw new BadRequestException('O turno não pode começar e acabar à mesma hora.');
  }

  private assertDraft(r: AttRoster): void {
    if (r.status !== 'DRAFT')
      throw new ConflictException(
        'Só é possível alterar uma escala em rascunho (reveja a publicada para criar nova versão).',
      );
  }

  /**
   * Carrega a escala. Com `user`, aplica o âmbito: ADMIN/RH/auditor vêem todas; a chefia só as que
   * criou ou as dos departamentos que chefia/gere directamente (regra 14: por método).
   */
  private async rosterOrThrow(id: string, user?: CurrentUserData): Promise<AttRoster> {
    const tenantId = await this.ctx.tenantId();
    const r = await this.prisma.attRoster.findFirst({ where: { id, tenantId } });
    if (!r) throw new NotFoundException('Escala não encontrada.');
    if (user) await this.assertRosterAccess(user, r);
    return r;
  }

  private async managedDepartmentIds(user: CurrentUserData): Promise<number[]> {
    const rows = await this.prisma.department.findMany({
      where: { OR: [{ headId: user.id }, { directManagerId: user.id }] },
      select: { id: true },
    });
    return rows.map(d => d.id);
  }

  private async assertRosterAccess(user: CurrentUserData, roster: AttRoster): Promise<void> {
    if (isTaAdmin(user) || roleNameOf(user) === 'AUDITOR') return;
    if (roster.createdById === user.id) return;
    if (
      roster.departmentId &&
      (await this.managedDepartmentIds(user)).includes(roster.departmentId)
    )
      return;
    throw new ForbiddenException('Sem acesso a esta escala.');
  }

  /** Departamento indicado tem de ser do âmbito da chefia; sem departamento só ADMIN/RH. */
  private async assertDepartmentScope(
    user: CurrentUserData,
    departmentId: number | null | undefined,
  ): Promise<void> {
    if (isTaAdmin(user)) return;
    if (departmentId && (await this.managedDepartmentIds(user)).includes(departmentId)) return;
    throw new ForbiddenException(
      departmentId
        ? 'Só pode gerir escalas e regras dos departamentos que chefia.'
        : 'Só o RH pode gerir regras e escalas sem departamento.',
    );
  }

  private async slotOrThrow(id: string): Promise<AttRosterSlot> {
    const tenantId = await this.ctx.tenantId();
    const s = await this.prisma.attRosterSlot.findFirst({ where: { id, tenantId } });
    if (!s) throw new NotFoundException('Posto/turno não encontrado.');
    return s;
  }
}
