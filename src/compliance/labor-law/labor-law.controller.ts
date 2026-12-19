// src/compliance/labor-law/labor-law.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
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
import { LaborLawService } from './labor-law.service';
import {
  CreateLawItemDto,
  GenerateObligationDto,
  LawItemQueryDto,
  UpdateLawItemDto,
} from './labor-law.dto';

@ApiTags('Compliance — Legislação laboral')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/labor-law')
export class LaborLawController {
  constructor(private readonly laborLaw: LaborLawService) {}

  @Get()
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({
    summary: 'Catálogo de normas (global + da empresa), com pesquisa por tema/artigo',
  })
  list(@Query() query: LawItemQueryDto) {
    return this.laborLaw.list(query);
  }

  @Get(':id')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Ficha da norma' })
  findOne(@Param('id') id: string) {
    return this.laborLaw.findOne(id);
  }

  @Post()
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Acrescentar norma (global só pelo super administrador)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateLawItemDto) {
    return this.laborLaw.create(user, dto);
  }

  @Patch(':id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Editar norma' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateLawItemDto,
  ) {
    return this.laborLaw.update(user, id, dto);
  }

  @Delete(':id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Eliminar norma' })
  remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.laborLaw.remove(user, id);
  }

  @Post(':id/generate-obligation')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Gerar obrigação (17.1) a partir da norma' })
  generateObligation(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: GenerateObligationDto,
  ) {
    return this.laborLaw.generateObligation(user, id, dto);
  }
}
