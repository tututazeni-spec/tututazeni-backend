// src/administration/adm.controllers.ts
// Controllers do módulo 20 (prefixo /administration/<submódulo>). Regra 14: cada método declara
// os seus @Roles e os serviços aplicam o nível (Super Admin) e o isolamento por empresa.
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Role } from '../auth/enums/role.enum';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AnyAuthenticated } from '../common/decorators/authz.decorators';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUserData } from '../common/types/current-user';
import {
  ADM_LOOKUP_ROLES,
  ADM_MANAGE_ROLES,
  ADM_PLATFORM_ROLES,
  ADM_READ_ROLES,
  transferThrottleLimit,
} from './adm.constants';
import {
  CompanyStatusDto,
  CreateCityDto,
  CreateCompanyDto,
  CreateCountryDto,
  CreateCustomFieldDto,
  CreateFormDto,
  CreateOrgUnitDto,
  CreateProvinceDto,
  CreateReleaseDto,
  CreateTemplateDto,
  ExportDto,
  FacilityDto,
  FeatureFlagDto,
  ImportValidateDto,
  ModuleActivationDto,
  PageQueryDto,
  PreviewTemplateDto,
  RenderTemplatePdfDto,
  SetCustomValuesDto,
  SettingValueDto,
  SubmitFormDto,
  UpdateCompanyDto,
  UpdateCustomFieldDto,
  UpdateFormDto,
  UpdateOrgUnitDto,
  UpdateReleaseDto,
  UpdateTemplateDto,
} from './adm.dto';
import { AdmContextService } from './adm-context.service';
import { AdmCompaniesService } from './companies/adm-companies.service';
import { AdmCustomFieldsService } from './custom-fields/adm-custom-fields.service';
import { AdmDashboardService } from './dashboard/adm-dashboard.service';
import { AdmDataTransferService, BinaryFile } from './data-transfer/adm-data-transfer.service';
import { AdmFormsService } from './forms/adm-forms.service';
import { AdmLocationsService } from './locations/adm-locations.service';
import { AdmMonitoringService } from './monitoring/adm-monitoring.service';
import { AdmOrgUnitsService } from './org-units/adm-org-units.service';
import { AdmReleasesService } from './releases/adm-releases.service';
import { AdmSettingsService } from './settings/adm-settings.service';
import { AdmTemplatesService } from './templates/adm-templates.service';

const send = (res: Response, f: BinaryFile) => {
  res.set({
    'Content-Type': f.mime,
    'Content-Disposition': `attachment; filename="${f.filename}"`,
  });
  return new StreamableFile(f.buffer);
};

