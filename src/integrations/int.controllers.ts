// src/integrations/int.controllers.ts
// Controllers do módulo 19 (prefixo /integrations/<submódulo>). Regra 14: cada método declara os
// seus @Roles; os serviços aplicam isolamento por empresa e regras de negócio (ex.: dupla aprovação).
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Role } from '../auth/enums/role.enum';
import { AnyAuthenticated } from '../common/decorators/authz.decorators';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUserData } from '../common/types/current-user';
import { IntApiUsageService } from './api-management/int-api-usage.service';
import { IntApiService } from './api-management/int-api.service';
import { IntBankService } from './bank/int-bank.service';
import { IntBiService } from './bi/int-bi.service';
import { IntBiometricService } from './biometric/int-biometric.service';
import { IntCalendarService } from './calendar/int-calendar.service';
import { IntConnectorsService } from './connectors/int-connectors.service';
import { IntDashboardService } from './dashboard/int-dashboard.service';
import { IntEmailService } from './email/int-email.service';
import { IntFinanceService } from './finance/int-finance.service';
import { INT_ADMIN_ROLES, INT_APPROVE_ROLES, INT_HR_ROLES, INT_READ_ROLES } from './int.constants';
import {
  BatchQueryDto,
  BiQueryDto,
  ConnectorListQueryDto,
  CreateBatchDto,
  CreateConnectorDto,
  CreateDeviceDto,
  CreateFeedDto,
  CreateSyncJobDto,
  ImportReturnDto,
  IngestEventsDto,
  LmsResultsDto,
  MappingDto,
  MappingQueryDto,
  PageQueryDto,
  PostingsQueryDto,
  ResolveErrorDto,
  RetryJobDto,
  SuppressionDto,
  SyncJobsQueryDto,
  TestSendDto,
  UnmatchedQueryDto,
  UpdateConnectorDto,
  UpdateDeviceDto,
  UsageQueryDto,
  UserMapDto,
  UserMapQueryDto,
  XapiStatementsDto,
} from './int.dto';
import { IntLmsService } from './lms/int-lms.service';
import { IntSyncService } from './sync/int-sync.service';

const SENSITIVE_BI_ROLES: readonly string[] = [Role.ADMIN, Role.RH, Role.DIRECTOR];
export const canSeeSensitiveBi = (u: CurrentUserData): boolean =>
  SENSITIVE_BI_ROLES.includes(u.role?.name ?? '');

@ApiTags('Integrações — Painel')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/dashboard')
export class IntDashboardController {
  constructor(private readonly svc: IntDashboardService) {}
  @Get()
  @Roles(...INT_READ_ROLES)
  @ApiOperation({ summary: 'Painel de integrações (agregados)' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.svc.overview(INT_HR_ROLES.includes(user.role?.name as Role));
  }
}

@ApiTags('Integrações — API Management (19.1)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/api')
export class IntApiController {
  constructor(
    private readonly svc: IntApiService,
    private readonly usage: IntApiUsageService,
  ) {}
  @Get('overview')
  @Roles(...INT_READ_ROLES)
  overview() {
    return this.svc.overview();
  }
  @Get('usage')
  @Roles(...INT_READ_ROLES)
  stats(@Query() q: UsageQueryDto) {
    return this.usage.stats(q.days ?? 7);
  }
  @Get('docs')
  @Roles(...INT_READ_ROLES)
  docs() {
    return this.svc.docs();
  }
  @Post('deliveries/:id/resend')
  @Roles(...INT_ADMIN_ROLES)
  @HttpCode(200)
  @ApiOperation({ summary: 'Reenviar manualmente uma entrega de webhook' })
  resend(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.resend(user.id, id);
  }
}

@ApiTags('Integrações — Conectores (19.4)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/connectors')
export class IntConnectorsController {
  constructor(private readonly svc: IntConnectorsService) {}
  @Get('catalog')
  @Roles(...INT_READ_ROLES)
  catalog() {
    return this.svc.catalog();
  }
  @Get('instances')
  @Roles(...INT_READ_ROLES)
  list(@Query() q: ConnectorListQueryDto) {
    return this.svc.list(q.category);
  }
  @Get('instances/:id')
  @Roles(...INT_READ_ROLES)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(id);
  }
  @Post('instances')
  @Roles(...INT_ADMIN_ROLES)
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateConnectorDto) {
    return this.svc.create(user.id, dto);
  }
  @Patch('instances/:id')
  @Roles(...INT_ADMIN_ROLES)
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateConnectorDto,
  ) {
    return this.svc.update(user.id, id, dto);
  }
  @Post('instances/:id/test')
  @Roles(...INT_ADMIN_ROLES)
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.test(user.id, id);
  }
  @Post('instances/:id/activate')
  @Roles(...INT_ADMIN_ROLES)
  @HttpCode(200)
  activate(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.activate(user.id, id);
  }
  @Post('instances/:id/deactivate')
  @Roles(...INT_ADMIN_ROLES)
  @HttpCode(200)
  deactivate(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deactivate(user.id, id);
  }
  @Delete('instances/:id')
  @Roles(...INT_ADMIN_ROLES)
  remove(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(user.id, id);
  }
}

