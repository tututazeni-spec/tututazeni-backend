// src/health-safety/safety-policies/hs-emergency.service.ts
// Planos de emergência (política do tipo EMERGENCY_PLAN): brigadas, pontos de encontro, contactos
// e simulacros. Cada simulacro cria um Evento (módulo Eventos) onde ficam as inscrições e as
// presenças — aqui só se guarda a ligação e o resultado do exercício.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { HsDrillStatus, HsPolicyKind, HsPolicyStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { EventsService } from '../../events/events.service';
import { HsAccessService, HsProfile } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT } from '../hs.constants';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  AddBrigadeMemberDto,
  CompleteDrillDto,
  CreateAssemblyPointDto,
  CreateEmergencyContactDto,
  ScheduleDrillDto,
  UpdateAssemblyPointDto,
} from './hs-emergency.dto';

/** Uma brigada completa tem, no mínimo, coordenação, incêndio, primeiros socorros e evacuação. (puro) */
export function missingBrigadeRoles(roles: readonly string[]): string[] {
  return ['COORDINATOR', 'FIRE', 'FIRST_AID', 'EVACUATION'].filter(r => !roles.includes(r));
}

@Injectable()
export class HsEmergencyService {
  private readonly logger = new Logger(HsEmergencyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly events: EventsService,
  ) {}

  private canSeeAll(p: HsProfile): boolean {
    return p.isAdmin || p.isTechnician || p.isReader || p.isCommittee;
  }

  private async plan(tenantId: string, planId: string) {
    const plan = await this.prisma.hsSafetyPolicy.findFirst({
      where: { id: planId, tenantId, kind: HsPolicyKind.EMERGENCY_PLAN },
    });
    if (!plan) throw new NotFoundException('Plano de emergência não encontrado.');
    return plan;
  }

