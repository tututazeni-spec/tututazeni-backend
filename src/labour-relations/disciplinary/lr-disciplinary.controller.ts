// src/labour-relations/disciplinary/lr-disciplinary.controller.ts
// Rotas fixas (kpis, queue) declaradas ANTES de `:id` (regra de route shadowing). O controlo fino
// (papel DENTRO do caso) é feito por método no serviço; aqui só se filtra o perfil do sistema.
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { safeDownloadHeaders } from '../../common/files/safe-download';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { LR_MANAGE_ROLES, LR_READ_ROLES } from '../lr.constants';
import { LrDisciplinaryService } from './lr-disciplinary.service';
import { LrDeadlineRemindersService } from './lr-deadline-reminders.service';
import {
  AssignUserDto,
  CreateDiligenceDto,
  CreateDisciplinaryCaseDto,
  CreateEvidenceDto,
  CreateHearingDto,
  DecideDto,
  DeliverChargeDto,
  ExtendDeadlineDto,
  FileAppealDto,
  FinalReportDto,
  IssueChargeDto,
  ListDisciplinaryQueryDto,
  OpinionDto,
  PreliminaryDecisionDto,
  ProposeSuspensionDto,
  ReasonDto,
  ResolveAppealDto,
  ResolveProposalDto,
  ResolveSuspensionDto,
  SubmitResponseDto,
  UpdateHearingDto,
} from './lr-disciplinary.dto';

@ApiTags('Relações Laborais — Processos disciplinares')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('labour-relations/disciplinary')
export class LrDisciplinaryController {
  constructor(
    private readonly svc: LrDisciplinaryService,
    private readonly reminders: LrDeadlineRemindersService,
  ) {}

  @Get('kpis')
  @Roles(...LR_READ_ROLES)
  @ApiOperation({ summary: 'Indicadores agregados (grupos pequenos fundidos)' })
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Post('reminders/run')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Corre já os lembretes de prazo (envia eventos para a Automação)' })
  runReminders(@CurrentUser() user: CurrentUserData) {
    return this.reminders.run(new Date(), user.id);
  }

  @Get('queue')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Pedidos de abertura por tomar (sem factos)' })
  queue(@CurrentUser() user: CurrentUserData) {
    return this.svc.queue(user);
  }

