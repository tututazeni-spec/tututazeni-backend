// src/administration/locations/adm-locations.service.ts
// 20.4 Localizações — catálogo geográfico global (só Super Admin edita) + instalações por empresa.
// O catálogo é semeado de forma idempotente na 1.ª leitura (países SADC/CPLP + 21 províncias de
// Angola com a capital como cidade).
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ADM_AUDIT } from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { AdmContextService } from '../adm-context.service';
import { CreateCityDto, CreateCountryDto, CreateProvinceDto, FacilityDto } from '../adm.dto';
import { ANGOLA_PROVINCES, SEED_COUNTRIES } from '../lib/geo-seed';

@Injectable()
export class AdmLocationsService {
  private seeded: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly audit: AdmAuditService,
  ) {}

  /** Semeia o catálogo uma vez por processo; falhas não ficam em cache. */
  ensureCatalog(): Promise<void> {
    if (this.seeded === null) {
      this.seeded = this.seed().catch(err => {
        this.seeded = null;
        throw err;
      });
    }
    return this.seeded;
  }

  private async seed(): Promise<void> {
    if ((await this.prisma.admGeoCountry.count()) >= SEED_COUNTRIES.length) return;
    for (const c of SEED_COUNTRIES) {
      await this.prisma.admGeoCountry.upsert({
        where: { code: c.code },
        update: {},
        create: { code: c.code, name: c.name, bloc: c.bloc },
      });
    }
    const ao = await this.prisma.admGeoCountry.findUniqueOrThrow({ where: { code: 'AO' } });
    for (const [province, capital] of ANGOLA_PROVINCES) {
      const p = await this.prisma.admGeoProvince.upsert({
        where: { countryId_name: { countryId: ao.id, name: province } },
        update: {},
        create: { countryId: ao.id, name: province },
      });
      await this.prisma.admGeoCity.upsert({
        where: { provinceId_name: { provinceId: p.id, name: capital } },
        update: {},
        create: { provinceId: p.id, name: capital },
      });
    }
  }

  async countries(bloc?: string) {
    await this.ensureCatalog();
    return this.prisma.read.admGeoCountry.findMany({
      where: bloc ? { bloc: { contains: bloc } } : {},
      orderBy: { name: 'asc' },
    });
  }

  async provinces(countryId: string) {
    await this.ensureCatalog();
    return this.prisma.read.admGeoProvince.findMany({
      where: { countryId },
      orderBy: { name: 'asc' },
    });
  }

  async cities(provinceId: string) {
    await this.ensureCatalog();
    return this.prisma.read.admGeoCity.findMany({
      where: { provinceId },
      orderBy: { name: 'asc' },
    });
  }

  async createCountry(user: CurrentUserData, dto: CreateCountryDto) {
    this.ctx.assertSuperAdmin(user);
    if (await this.prisma.admGeoCountry.findUnique({ where: { code: dto.code } })) {
      throw new ConflictException('Já existe um país com este código.');
    }
    const c = await this.prisma.admGeoCountry.create({ data: dto });
    await this.audit.log(user.id, 'ADM_GEO_COUNTRY_CREATE', ADM_AUDIT.GEO, c.id, { code: c.code });
    return c;
  }

  async createProvince(user: CurrentUserData, dto: CreateProvinceDto) {
    this.ctx.assertSuperAdmin(user);
    if (!(await this.prisma.admGeoCountry.count({ where: { id: dto.countryId } })))
      throw new NotFoundException('País não encontrado.');
    if (await this.prisma.admGeoProvince.findUnique({ where: { countryId_name: dto } })) {
      throw new ConflictException('Esta província já existe neste país.');
    }
    const p = await this.prisma.admGeoProvince.create({ data: dto });
    await this.audit.log(user.id, 'ADM_GEO_PROVINCE_CREATE', ADM_AUDIT.GEO, p.id, { name: p.name });
    return p;
  }

  async createCity(user: CurrentUserData, dto: CreateCityDto) {
    this.ctx.assertSuperAdmin(user);
    if (!(await this.prisma.admGeoProvince.count({ where: { id: dto.provinceId } })))
      throw new NotFoundException('Província não encontrada.');
    if (await this.prisma.admGeoCity.findUnique({ where: { provinceId_name: dto } })) {
      throw new ConflictException('Esta cidade já existe nesta província.');
    }
    const c = await this.prisma.admGeoCity.create({ data: dto });
    await this.audit.log(user.id, 'ADM_GEO_CITY_CREATE', ADM_AUDIT.GEO, c.id, { name: c.name });
    return c;
  }

  // ── Instalações (por empresa) ───────────────────────────────────────────
  async facilities(includeInactive: boolean) {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.read.admFacility.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: { name: 'asc' },
    });
    const cityIds = rows.map(r => r.cityId).filter((x): x is string => !!x);
    const cities = cityIds.length
      ? await this.prisma.read.admGeoCity.findMany({
          where: { id: { in: cityIds } },
          select: {
            id: true,
            name: true,
            province: { select: { name: true, country: { select: { name: true } } } },
          },
        })
      : [];
    const byId = new Map(cities.map(c => [c.id, c]));
    return {
      data: rows.map(r => {
        const c = r.cityId ? byId.get(r.cityId) : undefined;
        return {
          ...r,
          cityName: c?.name ?? null,
          provinceName: c?.province.name ?? null,
          countryName: c?.province.country.name ?? null,
        };
      }),
      meta: { total: rows.length },
    };
  }

  async createFacility(user: CurrentUserData, dto: FacilityDto) {
    const tenantId = await this.ctx.tenantId();
    await this.assertCity(dto.cityId);
    if (
      await this.prisma.admFacility.findUnique({
        where: { tenantId_name: { tenantId, name: dto.name } },
      })
    ) {
      throw new ConflictException('Já existe uma instalação com este nome.');
    }
    const f = await this.prisma.admFacility.create({ data: { ...dto, tenantId } });
    await this.audit.log(user.id, 'ADM_FACILITY_CREATE', ADM_AUDIT.FACILITY, f.id, {
      name: f.name,
      type: f.type,
    });
    return f;
  }

  async updateFacility(user: CurrentUserData, id: string, dto: Partial<FacilityDto>) {
    const tenantId = await this.ctx.tenantId();
    const cur = await this.prisma.admFacility.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Instalação não encontrada.');
    await this.assertCity(dto.cityId);
    if (
      dto.name &&
      dto.name !== cur.name &&
      (await this.prisma.admFacility.findUnique({
        where: { tenantId_name: { tenantId, name: dto.name } },
      }))
    ) {
      throw new ConflictException('Já existe uma instalação com este nome.');
    }
    if (dto.isActive === false) {
      const inUse = await this.prisma.unit.count({ where: { facilityId: id, isActive: true } });
      if (inUse > 0) throw new ConflictException('A instalação está associada a unidades ativas.');
    }
    const f = await this.prisma.admFacility.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'ADM_FACILITY_UPDATE', ADM_AUDIT.FACILITY, id, {
      changed: Object.keys(dto),
    });
    return f;
  }

  private async assertCity(cityId?: string) {
    if (cityId && !(await this.prisma.admGeoCity.count({ where: { id: cityId } }))) {
      throw new NotFoundException('Cidade não encontrada no catálogo.');
    }
  }
}
