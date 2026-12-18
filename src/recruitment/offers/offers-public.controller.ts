// src/recruitment/offers/offers-public.controller.ts
// Resposta do candidato à proposta (rotas PÚBLICAS, por token pessoal).
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { PUBLIC_VERIFY_THROTTLE } from '../../common/security/public-throttle';
import { OffersService } from './offers.service';
import { AcceptOfferDto, CounterOfferDto, DeclineOfferDto } from './offers.dto';

@ApiTags('Recruitment — Propostas (público)')
@Public()
@Controller('public/careers/offers')
export class OffersPublicController {
  constructor(private readonly offers: OffersService) {}

  @Get(':token')
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Ver os termos da proposta' })
  view(@Param('token') token: string) {
    return this.offers.publicView(token);
  }

  @Post(':token/accept')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Aceitar a proposta (assinatura pelo nome completo)' })
  accept(@Param('token') token: string, @Body() dto: AcceptOfferDto) {
    return this.offers.publicAccept(token, dto);
  }

  @Post(':token/decline')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Recusar a proposta (motivo obrigatório)' })
  decline(@Param('token') token: string, @Body() dto: DeclineOfferDto) {
    return this.offers.publicDecline(token, dto);
  }

  @Post(':token/counter')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Enviar contraproposta' })
  counter(@Param('token') token: string, @Body() dto: CounterOfferDto) {
    return this.offers.publicCounter(token, dto);
  }
}