@ApiTags('Integrações — Sincronização (19.12)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/sync')
export class IntSyncController {
  constructor(private readonly svc: IntSyncService) {}
  @Get('jobs')
  @Roles(...INT_READ_ROLES)
  jobs(@Query() q: SyncJobsQueryDto) {
    return this.svc.list(q);
  }
  @Get('jobs/:id')
  @Roles(...INT_READ_ROLES)
  job(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detail(id);
  }
  @Post('jobs')
  @Roles(...INT_ADMIN_ROLES)
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateSyncJobDto) {
    return this.svc.createAndRun(user.id, dto);
  }
  @Post('jobs/:id/retry')
  @Roles(...INT_ADMIN_ROLES)
  @HttpCode(200)
  retry(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RetryJobDto,
  ) {
    return this.svc.retry(user.id, id, dto.onlyFailed === true);
  }
  @Get('errors')
  @Roles(...INT_READ_ROLES)
  errors(
    @Query('jobId') jobId?: string,
    @Query('resolved') resolved?: string,
    @Query() page?: PageQueryDto,
  ) {
    return this.svc.errors(
      jobId,
      resolved === undefined ? undefined : resolved === 'true',
      page?.page,
      page?.limit,
    );
  }
  @Patch('errors/:id')
  @Roles(...INT_ADMIN_ROLES)
  resolve(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveErrorDto,
  ) {
    return this.svc.resolveError(user.id, id, dto.resolved !== false);
  }
  @Get('mappings')
  @Roles(...INT_READ_ROLES)
  mappings(@Query() q: MappingQueryDto) {
    return this.svc.mappings(q);
  }
  @Put('mappings')
  @Roles(...INT_HR_ROLES)
  upsertMapping(@CurrentUser() user: CurrentUserData, @Body() dto: MappingDto) {
    return this.svc.upsertMapping(user.id, dto);
  }
  @Delete('mappings/:id')
  @Roles(...INT_HR_ROLES)
  deleteMapping(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteMapping(user.id, id);
  }
}

@ApiTags('Integrações — Financeira (19.5)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/finance')
export class IntFinanceController {
  constructor(private readonly svc: IntFinanceService) {}
  @Get('runs')
  @Roles(...INT_HR_ROLES)
  runs(@Query('connectorId') connectorId?: string) {
    return this.svc.runs(connectorId);
  }
  @Get('postings')
  @Roles(...INT_HR_ROLES)
  preview(@Query() q: PostingsQueryDto) {
    return this.svc.preview(q.payrollRunId, q.connectorId);
  }
  @Get('postings/export')
  @Roles(...INT_HR_ROLES)
  export(@CurrentUser() user: CurrentUserData, @Query() q: PostingsQueryDto) {
    return this.svc.exportFile(user.id, q.payrollRunId, q.connectorId);
  }
  @Post('postings/send')
  @Roles(...INT_HR_ROLES)
  @HttpCode(200)
  send(@CurrentUser() user: CurrentUserData, @Body() q: PostingsQueryDto) {
    return this.svc.send(user.id, q.payrollRunId, q.connectorId);
  }
  @Get('mapping/:connectorId')
  @Roles(...INT_HR_ROLES)
  sheet(@Param('connectorId', ParseUUIDPipe) connectorId: string) {
    return this.svc.mappingSheet(connectorId);
  }
}

