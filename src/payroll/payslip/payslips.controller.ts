// src/payslips/payslips.controller.ts
import { csvCell } from '../../common/utils/csv-safe.util';
import { formatAmount } from '../../common/utils/money-format.util';
import { AnyAuthenticated } from '../../common/decorators/authz.decorators';
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  ParseIntPipe,
  UseGuards,
  Req,
  Res,
  NotFoundException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { getClientIp } from '../../common/helpers/client-ip';

import { PayslipsService, type AnnualExport, type AnnualExportField } from './payslips.service';
import { EmployeeCompensationService } from '../remuneration/employee-compensation.service';
import { PdfService } from '../../pdf/pdf.service';
import { PayslipPdfService } from './payslip-pdf.service';
import { PayslipSimulationService } from './payslip-simulation.service';
import {
  CreatePayslipDto,
  UpdatePayslipDto,
  PayslipFilterDto,
  BulkCreatePayslipDto,
  SimulatePayslipDto,
  CreateDisputeDto,
  DisputeFilterDto,
  ResolveDisputeDto,
} from './payslips.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser, Roles, CurrentUserData } from '../../common/decorators';
import { Role } from '../../auth/enums/role.enum';

@ApiTags('Payslips')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('payslips')
export class PayslipsController {
  constructor(
    private readonly svc: PayslipsService,
    private readonly pdf: PdfService,
    private readonly compensation: EmployeeCompensationService,
    private readonly payslipPdf: PayslipPdfService,
    private readonly simulation: PayslipSimulationService,
  ) {}

  // ── Colaborador ────────────────────────────────────────────────────────────

  @Get('my')
  @ApiOperation({ summary: 'Os meus recibos (colaborador autenticado)' })
  @AnyAuthenticated()
  myPayslips(@CurrentUser() user: CurrentUserData, @Query() filters: PayslipFilterDto) {
    return this.svc.getMyPayslips(user.id, filters);
  }

  @Get('my/annual-summary')
  @ApiOperation({ summary: 'Resumo anual dos meus recibos' })
  @ApiQuery({ name: 'year', example: '2026' })
  @AnyAuthenticated()
  myAnnualSummary(@CurrentUser() user: CurrentUserData, @Query('year') year: string) {
    return this.svc.annualSummary(user.id, year ?? new Date().getFullYear().toString());
  }

