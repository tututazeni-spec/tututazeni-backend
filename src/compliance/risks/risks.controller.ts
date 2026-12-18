// src/compliance/risks/risks.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { COMPLIANCE_MANAGE_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { RisksService } from './risks.service';
import {
  ChangeRiskStatusDto,
  CreateRiskDto,
  RiskFromSourceDto,
  RiskQueryDto,
  UpdateRiskDto,
} from './risks.dto';

@ApiTags('Compliance — Riscos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/risks')
export class RisksController {
  constructor(private readonly risks: RisksService) {}

  @Get('matrix')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Matriz de calor 5×5 e totais por nível' })
  matrix() {
    return this.risks.matrix();
  }

  @Get('suggestions')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Constatações e incidentes graves ainda sem risco associado' })
  suggestions() {
    return this.risks.suggestions();
  }

  @Get()
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({
    summary: 'Listar riscos (filtros por nível, estado, categoria, célula da matriz)',
  })
  list(@Query() query: RiskQueryDto) {
    return this.risks.list(query);
  }

  @Get(':id')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Ficha do risco' })
  findOne(@Param('id') id: string) {
    return this.risks.findOne(id);
  }

  @Post()
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Registar risco (nível calculado no servidor)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateRiskDto) {
    return this.risks.create(user, dto);
  }

  @Post('from-source')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Registar risco a partir de uma constatação ou de um incidente' })
  fromSource(@CurrentUser() user: CurrentUserData, @Body() dto: RiskFromSourceDto) {
    return this.risks.createFromSource(user, dto);
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({
    summary: 'Sincronizar já os riscos derivados (constatações críticas, incidentes graves)',
  })
  sync() {
    return this.risks.syncDerivedRisks();
  }

  @Patch(':id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Editar risco' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateRiskDto,
  ) {
    return this.risks.update(user, id, dto);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Mudar o estado do risco' })
  changeStatus(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ChangeRiskStatusDto,
  ) {
    return this.risks.changeStatus(user, id, dto);
  }

  @Delete(':id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Eliminar risco' })
  remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.risks.remove(user, id);
  }
}
