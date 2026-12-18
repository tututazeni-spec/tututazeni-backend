// src/recruitment/references/references.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';
import { RECRUITMENT_ADMIN_ROLES } from '../recruitment.constants';
import { ReferencesService } from './references.service';
import { CreateCheckDto, RecordCheckDto, RequestCheckDto } from './references.dto';

@ApiTags('Recruitment — Referências')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/references')
export class ReferencesController {
  constructor(private readonly references: ReferencesService) {}

  @Get('applications/:applicationId')
  @Roles(...RECRUITMENT_ADMIN_ROLES, Role.AUDITOR)
  @ApiOperation({ summary: 'Verificações de uma candidatura' })
  list(@CurrentUser() user: CurrentUserData, @Param('applicationId') applicationId: string) {
    return this.references.listForApplication(user, applicationId);
  }

  @Post()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Registar referência ou validação' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateCheckDto) {
    return this.references.create(user, dto);
  }

  @Post(':id/request')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Enviar questionário ao referente (exige consentimento do candidato)' })
  request(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RequestCheckDto,
  ) {
    return this.references.request(user, id, dto);
  }

  @Post(':id/record')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Registar contacto/parecer e atualizar o estado' })
  record(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RecordCheckDto,
  ) {
    return this.references.record(user, id, dto);
  }

  @Delete(':id')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Remover verificação' })
  remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.references.remove(user, id);
  }
}