  @Get('my/annual-summary/export')
  @ApiOperation({ summary: 'Exportar o meu resumo anual ou mensal (CSV ou PDF)' })
  @ApiQuery({ name: 'year', required: false, example: '2026' })
  @ApiQuery({
    name: 'month',
    required: false,
    example: '04',
    description: 'Restringe a um único mês (MM); omitido = ano completo',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'pdf'] })
  @AnyAuthenticated()
  async myAnnualSummaryExport(
    @CurrentUser() user: CurrentUserData,
    @Query('year') year: string | undefined,
    @Query('month') month: string | undefined,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    const yr = year ?? new Date().getFullYear().toString();
    const data = await this.svc.buildAnnualExport(user.id, yr, month);
    const suffix = month ? `${yr}-${month.padStart(2, '0')}` : yr;

    if (format === 'pdf') {
      const buffer = await this.pdf.generateExecutiveReport(annualReportInput(data));
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="resumo-${suffix}.pdf"`,
        'Content-Length': buffer.length,
      });
      res.end(buffer);
      return;
    }

    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="resumo-${suffix}.csv"`,
    });
    res.end(annualCsv(data));
  }

  @Get('my/compare')
  @ApiOperation({ summary: 'Comparar dois meses (colaborador)' })
  @ApiQuery({ name: 'periodA', example: '2026-03' })
  @ApiQuery({ name: 'periodB', example: '2026-04' })
  @AnyAuthenticated()
  myCompare(
    @CurrentUser() user: CurrentUserData,
    @Query('periodA') periodA: string,
    @Query('periodB') periodB: string,
  ) {
    return this.svc.compare(user.id, periodA, periodB);
  }

  @Get('my/compensation')
  @ApiOperation({ summary: 'A minha compensação actual (só-leitura)' })
  @AnyAuthenticated()
  myCompensation(@CurrentUser() user: CurrentUserData) {
    return this.compensation.myCompensation(user.id);
  }

  @Get('my/:id')
  @ApiOperation({ summary: 'Detalhe do meu recibo' })
  @AnyAuthenticated()
  async myPayslip(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ) {
    const payslip = await this.svc.findOne(id, user);
    await this.svc.logAccess(id, user.id, 'VIEW', getClientIp(req));
    return payslip;
  }

  @Get('my/:id/pdf')
  @ApiOperation({ summary: 'Descarregar o meu recibo em PDF' })
  @AnyAuthenticated()
  async myPayslipPdf(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // findOne aplica ownership ao nível do dado (dono OU ADMIN/RH; senão 404).
    const payslip = await this.svc.findOne(id, user);
    if (!payslip) throw new NotFoundException('Recibo não encontrado');

    const buffer = await this.payslipPdf.render(id);
    await this.svc.logAccess(id, user.id, 'DOWNLOAD', getClientIp(req));

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="recibo-${payslip.receiptCode ?? id}.pdf"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Patch('my/:id/acknowledge')
  @ApiOperation({ summary: 'Confirmar recepção do recibo' })
  @HttpCode(HttpStatus.OK)
  @AnyAuthenticated()
  acknowledge(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: CurrentUserData) {
    return this.svc.acknowledge(id, user);
  }

  @Post('my/:id/dispute')
  @ApiOperation({ summary: 'Abrir disputa sobre um recibo' })
  @AnyAuthenticated()
  createDispute(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: CurrentUserData,
    @Body() dto: CreateDisputeDto,
  ) {
    return this.svc.createDispute(id, user, dto);
  }

  // ── Simulação (aberta a todos) ─────────────────────────────────────────────

  @Post('simulate')
  @ApiOperation({ summary: 'Simular cálculo salarial (IRT, INSS, líquido)' })
  @HttpCode(HttpStatus.OK)
  @AnyAuthenticated()
  simulate(@Body() dto: SimulatePayslipDto) {
    return this.simulation.simulate(dto);
  }

  // Regras fiscais (IRT/INSS) usadas na simulação — mesma fonte dos processamentos.
  @Get('tax-rules')
  @ApiOperation({ summary: 'Regras fiscais (IRT/INSS) do ano usadas no simulador' })
  @AnyAuthenticated()
  taxRules(@Query('year') year?: string) {
    return this.simulation.taxRules(year ? Number(year) : undefined);
  }

  // ── Admin / RH ─────────────────────────────────────────────────────────────

  @Get()
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Listar todos os recibos' })
  findAll(@Query() filters: PayslipFilterDto) {
    return this.svc.findAll(filters);
  }

  @Get('dashboard')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Dashboard RH — métricas de compliance e financeiras' })
  @ApiQuery({ name: 'period', example: '2026-04', required: false })
  hrDashboard(@Query('period') period?: string) {
    return this.svc.hrDashboard(period);
  }

  // Rotas estáticas `disputes*` declaradas antes de `:id` para não serem
  // capturadas pelo param (ParseIntPipe → 400). Mesmo padrão de `dashboard`.
  @Get('disputes')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Listar disputas de recibos (Admin/RH)' })
  @ApiQuery({ name: 'status', required: false, enum: ['OPEN', 'RESOLVED'] })
  listDisputes(@Query() filters: DisputeFilterDto) {
    return this.svc.listDisputes(filters);
  }

  @Patch('disputes/:disputeId/resolve')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Resolver uma disputa (Admin/RH), opcionalmente reemitindo o recibo' })
  @HttpCode(HttpStatus.OK)
  resolveDispute(
    @Param('disputeId', ParseIntPipe) disputeId: number,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.svc.resolveDispute(disputeId, dto);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Detalhe de qualquer recibo (Admin/RH)' })
  async findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ) {
    const payslip = await this.svc.findOne(id, user);
    await this.svc.logAccess(id, user.id, 'ADMIN_VIEW', getClientIp(req));
    return payslip;
  }

  @Get(':id/access-logs')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Logs de acesso a um recibo' })
  accessLogs(@Param('id', ParseIntPipe) id: number) {
    return this.svc.getAccessLogs(id);
  }

  @Get(':id/pdf')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Descarregar qualquer recibo em PDF (Admin/RH)' })
  async adminPayslipPdf(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // findOne com user → ownership ao nível do dado (ADMIN/RH passam; senão 404).
    const payslip = await this.svc.findOne(id, user);
    if (!payslip) throw new NotFoundException('Recibo não encontrado');

    const buffer = await this.payslipPdf.render(id);
    await this.svc.logAccess(id, user.id, 'DOWNLOAD', getClientIp(req));

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="recibo-${payslip.receiptCode ?? id}.pdf"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Post()
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Criar recibo individual' })
  create(@Body() dto: CreatePayslipDto) {
    return this.svc.create(dto);
  }

  @Post('bulk-create')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Gerar recibos em massa para um período' })
  bulkCreate(@Body() dto: BulkCreatePayslipDto) {
    return this.svc.bulkCreate(dto);
  }

  @Patch(':id/issue')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Emitir recibo (publica e notifica colaborador)' })
  @HttpCode(HttpStatus.OK)
  issue(@Param('id', ParseIntPipe) id: number) {
    return this.svc.issue(id);
  }

  @Put(':id')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Actualizar recibo (volta a DRAFT)' })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePayslipDto) {
    return this.svc.update(id, dto);
  }
}

