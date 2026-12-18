// src/recruitment/cv-screening/cv-screening.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import { Role } from '../../auth/enums/role.enum';
import { RECRUITMENT_ADMIN_ROLES } from '../recruitment.constants';
import { CvScreeningService } from './cv-screening.service';
import { OverrideScreeningDto, VacancyQueryDto } from './cv-screening.dto';

@ApiTags('Recruitment — Triagem de CV (IA como apoio)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/screenings')
export class CvScreeningController {
  constructor(private readonly screenings: CvScreeningService) {}

  @Get('ranking')
  @Roles(...RECRUITMENT_ADMIN_ROLES, Role.AUDITOR)
  @ApiOperation({
    summary: 'Ranking das candidaturas de uma vaga pela pontuação (humana prevalece)',
  })
  ranking(@CurrentUser() user: CurrentUserData, @Query() q: VacancyQueryDto) {
    return this.screenings.ranking(user, q.vacancyId);
  }

  @Get('suggestions')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Candidatos do banco de talentos sugeridos para uma vaga' })
  suggestions(@CurrentUser() user: CurrentUserData, @Query() q: VacancyQueryDto) {
    return this.screenings.suggestions(user, q.vacancyId);
  }

  @Post('applications/:applicationId')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Analisar o CV de uma candidatura (em segundo plano)' })
  start(@CurrentUser() user: CurrentUserData, @Param('applicationId') applicationId: string) {
    return this.screenings.start(user, applicationId);
  }

  @Post('vacancies/:vacancyId')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Analisar em lote as candidaturas da vaga sem análise' })
  startForVacancy(@CurrentUser() user: CurrentUserData, @Param('vacancyId') vacancyId: string) {
    return this.screenings.startForVacancy(user, vacancyId);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Repetir uma análise falhada' })
  retry(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.screenings.retry(user, id);
  }

  @Post(':id/override')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Corrigir/anular a pontuação sugerida (motivo obrigatório)' })
  override(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: OverrideScreeningDto,
  ) {
    return this.screenings.override(user, id, dto);
  }

  @Post(':id/apply-profile')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Pré-preencher o perfil do candidato com os dados extraídos' })
  applyProfile(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.screenings.applyToProfile(user, id);
  }
}
