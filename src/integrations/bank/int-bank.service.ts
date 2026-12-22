// src/integrations/bank/int-bank.service.ts
// 19.6 Integração bancária — Nível 1 (ficheiro de transferências) + retorno do banco (Nível 3).
// Regras críticas (§19.6): dupla aprovação (quem prepara ≠ quem aprova), IBAN e totais validados,
// lote aprovado imutável (correções = novo lote), IBAN e ficheiro cifrados, idempotência contra
// pagamento duplicado e todo o acesso auditado. Valores sempre em cêntimos inteiros / Decimal.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { parseCsv, rowsToObjects } from '../../administration/lib/csv';
import { decryptPii, encryptPii } from '../../common/security/pii-crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { INT_AUDIT } from '../int.constants';
import { BatchQueryDto, CreateBatchDto, ImportReturnDto } from '../int.dto';
import { IntAuditService } from '../int-audit.service';
import { paged } from '../lib/paged';
import { IntContextService } from '../int-context.service';
import { IntConnectorsService } from '../connectors/int-connectors.service';
import { IntSyncService } from '../sync/int-sync.service';
import { delimited, resolveDelimiter } from '../lib/files';
import { isValidIban, maskIban, resolveIban } from '../lib/iban';
import { centsToString, toCents } from '../lib/money';
import { sha256 } from '../lib/bio';

const PAID = new Set(['PAGO', 'PAID', 'OK', 'ACEITE', 'ACCEPTED', 'CONFIRMADO']);
const REJECTED = new Set(['REJEITADO', 'REJECTED', 'ERRO', 'ERROR', 'RECUSADO', 'FALHOU']);

type BatchWithLines = Prisma.IntPaymentBatchGetPayload<{ include: { lines: true } }>;