@ApiTags('Administração — Painel')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/dashboard')
export class AdmDashboardController {
  constructor(private readonly svc: AdmDashboardService) {}
  @Get()
  @Roles(...ADM_READ_ROLES)
  @ApiOperation({ summary: 'Painel de administração (agregados)' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.svc.overview(user);
  }
}

@ApiTags('Administração — Empresas (20.1)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/companies')
export class AdmCompaniesController {
  constructor(private readonly svc: AdmCompaniesService) {}
  @Get() @Roles(...ADM_READ_ROLES) list(
    @CurrentUser() u: CurrentUserData,
    @Query() q: PageQueryDto,
  ) {
    return this.svc.list(u, q.search);
  }
  @Get(':id') @Roles(...ADM_READ_ROLES) get(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.get(u, id);
  }
  @Post()
  @Roles(...ADM_PLATFORM_ROLES)
  @ApiOperation({ summary: 'Criar empresa (Super Admin)' })
  create(@CurrentUser() u: CurrentUserData, @Body() dto: CreateCompanyDto) {
    return this.svc.create(u, dto);
  }
  @Patch(':id') @Roles(...ADM_MANAGE_ROLES) update(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateCompanyDto,
  ) {
    return this.svc.update(u, id, dto);
  }
  @Post(':id/status')
  @Roles(...ADM_PLATFORM_ROLES)
  @ApiOperation({ summary: 'Ativar, suspender ou encerrar (Super Admin)' })
  status(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CompanyStatusDto,
  ) {
    return this.svc.setStatus(u, id, dto);
  }
}

@ApiTags('Administração — Unidades organizacionais (20.3)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/org-units')
export class AdmOrgUnitsController {
  constructor(private readonly svc: AdmOrgUnitsService) {}
  @Get() @Roles(...ADM_LOOKUP_ROLES) list(@Query('inactive') inactive?: string) {
    return this.svc.list(inactive === 'true');
  }
  @Get('tree') @Roles(...ADM_LOOKUP_ROLES) tree(@Query('inactive') inactive?: string) {
    return this.svc.tree(inactive === 'true');
  }
  @Post() @Roles(...ADM_MANAGE_ROLES) create(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: CreateOrgUnitDto,
  ) {
    return this.svc.create(u, dto);
  }
  @Patch(':id') @Roles(...ADM_MANAGE_ROLES) update(
    @CurrentUser() u: CurrentUserData,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrgUnitDto,
  ) {
    return this.svc.update(u, id, dto);
  }
  @Post(':id/deactivate')
  @Roles(...ADM_MANAGE_ROLES)
  deactivate(
    @CurrentUser() u: CurrentUserData,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { moveToUnitId?: number },
  ) {
    return this.svc.deactivate(u, id, body?.moveToUnitId);
  }
  @Post(':id/activate') @Roles(...ADM_MANAGE_ROLES) activate(
    @CurrentUser() u: CurrentUserData,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.svc.activate(u, id);
  }
}

@ApiTags('Administração — Localizações (20.4)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/locations')
export class AdmLocationsController {
  constructor(private readonly svc: AdmLocationsService) {}
  @Get('countries') @Roles(...ADM_LOOKUP_ROLES) countries(@Query('bloc') bloc?: string) {
    return this.svc.countries(bloc);
  }
  @Get('countries/:id/provinces') @Roles(...ADM_LOOKUP_ROLES) provinces(@Param('id') id: string) {
    return this.svc.provinces(id);
  }
  @Get('provinces/:id/cities') @Roles(...ADM_LOOKUP_ROLES) cities(@Param('id') id: string) {
    return this.svc.cities(id);
  }
  @Post('countries') @Roles(...ADM_PLATFORM_ROLES) createCountry(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: CreateCountryDto,
  ) {
    return this.svc.createCountry(u, dto);
  }
  @Post('provinces') @Roles(...ADM_PLATFORM_ROLES) createProvince(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: CreateProvinceDto,
  ) {
    return this.svc.createProvince(u, dto);
  }
  @Post('cities') @Roles(...ADM_PLATFORM_ROLES) createCity(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: CreateCityDto,
  ) {
    return this.svc.createCity(u, dto);
  }
  @Get('facilities') @Roles(...ADM_LOOKUP_ROLES) facilities(@Query('inactive') inactive?: string) {
    return this.svc.facilities(inactive === 'true');
  }
  @Post('facilities') @Roles(...ADM_MANAGE_ROLES) createFacility(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: FacilityDto,
  ) {
    return this.svc.createFacility(u, dto);
  }
  @Patch('facilities/:id') @Roles(...ADM_MANAGE_ROLES) updateFacility(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: Partial<FacilityDto>,
  ) {
    return this.svc.updateFacility(u, id, dto);
  }
}

@ApiTags('Administração — Configurações globais (20.5)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/global-settings')
export class AdmGlobalSettingsController {
  constructor(
    private readonly svc: AdmSettingsService,
    private readonly ctx: AdmContextService,
  ) {}
  @Get()
  @Roles(...ADM_PLATFORM_ROLES)
  list(@CurrentUser() u: CurrentUserData) {
    this.ctx.assertSuperAdmin(u);
    return this.svc.listGlobal();
  }
  @Put(':key')
  @Roles(...ADM_PLATFORM_ROLES)
  set(@CurrentUser() u: CurrentUserData, @Param('key') key: string, @Body() dto: SettingValueDto) {
    return this.svc.setGlobal(u, key, dto.value);
  }
  @Delete(':key')
  @Roles(...ADM_PLATFORM_ROLES)
  @ApiOperation({ summary: 'Repor o valor por defeito' })
  reset(@CurrentUser() u: CurrentUserData, @Param('key') key: string) {
    return this.svc.resetGlobal(u, key);
  }
}

@ApiTags('Administração — Configurações por módulo (20.6)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/module-settings')
export class AdmModuleSettingsController {
  constructor(private readonly svc: AdmSettingsService) {}
  @Get() @Roles(...ADM_READ_ROLES) list() {
    return this.svc.listModules();
  }
  @Put('activation')
  @Roles(...ADM_MANAGE_ROLES)
  @ApiOperation({ summary: 'Ligar/desligar módulo (mantém os dados)' })
  activation(@CurrentUser() u: CurrentUserData, @Body() dto: ModuleActivationDto) {
    return this.svc.setActivation(u, dto.subject, dto.enabled);
  }
  @Get(':module') @Roles(...ADM_READ_ROLES) get(@Param('module') m: string) {
    return this.svc.getModule(m);
  }
  @Put(':module/:key') @Roles(...ADM_MANAGE_ROLES) set(
    @CurrentUser() u: CurrentUserData,
    @Param('module') m: string,
    @Param('key') k: string,
    @Body() dto: SettingValueDto,
  ) {
    return this.svc.setModule(u, m, k, dto.value);
  }
  @Delete(':module/:key') @Roles(...ADM_MANAGE_ROLES) reset(
    @CurrentUser() u: CurrentUserData,
    @Param('module') m: string,
    @Param('key') k: string,
  ) {
    return this.svc.resetModule(u, m, k);
  }
}

@ApiTags('Administração — Formulários (20.7)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/forms')
export class AdmFormsController {
  constructor(private readonly svc: AdmFormsService) {}
  @Get() @Roles(...ADM_MANAGE_ROLES) list(
    @Query('status') status?: string,
    @Query('module') module?: string,
  ) {
    return this.svc.list(status, module);
  }
  @Get('published')
  @Roles(...ADM_LOOKUP_ROLES)
  @ApiOperation({ summary: 'Formulários publicados (para o FormRenderer)' })
  published(@Query('module') module?: string) {
    return this.svc.published(module);
  }
  @Get(':id') @Roles(...ADM_LOOKUP_ROLES) get(
    @Param('id') id: string,
    @CurrentUser() u: CurrentUserData,
  ) {
    const manage = (ADM_MANAGE_ROLES as readonly string[]).includes(u.role?.name ?? '');
    return this.svc.get(id, !manage);
  }
  @Get(':id/submissions') @Roles(...ADM_MANAGE_ROLES) submissions(
    @Param('id') id: string,
    @Query() q: PageQueryDto,
  ) {
    return this.svc.submissions(id, q.page, q.limit);
  }
  @Post() @Roles(...ADM_MANAGE_ROLES) create(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: CreateFormDto,
  ) {
    return this.svc.create(u, dto);
  }
  @Patch(':id') @Roles(...ADM_MANAGE_ROLES) update(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateFormDto,
  ) {
    return this.svc.update(u, id, dto);
  }
  @Post(':id/publish') @Roles(...ADM_MANAGE_ROLES) publish(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.publish(u, id);
  }
  @Post(':id/versions') @Roles(...ADM_MANAGE_ROLES) newVersion(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.newVersion(u, id);
  }
  @Post(':id/archive') @Roles(...ADM_MANAGE_ROLES) archive(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.archive(u, id);
  }
  @Delete(':id') @Roles(...ADM_MANAGE_ROLES) remove(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.remove(u, id);
  }
  @Post(':id/submissions')
  @Roles(...ADM_LOOKUP_ROLES)
  @ApiOperation({ summary: 'Submeter respostas (validadas no servidor)' })
  submit(@CurrentUser() u: CurrentUserData, @Param('id') id: string, @Body() dto: SubmitFormDto) {
    return this.svc.submit(u, id, dto.answers);
  }
}

@ApiTags('Administração — Campos personalizados (20.8)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/custom-fields')
export class AdmCustomFieldsController {
  constructor(private readonly svc: AdmCustomFieldsService) {}
  @Get() @Roles(...ADM_MANAGE_ROLES) list(
    @Query('entity') entity?: string,
    @Query('inactive') inactive?: string,
  ) {
    return this.svc.list(entity, inactive === 'true');
  }
  @Post() @Roles(...ADM_MANAGE_ROLES) create(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: CreateCustomFieldDto,
  ) {
    return this.svc.create(u, dto);
  }
  @Patch(':id') @Roles(...ADM_MANAGE_ROLES) update(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateCustomFieldDto,
  ) {
    return this.svc.update(u, id, dto);
  }
  @Get('values/:entity/:entityId')
  @Roles(...ADM_LOOKUP_ROLES)
  values(
    @CurrentUser() u: CurrentUserData,
    @Param('entity') entity: string,
    @Param('entityId') entityId: string,
  ) {
    const manage = (ADM_MANAGE_ROLES as readonly string[]).includes(u.role?.name ?? '');
    // Sensíveis: só quem gere. Um colaborador só lê os seus próprios campos não sensíveis.
    if (!manage && !(entity === 'USER' && entityId === String(u.id)))
      return { fields: [] as never[] };
    return this.svc.getValues(entity, entityId, manage);
  }
  @Put('values/:entity/:entityId')
  @Roles(...ADM_MANAGE_ROLES)
  setValues(
    @CurrentUser() u: CurrentUserData,
    @Param('entity') entity: string,
    @Param('entityId') entityId: string,
    @Body() dto: SetCustomValuesDto,
  ) {
    return this.svc.setValues(u, entity, entityId, dto.values);
  }
}

@ApiTags('Administração — Modelos (20.9)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/templates')
export class AdmTemplatesController {
  constructor(private readonly svc: AdmTemplatesService) {}
  @Get() @Roles(...ADM_MANAGE_ROLES) list(
    @Query('kind') kind?: string,
    @Query('locale') locale?: string,
  ) {
    return this.svc.list(kind, locale);
  }
  @Get('variables') @Roles(...ADM_MANAGE_ROLES) variables() {
    return this.svc.variables();
  }
  @Post('preview') @Roles(...ADM_MANAGE_ROLES) preview(
    @Body() dto: PreviewTemplateDto & { locale?: string },
  ) {
    return this.svc.preview(dto.body ?? '', dto.locale ?? 'pt');
  }
  @Get(':id') @Roles(...ADM_MANAGE_ROLES) get(@Param('id') id: string) {
    return this.svc.get(id);
  }
  @Post() @Roles(...ADM_MANAGE_ROLES) create(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: CreateTemplateDto,
  ) {
    return this.svc.create(u, dto);
  }
  @Post(':id/duplicate') @Roles(...ADM_MANAGE_ROLES) duplicate(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.duplicate(u, id);
  }
  @Patch(':id') @Roles(...ADM_MANAGE_ROLES) update(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.svc.update(u, id, dto);
  }
  @Post(':id/preview') @Roles(...ADM_MANAGE_ROLES) previewSaved(
    @Param('id') id: string,
    @Body() dto: PreviewTemplateDto,
  ) {
    return this.svc.previewSaved(id, dto.body);
  }
  /** PDF com dados de exemplo (pré-visualização; certificados levam QR). */
  @Get(':id/pdf') @Roles(...ADM_MANAGE_ROLES) async pdfSample(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return send(res, await this.svc.renderPdf(u, id));
  }
  /** PDF com valores reais das variáveis permitidas. */
  @Post(':id/pdf') @Roles(...ADM_MANAGE_ROLES) async pdf(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RenderTemplatePdfDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return send(res, await this.svc.renderPdf(u, id, dto.values));
  }
  @Post(':id/versions/:version/restore') @Roles(...ADM_MANAGE_ROLES) restore(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.svc.restore(u, id, version);
  }
}

@ApiTags('Administração — Importação e exportação (20.10)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Throttle({ default: { limit: transferThrottleLimit(), ttl: 60000 } })
@Controller('administration/data-transfer')
export class AdmDataTransferController {
  constructor(private readonly svc: AdmDataTransferService) {}
  @Get('jobs') @Roles(...ADM_MANAGE_ROLES) list(@Query() q: PageQueryDto) {
    return this.svc.list(q.page, q.limit);
  }
  @Get('jobs/:id') @Roles(...ADM_MANAGE_ROLES) get(@Param('id') id: string) {
    return this.svc.get(id);
  }
  @Get('jobs/:id/errors') @Roles(...ADM_MANAGE_ROLES) async errors(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return send(res, await this.svc.errorsReport(id));
  }
  @Get('template/:entity') @Roles(...ADM_MANAGE_ROLES) async template(
    @Param('entity') entity: string,
    @Query('format') format: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return send(res, await this.svc.template(entity, format === 'XLSX' ? 'XLSX' : 'CSV'));
  }
  @Post('import/validate')
  @Roles(...ADM_MANAGE_ROLES)
  @ApiOperation({ summary: 'Validar ficheiro SEM gravar' })
  validate(@CurrentUser() u: CurrentUserData, @Body() dto: ImportValidateDto) {
    return this.svc.validate(u, dto);
  }
  @Post('jobs/:id/confirm')
  @Roles(...ADM_MANAGE_ROLES)
  @ApiOperation({ summary: 'Confirmar e processar em segundo plano' })
  confirm(@CurrentUser() u: CurrentUserData, @Param('id') id: string) {
    return this.svc.confirm(u, id);
  }
  @Get('export')
  @Roles(...ADM_MANAGE_ROLES)
  @ApiOperation({ summary: 'Exportar (dados pessoais ficam no Audit Trail)' })
  async export(
    @CurrentUser() u: CurrentUserData,
    @Query() dto: ExportDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return send(res, await this.svc.export(u, dto));
  }
}

@ApiTags('Administração — Versões (20.11)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/releases')
export class AdmReleasesController {
  constructor(
    private readonly svc: AdmReleasesService,
    private readonly ctx: AdmContextService,
  ) {}
  @Get() @Roles(...ADM_PLATFORM_ROLES) list(@CurrentUser() u: CurrentUserData) {
    this.ctx.assertSuperAdmin(u);
    return this.svc.list();
  }
  @Post() @Roles(...ADM_PLATFORM_ROLES) create(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: CreateReleaseDto,
  ) {
    return this.svc.create(u, dto);
  }
  @Get('flags') @Roles(...ADM_PLATFORM_ROLES) flags(@CurrentUser() u: CurrentUserData) {
    this.ctx.assertSuperAdmin(u);
    return this.svc.flags();
  }
  @Put('flags') @Roles(...ADM_PLATFORM_ROLES) setFlag(
    @CurrentUser() u: CurrentUserData,
    @Body() dto: FeatureFlagDto,
  ) {
    return this.svc.setFlag(u, dto);
  }
  @Delete('flags/:id') @Roles(...ADM_PLATFORM_ROLES) removeFlag(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.removeFlag(u, id);
  }
  @Patch(':id') @Roles(...ADM_PLATFORM_ROLES) update(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateReleaseDto,
  ) {
    return this.svc.update(u, id, dto);
  }
  @Post(':id/publish') @Roles(...ADM_PLATFORM_ROLES) publish(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.publish(u, id);
  }
  @Post(':id/revert') @Roles(...ADM_PLATFORM_ROLES) revert(
    @CurrentUser() u: CurrentUserData,
    @Param('id') id: string,
  ) {
    return this.svc.revert(u, id);
  }
}

/** Endpoint público da app móvel (§20.11): sem sessão, sem dados pessoais. */
@ApiTags('Administração — Versão da app')
@Controller('app')
export class AdmAppVersionController {
  constructor(private readonly svc: AdmReleasesService) {}
  @Public()
  @Get('version-check')
  @ApiOperation({ summary: 'Versão atual, mínima exigida e manutenção' })
  check(@Query('version') version?: string) {
    return this.svc.versionCheck(version);
  }

  /** Flags ligadas para a empresa do utilizador (frontend e app móvel): { data: { chave: boolean } }. */
  @ApiBearerAuth()
  @AnyAuthenticated() // só chaves e estado, sem dados pessoais; âmbito = a empresa do utilizador
  @Get('feature-flags')
  @ApiOperation({ summary: 'Feature flags avaliadas para a empresa do utilizador' })
  async flags() {
    return { data: await this.svc.enabledFlags() };
  }
}

@ApiTags('Administração — Monitorização (20.12)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('administration/monitoring')
export class AdmMonitoringController {
  constructor(
    private readonly svc: AdmMonitoringService,
    private readonly ctx: AdmContextService,
  ) {}
  @Get() @Roles(Role.ADMIN) overview(
    @CurrentUser() u: CurrentUserData,
    @Query('fresh') fresh?: string,
  ) {
    this.ctx.assertSuperAdmin(u);
    return this.svc.overview(fresh === 'true');
  }
}