  @Get()
  @ApiOperation({ summary: 'Lista paginada, só dos processos a que tenho acesso' })
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListDisciplinaryQueryDto) {
    return this.svc.list(user, q);
  }

  @Post()
  @ApiOperation({ summary: 'Pedido de abertura de processo disciplinar' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateDisciplinaryCaseDto) {
    return this.svc.create(user, dto);
  }

  @Get(':id')
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.findOne(user, id);
  }

  @Get(':id/timeline')
  timeline(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.timeline(user, id);
  }

  @Get(':id/deadlines')
  deadlines(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.deadlines(user, id);
  }

  @Get(':id/recidivism')
  @ApiOperation({ summary: 'Histórico relevante para o decisor (reincidência)' })
  recidivism(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.recidivism(user, id);
  }

  @Get(':id/proposals')
  proposals(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.proposals(user, id);
  }

  // ── Análise preliminar e nomeações ──
  @Post(':id/start-analysis')
  @Roles(...LR_MANAGE_ROLES)
  startAnalysis(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.startAnalysis(user, id);
  }

  @Post(':id/preliminary')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Decisão de abrir (instrução) ou arquivar, fundamentada' })
  preliminary(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: PreliminaryDecisionDto,
  ) {
    return this.svc.preliminaryDecision(user, id, dto);
  }

  @Post(':id/instructor')
  @Roles(...LR_MANAGE_ROLES)
  assignInstructor(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AssignUserDto,
  ) {
    return this.svc.assignInstructor(user, id, dto);
  }

  @Post(':id/decision-maker')
  @Roles(...LR_MANAGE_ROLES)
  assignDecisionMaker(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AssignUserDto,
  ) {
    return this.svc.assignDecisionMaker(user, id, dto);
  }

  // ── Instrução ──
  @Post(':id/diligences')
  addDiligence(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CreateDiligenceDto,
  ) {
    return this.svc.addDiligence(user, id, dto);
  }

  @Post(':id/evidences')
  @ApiOperation({
    summary: 'Prova com cadeia de custódia (instrutor/RH; o colaborador na fase de defesa)',
  })
  addEvidence(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CreateEvidenceDto,
  ) {
    return this.svc.addEvidence(user, id, dto);
  }

  @Get(':id/evidences/:evidenceId/file')
  @ApiOperation({ summary: 'Descarregar o ficheiro de uma prova (acesso por caso, auditado)' })
  async evidenceFile(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('evidenceId') evidenceId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.evidenceFile(user, id, evidenceId);
    res.set(safeDownloadHeaders({ filename: f.meta.fileName, mime: f.meta.mimeType }));
    return new StreamableFile(f.bytes);
  }

  @Post(':id/evidences/:evidenceId/void')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Anular prova com motivo (nunca apaga)' })
  voidEvidence(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('evidenceId') evidenceId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.svc.voidEvidence(user, id, evidenceId, dto.reason);
  }

  @Post(':id/hearings')
  addHearing(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CreateHearingDto,
  ) {
    return this.svc.addHearing(user, id, dto);
  }

  @Post(':id/hearings/:hearingId')
  updateHearing(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('hearingId') hearingId: string,
    @Body() dto: UpdateHearingDto,
  ) {
    return this.svc.updateHearing(user, id, hearingId, dto);
  }

  @Post(':id/opinions')
  @ApiOperation({ summary: 'Parecer do departamento jurídico' })
  addOpinion(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: OpinionDto,
  ) {
    return this.svc.addOpinion(user, id, dto);
  }

  // ── Suspensão preventiva ──
  @Post(':id/suspensions')
  @Roles(...LR_MANAGE_ROLES)
  proposeSuspension(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ProposeSuspensionDto,
  ) {
    return this.svc.proposeSuspension(user, id, dto);
  }

  @Post(':id/suspensions/:suspensionId/resolve')
  resolveSuspension(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('suspensionId') suspensionId: string,
    @Body() dto: ResolveSuspensionDto,
  ) {
    return this.svc.resolveSuspension(user, id, suspensionId, dto.approve);
  }

  @Post(':id/suspensions/:suspensionId/end')
  @Roles(...LR_MANAGE_ROLES)
  endSuspension(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('suspensionId') suspensionId: string,
  ) {
    return this.svc.endSuspension(user, id, suspensionId);
  }

  // ── Nota de culpa e defesa ──
  @Post(':id/charge')
  @ApiOperation({ summary: 'Emitir nota de culpa' })
  issueCharge(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: IssueChargeDto,
  ) {
    return this.svc.issueCharge(user, id, dto);
  }

  @Post(':id/charge/deliver')
  @ApiOperation({ summary: 'Registar a entrega (começa o prazo de defesa)' })
  deliverCharge(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DeliverChargeDto,
  ) {
    return this.svc.deliverCharge(user, id, dto);
  }

  @Post(':id/charge/acknowledge')
  @ApiOperation({ summary: 'O colaborador confirma a receção da nota de culpa' })
  acknowledge(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.acknowledgeCharge(user, id);
  }

  @Post(':id/response')
  @ApiOperation({ summary: 'O colaborador apresenta a defesa' })
  submitResponse(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: SubmitResponseDto,
  ) {
    return this.svc.submitResponse(user, id, dto);
  }

  // ── Relatório, decisão e recurso ──
  @Post(':id/final-report')
  finalReport(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: FinalReportDto,
  ) {
    return this.svc.finalReport(user, id, dto);
  }

  @Post(':id/decision')
  @ApiOperation({ summary: 'Decisão humana; sanções geram só propostas' })
  decide(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Body() dto: DecideDto) {
    return this.svc.decide(user, id, dto);
  }

  @Post(':id/decision/communicate')
  communicate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.communicate(user, id);
  }

  @Post(':id/appeal')
  fileAppeal(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: FileAppealDto,
  ) {
    return this.svc.fileAppeal(user, id, dto);
  }

  @Post(':id/appeal/resolve')
  resolveAppeal(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ResolveAppealDto,
  ) {
    return this.svc.resolveAppeal(user, id, dto);
  }

  @Post(':id/close')
  @Roles(...LR_MANAGE_ROLES)
  close(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.close(user, id);
  }

  @Post(':id/archive')
  @Roles(...LR_MANAGE_ROLES)
  archive(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.svc.archive(user, id, dto.reason);
  }

  @Post(':id/void')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Anular com motivo (nunca apaga)' })
  voidOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.svc.void(user, id, dto.reason);
  }

  // ── Prazos e propostas ──
  @Post(':id/deadlines/:deadlineId/pause')
  @Roles(...LR_MANAGE_ROLES)
  pause(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('deadlineId') deadlineId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.svc.pauseDeadline(user, id, deadlineId, dto.reason);
  }

  @Post(':id/deadlines/:deadlineId/resume')
  @Roles(...LR_MANAGE_ROLES)
  resume(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('deadlineId') deadlineId: string,
  ) {
    return this.svc.resumeDeadline(user, id, deadlineId);
  }

  @Post(':id/deadlines/:deadlineId/extend')
  @Roles(...LR_MANAGE_ROLES)
  extend(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('deadlineId') deadlineId: string,
    @Body() dto: ExtendDeadlineDto,
  ) {
    return this.svc.extendDeadline(user, id, deadlineId, dto);
  }

  @Post(':id/proposals/:proposalId/resolve')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({
    summary: 'Confirmar/rejeitar proposta para Payroll/Assiduidade (decisão humana)',
  })
  resolveProposal(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('proposalId') proposalId: string,
    @Body() dto: ResolveProposalDto,
  ) {
    return this.svc.resolveProposal(user, id, proposalId, dto.confirm, dto.note, {
      from: dto.effectiveFrom,
      to: dto.effectiveTo,
    });
  }
}
