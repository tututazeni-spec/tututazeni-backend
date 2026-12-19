// src/compliance/retention/retention.controller.ts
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
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { COMPLIANCE_MANAGE_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { RetentionService } from './retention.service';
import {
  CandidateQueryDto,
  CreateLegalHoldDto,
  CreateRetentionRuleDto,
  HoldQueryDto,
  RunRetentionDto,
  UpdateRetentionRuleDto,
} from './retention.dto';

class LogsQueryDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  limit?: number;
}

@ApiTags('Compliance — Retenção')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/retention')
export class RetentionController {
  constructor(private readonly retention: RetentionService) {}

  @Get('rules')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Regras de retenção com o estado da fila' })
  listRules() {
    return this.retention.listRules();
  }

  @Post('rules')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Criar regra de retenção' })
  createRule(@CurrentUser() user: CurrentUserData, @Body() dto: CreateRetentionRuleDto) {
    return this.retention.createRule(user, dto);
  }

  @Patch('rules/:id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Editar regra de retenção' })
  updateRule(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateRetentionRuleDto,
  ) {
    return this.retention.updateRule(user, id, dto);
  }

  @Delete('rules/:id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Eliminar regra (a fila associada vai com ela)' })
  removeRule(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.retention.removeRule(user, id);
  }

  @Get('rules/:id/preview')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Pré-visualização: o que será marcado e o que um legal hold bloqueia' })
  preview(@Param('id') id: string) {
    return this.retention.preview(id);
  }

  @Post('rules/:id/run')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({
    summary:
      'Executar uma fase já (MARK = marcar; EXECUTE = tratar o que passou o período de segurança)',
  })
  run(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Body() dto: RunRetentionDto) {
    return this.retention.run(user, id, dto.phase);
  }

  @Get('candidates')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Fila de itens marcados, bloqueados e tratados' })
  candidates(@Query() query: CandidateQueryDto) {
    return this.retention.listCandidates(query);
  }

  @Post('candidates/:id/release')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Manter o documento: tirá-lo da fila' })
  releaseCandidate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.retention.releaseCandidate(user, id);
  }

  @Get('logs')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Registo de execuções' })
  logs(@Query() query: LogsQueryDto) {
    return this.retention.listLogs(query.page, query.limit);
  }

  @Get('legal-holds')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Retenções legais (legal holds)' })
  holds(@Query() query: HoldQueryDto) {
    return this.retention.listHolds(query);
  }

  @Post('legal-holds')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Criar legal hold (suspende a eliminação)' })
  createHold(@CurrentUser() user: CurrentUserData, @Body() dto: CreateLegalHoldDto) {
    return this.retention.createHold(user, dto);
  }

  @Post('legal-holds/:id/release')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Libertar legal hold' })
  releaseHold(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.retention.releaseHold(user, id);
  }
}