@Injectable()
export class IntBankService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
    private readonly connectors: IntConnectorsService,
    private readonly sync: IntSyncService,
  ) {}

  private cents(d: Prisma.Decimal | number | string): number {
    return Math.round(Number(d) * 100);
  }

  private summary(b: Prisma.IntPaymentBatchGetPayload<object>) {
    return {
      id: b.id,
      reference: b.reference,
      type: b.type,
      status: b.status,
      totalAmount: b.totalAmount.toString(),
      currency: b.currency,
      totalLines: b.totalLines,
      payrollRunId: b.payrollRunId,
      preparedById: b.preparedById,
      approvedById: b.approvedById,
      approvedAt: b.approvedAt,
      sentAt: b.sentAt,
      fileGenerated: !!b.fileGeneratedAt,
      fileHash: b.fileHash,
      returnImportedAt: b.returnImportedAt,
      createdAt: b.createdAt,
    };
  }

  async list(q: BatchQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const page = q.page ?? 1;
    const limit = q.limit ?? 25;
    const where: Prisma.IntPaymentBatchWhereInput = {
      tenantId,
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.intPaymentBatch.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.intPaymentBatch.count({ where }),
    ]);
    return paged(
      rows.map(r => this.summary(r)),
      total,
      page,
      limit,
    );
  }

  private async load(id: string): Promise<BatchWithLines> {
    const tenantId = await this.ctx.tenantId();
    const b = await this.prisma.intPaymentBatch.findFirst({
      where: { id, tenantId },
      include: { lines: { orderBy: { beneficiary: 'asc' } } },
    });
    if (!b) throw new NotFoundException('Lote não encontrado.');
    return b;
  }

  async detail(userId: number, id: string) {
    const b = await this.load(id);
    const users = await this.prisma.user.findMany({
      where: { id: { in: b.lines.map(l => l.userId) } },
      select: { id: true, fullName: true },
    });
    const names = new Map(users.map(u => [u.id, u.fullName]));
    // Quem na folha ficou de fora (sem IBAN válido ou valor nulo) — para o RH corrigir e criar novo lote.
    const excluded = b.payrollRunId && b.status === 'DRAFT' ? await this.excludedOf(b) : [];
    await this.audit.log(userId, 'PAYMENT_BATCH_VIEWED', INT_AUDIT.PAYMENT_BATCH, id);
    return {
      ...this.summary(b),
      lines: b.lines.map(l => ({
        id: l.id,
        userId: l.userId,
        fullName: names.get(l.userId) ?? null,
        iban: maskIban(decryptPii(l.ibanEnc) ?? ''),
        amount: l.amount.toString(),
        status: l.status,
        rejectionReason: l.rejectionReason,
      })),
      excluded,
      paid: b.lines.filter(l => l.status === 'PAID').length,
      rejected: b.lines.filter(l => l.status === 'REJECTED').length,
    };
  }

  private async excludedOf(b: BatchWithLines) {
    const included = new Set(b.lines.map(l => l.userId));
    const slips = await this.prisma.payslip.findMany({
      where: { runId: b.payrollRunId! },
      select: {
        userId: true,
        netSalary: true,
        user: { select: { fullName: true, iban: true, nib: true } },
      },
    });
    return slips
      .filter(s => !included.has(s.userId))
      .map(s => ({
        userId: s.userId,
        fullName: s.user.fullName,
        reason: s.netSalary <= 0 ? 'Valor líquido nulo' : 'IBAN/NIB em falta ou inválido',
      }));
  }

  async create(userId: number, dto: CreateBatchDto) {
    const tenantId = await this.ctx.tenantId();
    const connector = dto.connectorId
      ? await this.connectors.open(dto.connectorId)
      : await this.connectors.getActive('BANK');
    if (!connector || connector.category !== 'BANK') {
      throw new BadRequestException('Configure e ative um conector bancário antes de criar lotes.');
    }
    const run = await this.prisma.payrollRun.findUnique({
      where: { id: dto.payrollRunId },
      include: {
        payslips: {
          select: {
            userId: true,
            netSalary: true,
            user: { select: { fullName: true, iban: true, nib: true } },
          },
        },
      },
    });
    if (!run) throw new NotFoundException('Folha de salários não encontrada.');
    if (run.status !== 'APPROVED' && run.status !== 'PUBLISHED') {
      throw new BadRequestException('Só se geram pagamentos de folhas aprovadas ou publicadas.');
    }
    const active = await this.prisma.intPaymentBatch.findFirst({
      where: { tenantId, payrollRunId: run.id, status: { not: 'REJECTED' } },
      select: { reference: true },
    });
    if (active) {
      throw new ConflictException(
        `Já existe o lote «${active.reference}» para esta folha. Correções fazem-se com um novo lote só depois de rejeitado.`,
      );
    }
    const lines: {
      userId: number;
      ibanEnc: string;
      beneficiary: string;
      amount: Prisma.Decimal;
    }[] = [];
    let totalCents = 0;
    for (const s of run.payslips) {
      const cents = toCents(s.netSalary);
      const iban = resolveIban(decryptPii(s.user.iban), decryptPii(s.user.nib));
      if (cents <= 0 || !iban) continue;
      totalCents += cents;
      lines.push({
        userId: s.userId,
        ibanEnc: encryptPii(iban) as string,
        beneficiary: s.user.fullName.slice(0, 140),
        amount: new Prisma.Decimal(centsToString(cents)),
      });
    }
    if (lines.length === 0) {
      throw new BadRequestException(
        'Nenhum colaborador da folha tem IBAN/NIB válido e valor a pagar.',
      );
    }
    const reference = (dto.reference?.trim() || `SALARIOS-${run.period}`).slice(0, 60);
    try {
      const b = await this.prisma.intPaymentBatch.create({
        data: {
          tenantId,
          connectorId: connector.id,
          payrollRunId: run.id,
          reference,
          totalAmount: new Prisma.Decimal(centsToString(totalCents)),
          totalLines: lines.length,
          idempotencyKey: `PAY:${run.id}:${Date.now()}`,
          preparedById: userId,
          lines: { create: lines },
        },
        include: { lines: true },
      });
      await this.audit.log(userId, 'PAYMENT_BATCH_CREATED', INT_AUDIT.PAYMENT_BATCH, b.id, {
        payrollRunId: run.id,
        lines: lines.length,
        excluded: run.payslips.length - lines.length,
      });
      return { ...this.summary(b), excludedCount: run.payslips.length - lines.length };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Já existe um lote com esta referência.');
      }
      throw e;
    }
  }

  async discard(userId: number, id: string) {
    const b = await this.load(id);
    if (b.status !== 'DRAFT') {
      throw new ConflictException(
        'Só rascunhos podem ser eliminados; um lote aprovado é imutável.',
      );
    }
    if (b.preparedById !== userId) {
      throw new ForbiddenException('Só quem preparou o lote o pode eliminar.');
    }
    await this.prisma.intPaymentBatch.delete({ where: { id } });
    await this.audit.log(userId, 'PAYMENT_BATCH_DISCARDED', INT_AUDIT.PAYMENT_BATCH, id);
    return { deleted: true };
  }

  async approve(userId: number, id: string) {
    const b = await this.load(id);
    if (b.status !== 'DRAFT') throw new ConflictException('Só um rascunho pode ser aprovado.');
    if (b.preparedById === userId) {
      throw new ForbiddenException('Dupla aprovação: quem preparou o lote não o pode aprovar.');
    }
    // Revalida antes de congelar: soma das linhas = total e todos os IBAN válidos.
    const sum = b.lines.reduce((acc, l) => acc + this.cents(l.amount), 0);
    if (sum !== this.cents(b.totalAmount) || b.lines.length !== b.totalLines) {
      throw new BadRequestException('A soma das linhas não corresponde ao total do lote.');
    }
    const bad = b.lines.filter(l => !isValidIban(decryptPii(l.ibanEnc) ?? ''));
    if (bad.length > 0) throw new BadRequestException(`${bad.length} linha(s) com IBAN inválido.`);
    const claimed = await this.prisma.intPaymentBatch.updateMany({
      where: { id, status: 'DRAFT' },
      data: { status: 'APPROVED', approvedById: userId, approvedAt: new Date() },
    });
    if (claimed.count === 0) throw new ConflictException('O lote já foi aprovado.');
    await this.audit.log(userId, 'PAYMENT_BATCH_APPROVED', INT_AUDIT.PAYMENT_BATCH, id, {
      total: b.totalAmount.toString(),
      lines: b.totalLines,
    });
    return this.summary(await this.load(id));
  }

  async generateFile(userId: number, id: string) {
    const b = await this.load(id);
    if (b.status === 'DRAFT')
      throw new ConflictException('Aprove o lote antes de gerar o ficheiro.');
    if (b.status === 'REJECTED') throw new ConflictException('Este lote foi rejeitado.');
    const filename = `${b.reference.replace(/[^\w.-]+/g, '_')}.csv`;
    let content: string;
    if (b.fileContentEnc) {
      // Ficheiro já gerado: devolve-se o mesmo (imutável), verificando a integridade.
      content = decryptPii(b.fileContentEnc) ?? '';
      if (sha256(content) !== b.fileHash) {
        throw new ConflictException('O ficheiro guardado falhou a verificação de integridade.');
      }
    } else {
      const connector = b.connectorId ? await this.connectors.open(b.connectorId) : null;
      const delimiter = resolveDelimiter(connector?.config.delimiter);
      content = delimited(
        ['referencia', 'iban', 'beneficiario', 'valor', 'moeda', 'descricao'],
        b.lines.map(l => [
          l.id,
          decryptPii(l.ibanEnc),
          l.beneficiary,
          centsToString(this.cents(l.amount)),
          b.currency,
          b.reference,
        ]),
        delimiter,
      );
      await this.prisma.intPaymentBatch.update({
        where: { id },
        data: {
          fileContentEnc: encryptPii(content),
          fileHash: sha256(content),
          fileGeneratedAt: new Date(),
        },
      });
    }
    await this.audit.log(userId, 'PAYMENT_FILE_DOWNLOADED', INT_AUDIT.PAYMENT_BATCH, id, {
      hash: sha256(content),
    });
    return { filename, content, hash: sha256(content) };
  }

  async send(userId: number, id: string) {
    const b = await this.load(id);
    if (b.status === 'SENT') return this.summary(b); // idempotente: não se envia duas vezes
    if (b.status !== 'APPROVED')
      throw new ConflictException('Só lotes aprovados podem ser enviados.');
    if (!b.fileGeneratedAt)
      throw new BadRequestException('Gere o ficheiro de pagamentos antes de enviar.');
    const claimed = await this.prisma.intPaymentBatch.updateMany({
      where: { id, status: 'APPROVED' },
      data: { status: 'SENT', sentById: userId, sentAt: new Date() },
    });
    if (claimed.count === 0) return this.summary(await this.load(id));
    await this.sync.recordCompleted({
      userId,
      connectorId: b.connectorId,
      direction: 'PUSH',
      entity: 'PAYMENTS',
      idempotencyKey: `PAYSEND:${id}`,
      total: b.totalLines,
      ok: b.totalLines,
      errors: [],
      summary: { reference: b.reference, total: b.totalAmount.toString(), mode: 'FILE' },
    });
    await this.audit.log(userId, 'PAYMENT_BATCH_SENT', INT_AUDIT.PAYMENT_BATCH, id, {
      total: b.totalAmount.toString(),
      lines: b.totalLines,
    });
    return this.summary(await this.load(id));
  }

  async importReturn(userId: number, id: string, dto: ImportReturnDto) {
    const b = await this.load(id);
    if (b.status !== 'SENT' && b.status !== 'PARTIAL') {
      throw new ConflictException('O retorno só pode ser importado depois de o lote ser enviado.');
    }
    const { items } = rowsToObjects(parseCsv(dto.content));
    const byId = new Map(b.lines.map(l => [l.id, l]));
    const errors: { reference: string; message: string }[] = [];
    let applied = 0;
    for (const [i, row] of items.entries()) {
      const ref = row.referencia ?? row.reference ?? '';
      const state = (row.estado ?? row.status ?? '').trim().toUpperCase();
      const line = byId.get(ref);
      if (!line) {
        errors.push({
          reference: ref || `linha ${i + 2}`,
          message: 'Referência desconhecida neste lote.',
        });
        continue;
      }
      const next = PAID.has(state) ? 'PAID' : REJECTED.has(state) ? 'REJECTED' : null;
      if (!next) {
        errors.push({ reference: ref, message: `Estado «${state}» não reconhecido.` });
        continue;
      }
      await this.prisma.intPaymentBatchLine.update({
        where: { id: line.id },
        data: {
          status: next,
          rejectionReason:
            next === 'REJECTED'
              ? ((row.motivo ?? row.reason ?? null)?.slice(0, 200) ?? null)
              : null,
        },
      });
      line.status = next;
      applied++;
    }
    const paid = b.lines.filter(l => l.status === 'PAID').length;
    const rej = b.lines.filter(l => l.status === 'REJECTED').length;
    const status =
      paid === b.lines.length ? 'CONFIRMED' : rej === b.lines.length ? 'REJECTED' : 'PARTIAL';
    await this.prisma.intPaymentBatch.update({
      where: { id },
      data: { status, returnImportedAt: new Date() },
    });
    await this.sync.recordCompleted({
      userId,
      connectorId: b.connectorId,
      direction: 'PULL',
      entity: 'PAYMENT_RETURN',
      total: items.length,
      ok: applied,
      errors,
      summary: { reference: b.reference, paid, rejected: rej },
    });
    await this.audit.log(userId, 'PAYMENT_RETURN_IMPORTED', INT_AUDIT.PAYMENT_BATCH, id, {
      paid,
      rejected: rej,
    });
    return { status, paid, rejected: rej, pending: b.lines.length - paid - rej, errors };
  }

  async overview() {
    const tenantId = await this.ctx.tenantId();
    const [pendingApproval, pendingSend, inFlight] = await Promise.all([
      this.prisma.intPaymentBatch.count({ where: { tenantId, status: 'DRAFT' } }),
      this.prisma.intPaymentBatch.count({ where: { tenantId, status: 'APPROVED' } }),
      this.prisma.intPaymentBatch.count({
        where: { tenantId, status: { in: ['SENT', 'PARTIAL'] } },
      }),
    ]);
    return { pendingApproval, pendingSend, inFlight };
  }
}