  /** Quem gere escreve; os restantes só leem planos publicados. */
  private async planForRead(user: CurrentUserData, planId: string) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const plan = await this.plan(tenantId, planId);
    if (!this.canSeeAll(p) && plan.status !== HsPolicyStatus.PUBLISHED) {
      throw new ForbiddenException('Este plano ainda não está publicado.');
    }
    return { plan, tenantId, p };
  }

  private async planForWrite(user: CurrentUserData, planId: string) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const plan = await this.plan(tenantId, planId);
    return { plan, tenantId };
  }

  // ─── Visão geral ───────────────────────────────────────────────────────────

  async overview(user: CurrentUserData, planId: string) {
    const { plan, p } = await this.planForRead(user, planId);
    const [brigade, points, contacts, drills] = await Promise.all([
      this.prisma.hsBrigadeMember.findMany({
        where: { planId },
        orderBy: [{ role: 'asc' }, { isDeputy: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.hsAssemblyPoint.findMany({
        where: { planId, isActive: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.hsEmergencyContact.findMany({
        where: { planId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.hsEmergencyDrill.findMany({
        where: { planId },
        orderBy: { plannedAt: 'desc' },
        take: 20,
      }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: brigade.map(b => b.userId) } },
      select: { id: true, fullName: true },
    });
    const names = new Map(users.map(u => [u.id, u.fullName]));
    const roles = brigade.filter(b => !b.isDeputy).map(b => b.role);
    return {
      planId: plan.id,
      canManage: p.isAdmin || p.isTechnician,
      brigade: brigade.map(b => ({
        id: b.id,
        userId: b.userId,
        fullName: names.get(b.userId) ?? '—',
        role: b.role,
        isDeputy: b.isDeputy,
      })),
      missingRoles: missingBrigadeRoles(roles),
      points,
      contacts,
      drills,
    };
  }

  // ─── Brigada ───────────────────────────────────────────────────────────────

  async addMember(user: CurrentUserData, planId: string, dto: AddBrigadeMemberDto) {
    const { tenantId } = await this.planForWrite(user, planId);
    const target = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      select: { id: true, active: true, accountStatus: true },
    });
    if (
      !target ||
      !target.active ||
      ['INACTIVE', 'SUSPENDED', 'BLOCKED'].includes(target.accountStatus)
    ) {
      throw new BadRequestException('Colaborador inexistente ou inativo.');
    }
    const exists = await this.prisma.hsBrigadeMember.findUnique({
      where: { planId_userId_role: { planId, userId: dto.userId, role: dto.role } },
    });
    if (exists) throw new BadRequestException('O colaborador já tem esta função na brigada.');
    const row = await this.prisma.hsBrigadeMember.create({
      data: {
        tenantId,
        planId,
        userId: dto.userId,
        role: dto.role,
        isDeputy: dto.isDeputy ?? false,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'ADD_BRIGADE_MEMBER', HS_AUDIT.POLICY, planId, {
      memberId: row.id,
      role: row.role,
    });
    return row;
  }

  async removeMember(user: CurrentUserData, memberId: string) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsBrigadeMember.findFirst({
      where: { id: memberId, tenantId },
    });
    if (!found) throw new NotFoundException('Elemento da brigada não encontrado.');
    await this.prisma.hsBrigadeMember.delete({ where: { id: memberId } });
    await this.audit.log(user.id, 'REMOVE_BRIGADE_MEMBER', HS_AUDIT.POLICY, found.planId, {
      memberId,
    });
    return { removed: true };
  }

  // ─── Pontos de encontro ────────────────────────────────────────────────────

  async createPoint(user: CurrentUserData, planId: string, dto: CreateAssemblyPointDto) {
    const { tenantId } = await this.planForWrite(user, planId);
    const row = await this.prisma.hsAssemblyPoint.create({ data: { tenantId, planId, ...dto } });
    await this.audit.log(user.id, 'CREATE_ASSEMBLY_POINT', HS_AUDIT.POLICY, planId, {
      pointId: row.id,
    });
    return row;
  }

  async updatePoint(user: CurrentUserData, pointId: string, dto: UpdateAssemblyPointDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsAssemblyPoint.findFirst({ where: { id: pointId, tenantId } });
    if (!found) throw new NotFoundException('Ponto de encontro não encontrado.');
    const row = await this.prisma.hsAssemblyPoint.update({ where: { id: pointId }, data: dto });
    await this.audit.log(user.id, 'UPDATE_ASSEMBLY_POINT', HS_AUDIT.POLICY, found.planId, {
      pointId,
      changed: Object.keys(dto),
    });
    return row;
  }

  // ─── Contactos de emergência ───────────────────────────────────────────────

  async createContact(user: CurrentUserData, planId: string, dto: CreateEmergencyContactDto) {
    const { tenantId } = await this.planForWrite(user, planId);
    const count = await this.prisma.hsEmergencyContact.count({ where: { planId } });
    const row = await this.prisma.hsEmergencyContact.create({
      data: { tenantId, planId, ...dto, sortOrder: count },
    });
    await this.audit.log(user.id, 'CREATE_EMERGENCY_CONTACT', HS_AUDIT.POLICY, planId, {
      contactId: row.id,
    });
    return row;
  }

  async removeContact(user: CurrentUserData, contactId: string) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsEmergencyContact.findFirst({
      where: { id: contactId, tenantId },
    });
    if (!found) throw new NotFoundException('Contacto não encontrado.');
    await this.prisma.hsEmergencyContact.delete({ where: { id: contactId } });
    await this.audit.log(user.id, 'REMOVE_EMERGENCY_CONTACT', HS_AUDIT.POLICY, found.planId, {
      contactId,
    });
    return { removed: true };
  }

  // ─── Simulacros (ligados a Eventos) ────────────────────────────────────────

  async listDrills(user: CurrentUserData) {
    const p = await this.access.profile(user);
    if (!this.canSeeAll(p)) throw new ForbiddenException('Sem acesso aos simulacros.');
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.hsEmergencyDrill.findMany({
      where: { tenantId },
      orderBy: { plannedAt: 'desc' },
      take: 50,
    });
  }

  async scheduleDrill(user: CurrentUserData, planId: string, dto: ScheduleDrillDto) {
    const { plan, tenantId } = await this.planForWrite(user, planId);
    if (plan.status !== HsPolicyStatus.PUBLISHED) {
      throw new BadRequestException('Só se agendam simulacros de planos publicados.');
    }
    if (dto.plannedAt.getTime() < Date.now() - 60_000) {
      throw new BadRequestException('A data do simulacro já passou.');
    }
    const durationMin = dto.durationMin ?? 60;
    const endAt = new Date(dto.plannedAt.getTime() + durationMin * 60_000);
    const event = await this.events.create(user.id, {
      title: `Simulacro: ${dto.title}`,
      description: dto.scenario,
      type: 'CORPORATE',
      category: 'Saúde e Segurança',
      modalidade: 'PRESENCIAL',
      startAt: dto.plannedAt.toISOString(),
      endAt: endAt.toISOString(),
      location: dto.location,
      maxCapacity: 5000,
      waitlistEnabled: false,
      checkinEnabled: true,
      certificateEnabled: false,
      evaluationEnabled: false,
      mandatory: dto.departmentId !== undefined,
      departmentId: dto.departmentId,
    });
    try {
      await this.events.publish(event.id);
      const brigade = await this.prisma.hsBrigadeMember.findMany({
        where: { planId },
        select: { userId: true },
      });
      const ids = [...new Set(brigade.map(b => b.userId))];
      if (ids.length) await this.events.addParticipants(event.id, ids);
    } catch (err: unknown) {
      // Sem evento publicado o simulacro não tem presenças: desfaz o rascunho em vez de deixar lixo.
      await this.events.remove(event.id).catch((): undefined => undefined);
      throw err;
    }
    const row = await this.prisma.hsEmergencyDrill.create({
      data: {
        tenantId,
        planId,
        title: dto.title,
        scenario: dto.scenario,
        location: dto.location,
        plannedAt: dto.plannedAt,
        durationMin,
        eventId: event.id,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'SCHEDULE_DRILL', HS_AUDIT.POLICY, planId, {
      drillId: row.id,
      eventId: event.id,
    });
    return row;
  }

  private async drill(tenantId: string, id: string) {
    const d = await this.prisma.hsEmergencyDrill.findFirst({ where: { id, tenantId } });
    if (!d) throw new NotFoundException('Simulacro não encontrado.');
    return d;
  }

  async completeDrill(user: CurrentUserData, id: string, dto: CompleteDrillDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const d = await this.drill(tenantId, id);
    if (d.status !== HsDrillStatus.PLANNED) {
      throw new BadRequestException('Este simulacro já foi encerrado.');
    }
    let expected: number | null = null;
    let present = dto.presentCount ?? null;
    if (d.eventId !== null) {
      const parts = await this.prisma.eventParticipant.findMany({
        where: { eventId: d.eventId, status: { notIn: ['CANCELLED', 'REJECTED'] } },
        select: { status: true },
      });
      expected = parts.length;
      if (present === null) present = parts.filter(x => x.status === 'PRESENT').length;
    }
    const row = await this.prisma.hsEmergencyDrill.update({
      where: { id },
      data: {
        status: HsDrillStatus.DONE,
        performedAt: new Date(),
        evacuationSeconds: dto.evacuationSeconds,
        expectedCount: expected,
        presentCount: present,
        observations: dto.observations,
      },
    });
    await this.audit.log(user.id, 'COMPLETE_DRILL', HS_AUDIT.POLICY, d.planId, { drillId: id });
    return row;
  }

  async cancelDrill(user: CurrentUserData, id: string) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const d = await this.drill(tenantId, id);
    if (d.status !== HsDrillStatus.PLANNED) {
      throw new BadRequestException('Só se cancelam simulacros planeados.');
    }
    if (d.eventId !== null) {
      await this.events.cancel(d.eventId).catch((e: unknown) => {
        this.logger.warn(`Cancelar o evento ${d.eventId} do simulacro ${id} falhou: ${String(e)}`);
      });
    }
    const row = await this.prisma.hsEmergencyDrill.update({
      where: { id },
      data: { status: HsDrillStatus.CANCELLED },
    });
    await this.audit.log(user.id, 'CANCEL_DRILL', HS_AUDIT.POLICY, d.planId, { drillId: id });
    return row;
  }
}
