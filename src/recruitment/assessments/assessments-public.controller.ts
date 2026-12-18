// src/recruitment/assessments/assessments-public.controller.ts
// Realização do teste pelo candidato (rotas PÚBLICAS, por token de convite).
import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { PUBLIC_VERIFY_THROTTLE } from '../../common/security/public-throttle';
import { AssessmentsService } from './assessments.service';
import { SubmitAssessmentDto } from './assessments.dto';

@ApiTags('Recruitment — Testes (público)')
@Public()
@Controller('public/careers/assessments')
export class AssessmentsPublicController {
  constructor(private readonly assessments: AssessmentsService) {}

  @Post(':token/start')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({
    summary: 'Iniciar (ou retomar) o teste; devolve as questões sem respostas certas',
  })
  start(@Param('token') token: string) {
    return this.assessments.start(token);
  }

  @Post(':token/submit')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_VERIFY_THROTTLE)
  @ApiOperation({ summary: 'Submeter as respostas' })
  submit(@Param('token') token: string, @Body() dto: SubmitAssessmentDto) {
    return this.assessments.submit(token, dto);
  }
}