// ─── Serialização dos exports (apresentação; dados vêm do serviço) ───────────

/** Colunas do CSV do resumo anual: rótulo legível → chave em AnnualExport. */
const ANNUAL_CSV_COLUMNS: ReadonlyArray<readonly [string, AnnualExportField]> = [
  ['Salário Base', 'baseSalary'],
  ['Subsídio Alimentação', 'mealAllowance'],
  ['Subsídio Férias', 'vacationAllowance'],
  ['Subsídio Natal', 'christmasAllowance'],
  ['Prémios', 'bonuses'],
  ['Horas Extra', 'overtime'],
  ['Outros Abonos', 'otherAllowances'],
  ['Salário Bruto', 'grossSalary'],
  ['IRT', 'incomeTax'],
  ['INSS', 'socialSecurity'],
  ['Total Descontos', 'totalDeductions'],
  ['Salário Líquido', 'netSalary'],
];

function annualCsv(data: AnnualExport): string {
  const header = ['Período', ...ANNUAL_CSV_COLUMNS.map(([label]) => label)];
  const monthly = data.rows.map(r => [
    r.period,
    ...ANNUAL_CSV_COLUMNS.map(([, key]) => csvCell(formatAmount(r[key]))),
  ]);
  const totalRow = [
    'TOTAL',
    ...ANNUAL_CSV_COLUMNS.map(([, key]) => csvCell(formatAmount(data.totals[key]))),
  ];
  const lines = [header, ...monthly, totalRow];
  // Prefixo BOM (U+FEFF) para o Excel interpretar o ficheiro como UTF-8 (acentos).
  return '\uFEFF' + lines.map(cols => cols.join(',')).join('\r\n') + '\r\n';
}

function annualReportInput(data: AnnualExport) {
  const kz = (n: number) => `${formatAmount(n)} AOA`;
  const t = data.totals;
  const title = data.month
    ? `Resumo de Recibos ${data.year}-${data.month.padStart(2, '0')}`
    : `Resumo Anual de Recibos ${data.year}`;
  return {
    title,
    period: data.month
      ? `${data.year}-${data.month.padStart(2, '0')}`
      : `${data.year} — ${data.months} ${data.months === 1 ? 'mês' : 'meses'}`,
    metrics: [
      { label: 'Total Bruto', value: kz(t.grossSalary) },
      { label: 'Total Líquido', value: kz(t.netSalary) },
      { label: 'Total IRT', value: kz(t.incomeTax) },
      { label: 'Total INSS (colaborador)', value: kz(t.socialSecurity) },
      { label: 'Total Subsídio Alimentação', value: kz(t.mealAllowance) },
      { label: 'Total Subsídio Férias', value: kz(t.vacationAllowance) },
      { label: 'Total Subsídio Natal', value: kz(t.christmasAllowance) },
      { label: 'Total Prémios', value: kz(t.bonuses) },
      { label: 'Total Descontos', value: kz(t.totalDeductions) },
    ],
    sections: [
      {
        title: 'Evolução mensal',
        content: data.rows.length
          ? data.rows
              .map(
                r =>
                  `${r.period}   Bruto: ${kz(r.grossSalary)}   IRT: ${kz(r.incomeTax)}   Líquido: ${kz(r.netSalary)}`,
              )
              .join('\n')
          : 'Sem recibos emitidos neste ano.',
      },
    ],
  };
}