@ApiTags('Integrações — Bancária (19.6)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/bank')
export class IntBankController {
  constructor(private readonly svc: IntBankService) {}
  @Get('batches')
  @Roles(...INT_HR_ROLES)
  list(@Query() q: BatchQueryDto) {
    return this.svc.list(q);
  }
  @Get('batches/:id')
  @Roles(...INT_HR_ROLES)
  detail(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detail(user.id, id);
  }
  @Post('batches')
  @Roles(...INT_HR_ROLES)
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateBatchDto) {
    return this.svc.create(user.id, dto);
  }
  @Delete('batches/:id')
  @Roles(...INT_HR_ROLES)
  discard(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.discard(user.id, id);
  }
  @Post('batches/:id/approve')
  @Roles(...INT_APPROVE_ROLES)
  @HttpCode(200)
  approve(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.approve(user.id, id);
  }
  @Post('batches/:id/generate-file')
  @Roles(...INT_APPROVE_ROLES)
  @HttpCode(200)
  file(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.generateFile(user.id, id);
  }
  @Post('batches/:id/send')
  @Roles(...INT_APPROVE_ROLES)
  @HttpCode(200)
  send(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.send(user.id, id);
  }
  @Post('batches/:id/import-return')
  @Roles(...INT_APPROVE_ROLES)
  @HttpCode(200)
  importReturn(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ImportReturnDto,
  ) {
    return this.svc.importReturn(user.id, id, dto);
  }
}

@ApiTags('Integrações — E-mail (19.7)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/email')
export class IntEmailController {
  constructor(private readonly svc: IntEmailService) {}
  @Get('summary')
  @Roles(...INT_READ_ROLES)
  summary() {
    return this.svc.summary();
  }
  @Get('history')
  @Roles(...INT_READ_ROLES)
  history(@Query() q: PageQueryDto) {
    return this.svc.history(q);
  }
  @Post('providers/:id/test-send')
  @Roles(...INT_ADMIN_ROLES)
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  testSend(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TestSendDto,
  ) {
    return this.svc.testSend(user.id, id, dto.to);
  }
  @Get('suppressions')
  @Roles(...INT_READ_ROLES)
  suppressions(@Query() q: PageQueryDto) {
    return this.svc.suppressions(q);
  }
  @Post('suppressions')
  @Roles(...INT_ADMIN_ROLES)
  suppress(@CurrentUser() user: CurrentUserData, @Body() dto: SuppressionDto) {
    return this.svc.suppress(user.id, dto);
  }
  @Delete('suppressions/:id')
  @Roles(...INT_ADMIN_ROLES)
  unsuppress(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.unsuppress(user.id, id);
  }
}

@ApiTags('Integrações — Calendário (19.8)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/calendar')
export class IntCalendarController {
  constructor(private readonly svc: IntCalendarService) {}
  @Get('summary')
  @Roles(...INT_READ_ROLES)
  summary() {
    return this.svc.summary();
  }
  // Cada pessoa só gere os seus próprios feeds (o serviço filtra por userId).
  @Get('feeds')
  @AnyAuthenticated()
  feeds(@CurrentUser() user: CurrentUserData) {
    return this.svc.myFeeds(user.id);
  }
  @Post('feeds')
  @AnyAuthenticated()
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateFeedDto) {
    return this.svc.createFeed(
      user.id,
      user.role?.name,
      dto.scope === 'COMPANY' ? 'COMPANY' : 'MINE',
    );
  }
  @Delete('feeds/:id')
  @AnyAuthenticated()
  revoke(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.revokeFeed(user.id, id);
  }
}

/** Feed ICS: o token no URL é a credencial (subscrição por Google/Outlook/Apple não envia sessão). */
@ApiTags('Integrações — Calendário (19.8)')
@Controller('integrations/calendar/ics')
export class IntCalendarPublicController {
  constructor(private readonly svc: IntCalendarService) {}
  @Public()
  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  @Header('Cache-Control', 'private, max-age=300')
  ics(@Param('token') token: string) {
    return this.svc.render(token);
  }
}

