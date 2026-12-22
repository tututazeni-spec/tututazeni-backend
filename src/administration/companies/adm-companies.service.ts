// src/administration/companies/adm-companies.service.ts
// 20.1 Gestão de empresas — estende TenantConfig (não existe modelo «Company»). Não se elimina
// empresa: só suspende/encerra. `tenantId` nunca é editável. Super Admin vê e gere todas;
// o admin de uma empresa só vê e edita a sua.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { runAsSystem } from '../../common/rls/rls-context';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ADM_AUDIT } from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { AdmContextService } from '../adm-context.service';
import { CompanyStatusDto, CreateCompanyDto, UpdateCompanyDto } from '../adm.dto';
import { createsCycle } from '../lib/hierarchy';

const SELECT = {
  id: true,
  tenantCode: true,
  tenantName: true,
  plan: true,
  isActive: true,
  accountStatus: true,
  parentTenantId: true,
  nif: true,
  sector: true,
  country: true,
  address: true,
  phone: true,
  contactEmail: true,
  website: true,
  logoUrl: true,
  defaultLanguage: true,
  defaultTimezone: true,
  defaultCurrency: true,
  maxUsers: true,
  trialEndsAt: true,
  contractEndDate: true,
} satisfies Prisma.TenantConfigSelect;

