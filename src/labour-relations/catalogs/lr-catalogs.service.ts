// src/labour-relations/catalogs/lr-catalogs.service.ts
// Catálogos de infrações e sanções por tenant. Nada é fixo no código (regra legal configurável);
// desativar em vez de apagar, para não quebrar casos que já os referenciam.
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { LrInfractionType, LrSanctionType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { LrSettingsService } from '../settings/lr-settings.service';
import { LrAuditService } from '../lr-audit.service';
import { LR_AUDIT } from '../lr.constants';
import {
  CreateInfractionTypeDto,
  CreateSanctionTypeDto,
  UpdateInfractionTypeDto,
  UpdateSanctionTypeDto,
} from './lr-catalogs.dto';

@Injectable()
export class LrCatalogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LrSettingsService,
    private readonly audit: LrAuditService,
  ) {}

  // ── Infrações ──
  async listInfractions(includeInactive = false): Promise<LrInfractionType[]> {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.read.lrInfractionType.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createInfraction(user: CurrentUserData, dto: CreateInfractionTypeDto) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.guardUnique(() =>
      this.prisma.lrInfractionType.create({ data: { ...dto, tenantId } }),
    );
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.INFRACTION_TYPE, row.id, { code: row.code });
    return row;
  }

  async updateInfraction(user: CurrentUserData, id: string, dto: UpdateInfractionTypeDto) {
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.lrInfractionType.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Tipo de infração não encontrado.');
    const row = await this.guardUnique(() =>
      this.prisma.lrInfractionType.update({ where: { id }, data: dto }),
    );
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.INFRACTION_TYPE, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  // ── Sanções ──
  async listSanctions(includeInactive = false): Promise<LrSanctionType[]> {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.read.lrSanctionType.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createSanction(user: CurrentUserData, dto: CreateSanctionTypeDto) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.guardUnique(() =>
      this.prisma.lrSanctionType.create({ data: { ...dto, tenantId } }),
    );
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.SANCTION_TYPE, row.id, { code: row.code });
    return row;
  }

  async updateSanction(user: CurrentUserData, id: string, dto: UpdateSanctionTypeDto) {
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.lrSanctionType.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Tipo de sanção não encontrado.');
    const row = await this.guardUnique(() =>
      this.prisma.lrSanctionType.update({ where: { id }, data: dto }),
    );
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.SANCTION_TYPE, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  private async guardUnique<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Já existe um registo com esse código.');
      }
      throw e;
    }
  }
}
