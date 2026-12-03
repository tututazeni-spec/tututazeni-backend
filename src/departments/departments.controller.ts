// src/departments/departments.controller.ts
import { AnyAuthenticated } from '../common/decorators/authz.decorators';
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  ParseIntPipe,
  UseGuards,
  HttpCode,
  HttpStatus,
  Header,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, Roles, CurrentUserData } from '../common/decorators';
import {
  DepartmentsService,
  UnitsService,
  PositionsService,
  CareersService,
} from './departments.service';
import { RolesPermissionsService } from '../roles-permissions/roles-permissions.service';
import {
  CreateDepartmentDto,
  UpdateDepartmentDto,
  MoveDepartmentBeforeDto,
  AssignPositionUserDto,
  DepartmentFilterDto,
  ArchiveDepartmentDto,
  TransferMemberDto,
  BulkTransferDto,
  CreateUnitDto,
  UpdateUnitDto,
  DepartmentsCreateRoleDto,
  UpdateRoleDto,
  DepartmentsCreatePermissionDto,
  CreatePositionDto,
  UpdatePositionDto,
  PositionFilterDto,
  CreateCareerPositionDto,
  EmployeeFilterDto,
  HierarchyFilterDto,
  HistoryFilterDto,
  ReportsFilterDto,
} from './departments.dto';
import { Role, AUTHENTICATED_ROLES } from '../auth/enums/role.enum';

// Módulo de departamentos: oculto na sidebar para COLABORADOR (ver
// frontend/components/Sidebar.tsx) — espelhado aqui para que o acesso directo
// à API fique igualmente bloqueado, não só escondido na UI.
const DEPARTMENTS_VIEW_ROLES = AUTHENTICATED_ROLES.filter(r => r !== Role.COLABORADOR);

// ─── DEPARTMENTS ──────────────────────────────────────────────────────────────