@Injectable()
export class AdmCompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly audit: AdmAuditService,
  ) {}

  async list(user: CurrentUserData, search?: string) {
    const own = await this.ctx.tenantId();
    const superAdmin = this.ctx.isSuperAdmin(user);
    const where: Prisma.TenantConfigWhereInput = superAdmin ? {} : { id: own };
    if (search?.trim()) {
      where.OR = [
        { tenantName: { contains: search.trim(), mode: 'insensitive' } },
        { tenantCode: { contains: search.trim(), mode: 'insensitive' } },
        { nif: { contains: search.trim() } },
      ];
    }
    const rows = await runAsSystem(() =>
      this.prisma.tenantConfig.findMany({
        where,
        select: SELECT,
        orderBy: { tenantName: 'asc' },
        take: 200,
      }),
    );
    const users = await this.prisma.read.user.count();
    return {
      data: rows.map(r => ({ ...r, isOwn: r.id === own, userCount: r.id === own ? users : null })),
      meta: { total: rows.length, superAdmin },
    };
  }

  async get(user: CurrentUserData, id: string) {
    await this.assertAccess(user, id);
    const row = await runAsSystem(() =>
      this.prisma.tenantConfig.findUnique({ where: { id }, select: SELECT }),
    );
    if (!row) throw new NotFoundException('Empresa não encontrada.');
    const children = await runAsSystem(() =>
      this.prisma.tenantConfig.findMany({
        where: { parentTenantId: id },
        select: { id: true, tenantName: true, accountStatus: true },
      }),
    );
    return { ...row, subsidiaries: children };
  }

  async create(user: CurrentUserData, dto: CreateCompanyDto) {
    this.ctx.assertSuperAdmin(user);
    if (dto.parentTenantId) await this.assertExists(dto.parentTenantId);
    await this.assertUnique(dto.tenantCode, dto.nif);
    const created = await runAsSystem(() =>
      this.prisma.tenantConfig.create({
        data: {
          tenantCode: dto.tenantCode,
          tenantName: dto.tenantName,
          nif: dto.nif,
          sector: dto.sector,
          country: dto.country,
          contactEmail: dto.contactEmail,
          parentTenantId: dto.parentTenantId,
          ...(dto.defaultTimezone ? { defaultTimezone: dto.defaultTimezone } : {}),
          ...(dto.defaultCurrency ? { defaultCurrency: dto.defaultCurrency } : {}),
          ...(dto.defaultLanguage ? { defaultLanguage: dto.defaultLanguage } : {}),
        },
        select: SELECT,
      }),
    );
    await this.audit.log(user.id, 'ADM_COMPANY_CREATE', ADM_AUDIT.COMPANY, created.id, {
      tenantCode: created.tenantCode,
    });
    return created;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateCompanyDto) {
    await this.assertAccess(user, id);
    const current = await runAsSystem(() =>
      this.prisma.tenantConfig.findUnique({ where: { id }, select: SELECT }),
    );
    if (!current) throw new NotFoundException('Empresa não encontrada.');
    if (dto.parentTenantId !== undefined) {
      this.ctx.assertSuperAdmin(user);
      await this.assertNoGroupCycle(id, dto.parentTenantId);
    }
    if (dto.nif && dto.nif !== current.nif) await this.assertUnique(undefined, dto.nif, id);
    if (dto.defaultCurrency && dto.defaultCurrency !== current.defaultCurrency) {
      // §20.1: só muda a moeda base se não existirem movimentos financeiros.
      const movements = await this.prisma.read.payslip.count();
      if (movements > 0) {
        throw new ConflictException(
          'A moeda base não pode mudar: já existem recibos de vencimento emitidos.',
        );
      }
    }
    const { parentTenantId, ...rest } = dto;
    const data: Prisma.TenantConfigUpdateInput = { ...rest };
    if (parentTenantId !== undefined) data.parentTenantId = parentTenantId || null;
    const updated = await runAsSystem(() =>
      this.prisma.tenantConfig.update({ where: { id }, data, select: SELECT }),
    );
    const changed = Object.keys(dto).filter(
      k => (dto as Record<string, unknown>)[k] !== (current as Record<string, unknown>)[k],
    );
    await this.audit.log(user.id, 'ADM_COMPANY_UPDATE', ADM_AUDIT.COMPANY, id, { changed });
    return updated;
  }

  async setStatus(user: CurrentUserData, id: string, dto: CompanyStatusDto) {
    this.ctx.assertSuperAdmin(user);
    const own = await this.ctx.tenantId();
    if (id === own && dto.status !== 'ACTIVE') {
      throw new BadRequestException(
        'Não pode suspender nem encerrar a empresa onde está a trabalhar.',
      );
    }
    const current = await runAsSystem(() =>
      this.prisma.tenantConfig.findUnique({ where: { id }, select: { accountStatus: true } }),
    );
    if (!current) throw new NotFoundException('Empresa não encontrada.');
    if (current.accountStatus === 'CLOSED' && dto.status !== 'CLOSED') {
      throw new BadRequestException('Uma empresa encerrada não pode ser reativada por aqui.');
    }
    const updated = await runAsSystem(() =>
      this.prisma.tenantConfig.update({
        where: { id },
        data: { accountStatus: dto.status, isActive: dto.status === 'ACTIVE' },
        select: SELECT,
      }),
    );
    await this.audit.log(user.id, 'ADM_COMPANY_STATUS', ADM_AUDIT.COMPANY, id, {
      from: current.accountStatus,
      to: dto.status,
      reason: dto.reason,
    });
    return updated;
  }

  private async assertAccess(user: CurrentUserData, id: string) {
    if (this.ctx.isSuperAdmin(user)) return;
    if (id !== (await this.ctx.tenantId())) {
      throw new ForbiddenException('Só pode ver e editar a sua própria empresa.');
    }
  }

  private async assertExists(id: string) {
    const c = await runAsSystem(() => this.prisma.tenantConfig.count({ where: { id } }));
    if (!c) throw new BadRequestException('A empresa-mãe indicada não existe.');
  }

  private async assertUnique(code?: string, nif?: string, ignoreId?: string) {
    const or: Prisma.TenantConfigWhereInput[] = [];
    if (code) or.push({ tenantCode: code });
    if (nif) or.push({ nif });
    if (!or.length) return;
    const dup = await runAsSystem(() =>
      this.prisma.tenantConfig.findFirst({
        where: { OR: or, ...(ignoreId ? { NOT: { id: ignoreId } } : {}) },
        select: { tenantCode: true, nif: true },
      }),
    );
    if (dup) {
      throw new ConflictException(
        dup.tenantCode === code
          ? 'Já existe uma empresa com este código.'
          : 'Já existe uma empresa com este NIF.',
      );
    }
  }

  private async assertNoGroupCycle(id: string, parentId: string) {
    if (!parentId) return;
    await this.assertExists(parentId);
    const all = await runAsSystem(() =>
      this.prisma.tenantConfig.findMany({ select: { id: true, parentTenantId: true } }),
    );
    const map = new Map(all.map(t => [t.id, t.parentTenantId]));
    if (createsCycle(id, parentId, x => map.get(x as string) ?? null)) {
      throw new BadRequestException(
        'A empresa-mãe escolhida criaria um ciclo no grupo de empresas.',
      );
    }
  }
}
