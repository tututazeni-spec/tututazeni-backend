// src/recruitment/careers-portal/careers-portal.controller.ts
// Rotas PÚBLICAS do portal de carreiras (sem sessão). Rate limit por IP em todas.
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import {
  PUBLIC_APPLY_THROTTLE,
  PUBLIC_CAREERS_READ_THROTTLE,
  PUBLIC_VERIFY_THROTTLE,
} from '../../common/security/public-throttle';
import { CareersPortalService } from './careers-portal.service';
import { PublicApplyDto, PublicSpontaneousDto, PublicVacancyQueryDto } from './careers-portal.dto';

@ApiTags('Recruitment — Portal de carreiras (público)')
@Public()
@Controller('public/careers')
export class CareersPortalController {
  constructor(private readonly portal: CareersPortalService) {}

  // Rotas fixas antes das parametrizadas por slug.

  @Get('applications/:token')
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Estado da candidatura (link pessoal do candidato)' })
  track(@Param('token') token: string) {
    return this.portal.trackStatus(token);
  }

  @Post('applications/:token/withdraw')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Candidato desiste da candidatura' })
  withdraw(@Param('token') token: string) {
    return this.portal.withdraw(token);
  }

  @Post('applications/:token/human-review')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Candidato pede revisão humana (apoio por IA na triagem)' })
  humanReview(@Param('token') token: string) {
    return this.portal.requestHumanReview(token);
  }

  @Post('applications/:token/erasure-request')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Pedido de eliminação dos dados pessoais (tratado pelo RH)' })
  erasure(@Param('token') token: string) {
    return this.portal.requestErasure(token);
  }

  @Get(':slug')
  @Throttle(PUBLIC_CAREERS_READ_THROTTLE)
  @ApiOperation({ summary: 'Configuração pública do portal (marca, texto, SEO)' })
  info(@Param('slug') slug: string) {
    return this.portal.portal(slug);
  }

  @Get(':slug/vacancies')
  @Throttle(PUBLIC_CAREERS_READ_THROTTLE)
  @ApiOperation({ summary: 'Vagas publicadas (pesquisa e filtros)' })
  vacancies(@Param('slug') slug: string, @Query() query: PublicVacancyQueryDto) {
    return this.portal.listVacancies(slug, query);
  }

  @Get(':slug/vacancies/:vacancySlug')
  @Throttle(PUBLIC_CAREERS_READ_THROTTLE)
  @ApiOperation({ summary: 'Detalhe de uma vaga publicada' })
  vacancy(@Param('slug') slug: string, @Param('vacancySlug') vacancySlug: string) {
    return this.portal.getVacancy(slug, vacancySlug);
  }

  @Post(':slug/vacancies/:vacancySlug/apply')
  @Throttle(PUBLIC_APPLY_THROTTLE)
  @ApiOperation({ summary: 'Candidatar-se a uma vaga (CV + consentimento obrigatórios)' })
  apply(
    @Param('slug') slug: string,
    @Param('vacancySlug') vacancySlug: string,
    @Body() dto: PublicApplyDto,
  ) {
    return this.portal.apply(slug, vacancySlug, dto);
  }

  @Post(':slug/spontaneous')
  @Throttle(PUBLIC_APPLY_THROTTLE)
  @ApiOperation({ summary: 'Candidatura espontânea / banco de talentos' })
  spontaneous(@Param('slug') slug: string, @Body() dto: PublicSpontaneousDto) {
    return this.portal.spontaneous(slug, dto);
  }
}