@ApiTags('Departments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly svc: DepartmentsService) {}

  @Get()
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({ summary: 'Listar departamentos (com filtros e paginação)' })
  findAll(@Query() filters: DepartmentFilterDto) {
    return this.svc.findAll(filters);
  }

  @Get('tree')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({ summary: 'Árvore hierárquica completa (Org Chart)' })
  getTree() {
    return this.svc.getTree();
  }

  @Get('dashboard/comparative')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Dashboard comparativo de departamentos' })
  comparativeDashboard() {
    return this.svc.getComparativeDashboard();
  }

  // Rota literal — tem de vir antes de ':id' (ver [[project_innova_route_shadowing]]).
  @Get('export')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="departamentos.csv"')
  @ApiOperation({ summary: 'Exportar lista de departamentos (filtrada) como CSV' })
  exportCsv(@Query() filters: DepartmentFilterDto) {
    return this.svc.exportCsv(filters);
  }

  // Rotas literais — têm de vir antes de ':id' (ver [[project_innova_route_shadowing]]).
  @Get('heads')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({ summary: 'Responsáveis de todos os departamentos' })
  getHeads() {
    return this.svc.getHeads();
  }

  @Get('heads/history')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({ summary: 'Histórico de alterações de responsável (todos os departamentos)' })
  getHeadsHistory() {
    return this.svc.getHeadHistory();
  }

  // Rota literal — tem de vir antes de ':id' (ver [[project_innova_route_shadowing]]).
  @Get('employees')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({
    summary: 'Colaboradores alocados aos departamentos, com filtros e indicadores',
  })
  getEmployees(@Query() filters: EmployeeFilterDto) {
    return this.svc.getEmployees(filters);
  }

  // Rota literal — tem de vir antes de ':id' (ver [[project_innova_route_shadowing]]).
  // Distinto de GET /positions (picker simples usado por outros módulos).
  @Get('positions')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({ summary: 'Catálogo de cargos & funções, com filtros e indicadores' })
  getPositionsCatalog(@Query() filters: PositionFilterDto) {
    return this.svc.getPositionsCatalog(filters);
  }

  // Rota literal — tem de vir antes de ':id' (ver [[project_innova_route_shadowing]]).
  @Get('hierarchy')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({
    summary: 'Relações de reporte — cadeia hierárquica (docs/modulo_departments.md Ponto 7)',
  })
  getHierarchy(@Query() filters: HierarchyFilterDto) {
    return this.svc.getHierarchy(filters);
  }

  // Rota literal — tem de vir antes de ':id' (ver [[project_innova_route_shadowing]]).
  @Get('history')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({
    summary: 'Histórico de alterações estruturais (docs/modulo_departments.md Ponto 8)',
  })
  getHistory(@Query() filters: HistoryFilterDto) {
    return this.svc.getHistory(filters);
  }

  // Rota literal — tem de vir antes de ':id' (ver [[project_innova_route_shadowing]]).
  @Get('reports')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Relatórios organizacionais (docs/modulo_departments.md Ponto 9)' })
  getReports(@Query() filters: ReportsFilterDto) {
    return this.svc.getReports(filters);
  }

  // Detalhe e métricas: mesmo nível de acesso que GET /departments e
  // /departments/tree (DEPARTMENTS_VIEW_ROLES). O organograma e a lista já são
  // visíveis a qualquer autenticado não-COLABORADOR; se o detalhe fosse mais
  // restrito, um LIDER/INSTRUCTOR/AUDITOR que clicasse num nó do organograma
  // levava 403. Escrita (create/update/(de)activate/transfer) continua restrita.
  @Get(':id')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({ summary: 'Detalhe do departamento (membros, sub-deptos, histórico)' })
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.svc.findOne(id);
  }

  @Get(':id/metrics')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({ summary: 'Métricas do departamento' })
  metrics(@Param('id', ParseIntPipe) id: number) {
    return this.svc.getMetrics(id);
  }

  @Get(':id/structure')
  @Roles(...DEPARTMENTS_VIEW_ROLES)
  @ApiOperation({
    summary: 'Estrutura do departamento: equipas, cargos & posições, vagas, objectivos, documentos',
  })
  structure(@Param('id', ParseIntPipe) id: number) {
    return this.svc.getStructure(id);
  }

  @Get(':id/transfer-history')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Histórico de transferências do departamento' })
  @ApiQuery({ name: 'page', required: false })
  transferHistory(@Param('id', ParseIntPipe) id: number, @Query('page') page?: string) {
    return this.svc.getTransferHistory(id, page ? parseInt(page) : 1);
  }

  @Post()
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Criar departamento' })
  create(@Body() dto: CreateDepartmentDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.create(dto, user.id);
  }

  @Put(':id')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Actualizar departamento' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDepartmentDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.svc.update(id, dto, user.id);
  }

  @Get(':id/manager-candidates')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Quem pode ser responsável directo de um colaborador do departamento' })
  managerCandidates(@Param('id', ParseIntPipe) id: number) {
    return this.svc.getManagerCandidates(id);
  }

  @Post(':id/move-before')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Colocar o departamento antes de outro na hierarquia' })
  moveBefore(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MoveDepartmentBeforeDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.svc.moveBefore(id, dto.beforeId, user.id);
  }

  @Patch(':id/deactivate')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Desactivar departamento (soft — preserva histórico)' })
  @HttpCode(HttpStatus.OK)
  deactivate(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: CurrentUserData) {
    return this.svc.deactivate(id, user.id, user.role?.name === Role.ADMIN);
  }

  @Patch(':id/deactivate/cancel')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Cancelar/rejeitar o pedido de desactivação pendente' })
  @HttpCode(HttpStatus.OK)
  cancelDeactivation(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: CurrentUserData) {
    return this.svc.cancelDeactivation(id, user.id);
  }

  @Patch(':id/activate')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Reactivar departamento' })
  @HttpCode(HttpStatus.OK)
  activate(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: CurrentUserData) {
    return this.svc.activate(id, user.id);
  }

  @Patch(':id/archive')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Arquivar departamento (regista data/motivo de encerramento)' })
  @HttpCode(HttpStatus.OK)
  archive(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ArchiveDepartmentDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.svc.archive(id, dto.reason, user.id);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Eliminar departamento (só sem colaboradores nem sub-departamentos)' })
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: CurrentUserData) {
    return this.svc.remove(id, user.id);
  }

  @Post('members/transfer')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Transferir colaborador entre departamentos' })
  transferMember(@Body() dto: TransferMemberDto) {
    return this.svc.transferMember(dto);
  }

  @Post('members/bulk-transfer')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Transferência em massa de colaboradores' })
  bulkTransfer(@Body() dto: BulkTransferDto) {
    return this.svc.bulkTransfer(dto);
  }
}

// ─── UNITS ────────────────────────────────────────────────────────────────────