@ApiTags('Integrações — LMS (19.9)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/lms')
export class IntLmsController {
  constructor(private readonly svc: IntLmsService) {}
  @Get('summary')
  @Roles(...INT_READ_ROLES)
  summary() {
    return this.svc.summary();
  }
  @Get('results')
  @Roles(...INT_READ_ROLES)
  results(@Query() q: PageQueryDto, @Query('unmatchedOnly') unmatched?: string) {
    return this.svc.results({ ...q, unmatchedOnly: unmatched === 'true' });
  }
  @Get('unmapped')
  @Roles(...INT_READ_ROLES)
  unmapped() {
    return this.svc.unmapped();
  }
  @Get('courses')
  @Roles(...INT_READ_ROLES)
  courses(@Query('search') search?: string) {
    return this.svc.catalogCourses(search);
  }
  @Post('results')
  @Roles(...INT_HR_ROLES)
  @HttpCode(200)
  ingest(@CurrentUser() user: CurrentUserData, @Body() dto: LmsResultsDto) {
    return this.svc.ingest(user.id, dto);
  }
  @Post('xapi')
  @Roles(...INT_HR_ROLES)
  @HttpCode(200)
  xapi(@CurrentUser() user: CurrentUserData, @Body() dto: XapiStatementsDto) {
    return this.svc.ingestXapi(user.id, dto);
  }
  @Post('reapply')
  @Roles(...INT_HR_ROLES)
  @HttpCode(200)
  reapply(@CurrentUser() user: CurrentUserData) {
    return this.svc.reapply(user.id);
  }
}

@ApiTags('Integrações — BI (19.10)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/bi')
export class IntBiController {
  constructor(private readonly svc: IntBiService) {}
  @Get('datasets')
  @Roles(...INT_READ_ROLES)
  catalog(@CurrentUser() user: CurrentUserData) {
    return this.svc.catalog(canSeeSensitiveBi(user));
  }
  @Get('datasets/:code')
  @Roles(...INT_READ_ROLES)
  async read(
    @CurrentUser() user: CurrentUserData,
    @Param('code') code: string,
    @Query() q: BiQueryDto,
  ) {
    return this.svc.read(code, q, user.id, canSeeSensitiveBi(user), 'UI');
  }
}

@ApiTags('Integrações — Biometria (19.11)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('integrations/biometric')
export class IntBiometricController {
  constructor(private readonly svc: IntBiometricService) {}
  @Get('summary')
  @Roles(...INT_READ_ROLES)
  summary() {
    return this.svc.summary();
  }
  @Get('devices')
  @Roles(...INT_READ_ROLES)
  devices() {
    return this.svc.devices();
  }
  @Post('devices')
  @Roles(...INT_HR_ROLES)
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateDeviceDto) {
    return this.svc.createDevice(user.id, dto);
  }
  @Patch('devices/:id')
  @Roles(...INT_HR_ROLES)
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeviceDto,
  ) {
    return this.svc.updateDevice(user.id, id, dto);
  }
  @Post('devices/:id/rotate-token')
  @Roles(...INT_HR_ROLES)
  @HttpCode(200)
  rotate(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.rotateToken(user.id, id);
  }
  @Delete('devices/:id')
  @Roles(...INT_HR_ROLES)
  remove(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeDevice(user.id, id);
  }
  @Get('user-map')
  @Roles(...INT_READ_ROLES)
  maps(@Query() q: UserMapQueryDto) {
    return this.svc.userMaps(q);
  }
  @Put('user-map')
  @Roles(...INT_HR_ROLES)
  upsertMap(@CurrentUser() user: CurrentUserData, @Body() dto: UserMapDto) {
    return this.svc.upsertMap(user.id, dto);
  }
  @Delete('user-map/:id')
  @Roles(...INT_HR_ROLES)
  deleteMap(@CurrentUser() user: CurrentUserData, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteMap(user.id, id);
  }
  @Get('unmatched')
  @Roles(...INT_READ_ROLES)
  unmatched(@Query() q: UnmatchedQueryDto) {
    return this.svc.unmatched(q);
  }
  @Get('events')
  @Roles(...INT_READ_ROLES)
  events(@Query() q: UnmatchedQueryDto) {
    return this.svc.rawEvents(q);
  }
}

/** Receção das marcações: autenticada pelo token do dispositivo (cabeçalho X-Device-Token). */
@ApiTags('Integrações — Biometria (19.11)')
@Controller('integrations/biometric')
export class IntBiometricIngestController {
  constructor(private readonly svc: IntBiometricService) {}
  @Public()
  @Post('ingest')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Receber marcações de um relógio (token do dispositivo)' })
  ingest(
    @Headers('x-device-token') token: string | undefined,
    @Body() dto: IngestEventsDto,
    @Req() req: Request,
    @Res({ passthrough: true }) _res: Response,
  ) {
    const secure =
      req.secure ||
      String(req.headers['x-forwarded-proto'] ?? '')
        .split(',')[0]
        .trim() === 'https';
    return this.svc.ingest(token, dto, secure);
  }
}
