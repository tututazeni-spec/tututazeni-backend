// src/recruitment/references/references-public.controller.ts
// Questionário do referente (rotas PÚBLICAS, por token de pedido).
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { PUBLIC_VERIFY_THROTTLE } from '../../common/security/public-throttle';
import { ReferencesService } from './references.service';
import { SubmitReferenceDto } from './references.dto';

@ApiTags('Recruitment — Referências (público)')
@Public()
@Controller('public/careers/references')
export class ReferencesPublicController {
  constructor(private readonly references: ReferencesService) {}

  @Get(':token')
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Questionário de referência' })
  form(@Param('token') token: string) {
    return this.references.publicForm(token);
  }

  @Post(':token')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Submeter respostas do referente' })
  submit(@Param('token') token: string, @Body() dto: SubmitReferenceDto) {
    return this.references.publicSubmit(token, dto);
  }
}