@ApiTags('Units')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('units')
export class UnitsController {
  constructor(private readonly svc: UnitsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar unidades' })
  @AnyAuthenticated()
  findAll() {
    return this.svc.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalhe da unidade' })
  @AnyAuthenticated()
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.svc.findOne(id);
  }

  @Post()
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Criar unidade' })
  create(@Body() dto: CreateUnitDto) {
    return this.svc.create(dto);
  }

  @Put(':id')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Actualizar unidade' })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateUnitDto) {
    return this.svc.update(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Remover unidade' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.svc.remove(id);
  }
}

// ─── ROLES ────────────────────────────────────────────────────────────────────

@ApiTags('Roles & Permissions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('roles')
export class RolesController {
  // Fase D: delega no serviço canónico. departments.RolesService foi eliminado.
  constructor(private readonly svc: RolesPermissionsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar roles com permissões' })
  @AnyAuthenticated()
  findAll() {
    return this.svc.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalhe da role' })
  @AnyAuthenticated()
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.svc.findOne(id);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Criar role' })
  create(@Body() dto: DepartmentsCreateRoleDto) {
    return this.svc.create(dto);
  }

  @Post('init-defaults')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Inicializar roles padrão' })
  initDefaults() {
    return this.svc.initDefaultRoles();
  }

  @Post('permissions')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Criar permissão' })
  addPermission(@Body() dto: DepartmentsCreatePermissionDto) {
    return this.svc.createPermission(dto);
  }

  @Post(':id/permissions/:permissionId/assign')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Atribuir permissão a role' })
  assignPermission(
    @Param('id', ParseIntPipe) roleId: number,
    @Param('permissionId', ParseIntPipe) permissionId: number,
  ) {
    return this.svc.assignPermissionToRole(roleId, permissionId);
  }

  @Delete(':id/permissions/:permissionId')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Revogar permissão de role' })
  revokePermission(
    @Param('id', ParseIntPipe) roleId: number,
    @Param('permissionId', ParseIntPipe) permissionId: number,
  ) {
    return this.svc.revokePermissionFromRole(roleId, permissionId);
  }

  @Put(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Actualizar role' })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateRoleDto) {
    return this.svc.update(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Remover role' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.svc.remove(id);
  }

  @Delete('permissions/:permissionId')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Remover permissão global' })
  removePermission(@Param('permissionId', ParseIntPipe) id: number) {
    return this.svc.deletePermission(id);
  }
}

// ─── POSITIONS ────────────────────────────────────────────────────────────────

@ApiTags('Positions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('positions')
export class PositionsController {
  constructor(private readonly svc: PositionsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar posições' })
  @AnyAuthenticated()
  findAll() {
    return this.svc.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalhe da posição' })
  @AnyAuthenticated()
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.svc.findOne(id);
  }

  @Post()
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Criar posição' })
  create(@Body() dto: CreatePositionDto) {
    return this.svc.create(dto);
  }

  @Put(':id')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Actualizar posição' })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePositionDto) {
    return this.svc.update(id, dto);
  }

  @Post(':id/assign')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Atribuir o cargo a um colaborador' })
  assignUser(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AssignPositionUserDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.svc.assignUser(id, dto.userId, user.id);
  }

  @Delete(':id/users/:userId')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Retirar o cargo a um colaborador' })
  unassignUser(
    @Param('id', ParseIntPipe) id: number,
    @Param('userId', ParseIntPipe) userId: number,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.svc.unassignUser(id, userId, user.id);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Remover posição' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.svc.remove(id);
  }
}

// ─── CAREERS ──────────────────────────────────────────────────────────────────

@ApiTags('Careers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('careers')
export class CareersController {
  constructor(private readonly svc: CareersService) {}

  @Get('ladder')
  @ApiOperation({ summary: 'Escada de carreira completa' })
  @AnyAuthenticated()
  ladder() {
    return this.svc.getCareerLadder();
  }

  @Get('positions')
  @ApiOperation({ summary: 'Listar posições de carreira' })
  @AnyAuthenticated()
  positions() {
    return this.svc.findAllPositions();
  }

  @Get('positions/:id')
  @ApiOperation({ summary: 'Detalhe da posição de carreira' })
  @AnyAuthenticated()
  position(@Param('id', ParseIntPipe) id: number) {
    return this.svc.findOnePosition(id);
  }

  @Get('my')
  @ApiOperation({ summary: 'Meu histórico de carreira' })
  @AnyAuthenticated()
  myHistory(@CurrentUser() user: CurrentUserData) {
    return this.svc.getUserCareerHistory(user.id);
  }

  @Get('users/:userId')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Histórico de carreira de um colaborador' })
  userHistory(@Param('userId', ParseIntPipe) userId: number) {
    return this.svc.getUserCareerHistory(userId);
  }

  @Post('positions')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Criar posição de carreira' })
  createPosition(@Body() dto: CreateCareerPositionDto) {
    return this.svc.createPosition(dto);
  }

  @Post('users/:userId/assign/:positionId')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Atribuir posição de carreira' })
  assign(
    @Param('userId', ParseIntPipe) userId: number,
    @Param('positionId', ParseIntPipe) positionId: number,
  ) {
    return this.svc.assignCareerPosition(userId, positionId);
  }
}
