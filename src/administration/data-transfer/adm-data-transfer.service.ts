// src/administration/data-transfer/adm-data-transfer.service.ts
// 20.10 Importação/exportação. Fluxo: modelo → carregar → (mapear) → VALIDAR sem gravar →
// confirmar → processar em segundo plano em lotes (transação por lote) → relatório de erros.
// Nunca sobrescreve sem escolha explícita (SKIP/UPDATE). Fórmulas (=,+,-,@) são recusadas na
// importação e neutralizadas na exportação. Exportar dados pessoais fica no Audit Trail.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UnitType } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService } from '../../users/users.service';
import {
  ADM_AUDIT,
  MAX_IMPORT_ROWS,
  TRANSFER_RETENTION_DAYS,
  TransferEntity,
} from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { AdmContextService } from '../adm-context.service';
import { ExportDto, ImportValidateDto } from '../adm.dto';
import { parseCsv, rowsToObjects, safeCell, toCsv } from '../lib/csv';
import {
  ENTITY_COLUMNS,
  ImportContext,
  RowError,
  ValidRow,
  applyMapping,
  templateFor,
  validateRows,
} from '../lib/import-validate';

const BATCH = 100;
const MAX_STORED_ERRORS = 1000;
const MAX_FILE_BYTES = 6 * 1024 * 1024;

export interface BinaryFile {
  buffer: Buffer;
  mime: string;
  filename: string;
}

@Injectable()
export class AdmDataTransferService {
  private readonly log = new Logger(AdmDataTransferService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
    private readonly audit: AdmAuditService,
    private readonly users: UsersService,
  ) {}

  // ── Modelos de ficheiro ─────────────────────────────────────────────────
  async template(entity: string, format: 'CSV' | 'XLSX'): Promise<BinaryFile> {
    const e = this.entityOf(entity);
    const t = templateFor(e);
    return this.file(e.toLowerCase() + '-modelo', format, t.headers, [t.example]);
  }

  // ── Importação: validar (sem gravar) ────────────────────────────────────
  async validate(user: CurrentUserData, dto: ImportValidateDto) {
    const entity = this.entityOf(dto.entity);
    const tenantId = await this.ctx.tenantId();
    const raw = await this.readRows(dto.format, dto.content);
    if (raw.length < 2)
      throw new BadRequestException('O ficheiro está vazio ou só tem o cabeçalho.');
    if (raw.length - 1 > MAX_IMPORT_ROWS) {
      throw new BadRequestException(`O ficheiro excede o limite de ${MAX_IMPORT_ROWS} linhas.`);
    }
    const { headers, items } = rowsToObjects(raw);
    const mapped = applyMapping(items, dto.mapping);
    const required = ENTITY_COLUMNS[entity].filter(c => c.required).map(c => c.key);
    const available = new Set(
      dto.mapping && Object.keys(dto.mapping).length
        ? Object.values(dto.mapping).map(v => v.toLowerCase())
        : headers,
    );
    const missing = required.filter(r => !available.has(r));
    if (missing.length) {
      throw new BadRequestException(`Faltam colunas obrigatórias: ${missing.join(', ')}.`);
    }
    const context = await this.buildContext(entity, dto.mode, tenantId);
    const { rows, errors } = validateRows(entity, mapped, context);
    const job = await this.prisma.admDataTransferJob.create({
      data: {
        tenantId,
        direction: 'IMPORT',
        entity,
        format: dto.format,
        status: 'VALIDATED',
        mode: dto.mode,
        totalRows: mapped.length,
        okRows: rows.length,
        errorRows: new Set(errors.map(e => e.line)).size,
        errors: errors.slice(0, MAX_STORED_ERRORS) as unknown as Prisma.InputJsonValue,
        payload: rows as unknown as Prisma.InputJsonValue,
        createdById: user.id,
        expiresAt: this.expiry(),
      },
    });
    await this.audit.log(user.id, 'ADM_IMPORT_VALIDATE', ADM_AUDIT.TRANSFER, job.id, {
      entity,
      rows: mapped.length,
      errors: errors.length,
    });
    return {
      jobId: job.id,
      totalRows: mapped.length,
      toCreate: rows.filter(r => r.action === 'CREATE').length,
      toUpdate: rows.filter(r => r.action === 'UPDATE').length,
      toSkip: rows.filter(r => r.action === 'SKIP').length,
      errorRows: job.errorRows,
      errors: errors.slice(0, 200),
      columns: headers,
    };
  }

  /** Confirma e processa em segundo plano. Devolve já o job (o cliente consulta o estado). */
  async confirm(user: CurrentUserData, jobId: string) {
    const tenantId = await this.ctx.tenantId();
    const claimed = await this.prisma.admDataTransferJob.updateMany({
      where: { id: jobId, tenantId, direction: 'IMPORT', status: 'VALIDATED' },
      data: { status: 'RUNNING' },
    });
    if (claimed.count === 0) {
      const exists = await this.prisma.admDataTransferJob.count({ where: { id: jobId, tenantId } });
      if (!exists) throw new NotFoundException('Importação não encontrada.');
      throw new ConflictException('Esta importação já foi confirmada ou não está validada.');
    }
    const job = await this.prisma.admDataTransferJob.findUniqueOrThrow({ where: { id: jobId } });
    await this.audit.log(user.id, 'ADM_IMPORT_CONFIRM', ADM_AUDIT.TRANSFER, jobId, {
      entity: job.entity,
    });
    void this.run(user, job.id).catch(err =>
      this.log.error(`Importação ${job.id} falhou: ${(err as Error).message}`),
    );
    return this.summary(job);
  }

  private async run(user: CurrentUserData, jobId: string) {
    const job = await this.prisma.admDataTransferJob.findUniqueOrThrow({ where: { id: jobId } });
    const rows = (job.payload ?? []) as unknown as ValidRow[];
    const entity = job.entity as TransferEntity;
    const errors: RowError[] = ((job.errors ?? []) as unknown as RowError[]).slice();
    let ok = 0;
    try {
      const todo = rows.filter(r => r.action !== 'SKIP');
      const ordered =
        entity === 'DEPARTMENTS' || entity === 'UNITS' ? await this.orderByParent(todo) : todo;
      // Utilizadores: o fluxo normal de criação tem as suas próprias transações (convite, plano),
      // por isso processam-se linha a linha, sem transação de lote.
      const step = entity === 'USERS' ? 1 : BATCH;
      for (let i = 0; i < ordered.length; i += step) {
        const batch = ordered.slice(i, i + step);
        // Transação por lote: se o lote falhar, repete-se linha a linha para isolar o erro.
        try {
          if (entity === 'USERS')
            await this.apply(this.prisma, entity, batch[0], job.tenantId, user);
          else {
            await this.prisma.$transaction(async tx => {
              for (const r of batch) await this.apply(tx, entity, r, job.tenantId, user);
            });
          }
          ok += batch.length;
        } catch (e) {
          if (entity === 'USERS') {
            errors.push({ line: batch[0].line, message: this.friendly(e) });
            continue;
          }
          for (const r of batch) {
            try {
              await this.prisma.$transaction(tx => this.apply(tx, entity, r, job.tenantId, user));
              ok++;
            } catch (e) {
              errors.push({ line: r.line, message: this.friendly(e) });
            }
          }
        }
      }
      await this.prisma.admDataTransferJob.update({
        where: { id: jobId },
        data: {
          status: 'DONE',
          okRows: ok,
          errorRows: new Set(errors.map(e => e.line)).size,
          errors: errors.slice(0, MAX_STORED_ERRORS) as unknown as Prisma.InputJsonValue,
          payload: Prisma.DbNull,
          finishedAt: new Date(),
        },
      });
      await this.audit.log(user.id, 'ADM_IMPORT_DONE', ADM_AUDIT.TRANSFER, jobId, {
        entity,
        ok,
        errors: errors.length,
      });
    } catch (e) {
      await this.prisma.admDataTransferJob.update({
        where: { id: jobId },
        data: {
          status: 'FAILED',
          payload: Prisma.DbNull,
          finishedAt: new Date(),
          errors: [{ line: 0, message: this.friendly(e) }],
        },
      });
      throw e;
    }
  }

  private async apply(
    tx: Prisma.TransactionClient,
    entity: TransferEntity,
    r: ValidRow,
    tenantId: string,
    user: CurrentUserData,
  ) {
    const d = r.data;
    const s = (k: string) => (d[k] === null || d[k] === undefined ? undefined : String(d[k]));
    if (entity === 'DEPARTMENTS') {
      const parent = s('parentcode')
        ? await tx.department.findFirst({
            where: { code: { equals: s('parentcode'), mode: 'insensitive' } },
            select: { id: true },
          })
        : null;
      const data = {
        name: s('name'),
        acronym: s('acronym'),
        costCenter: s('costcenter'),
        parentId: parent?.id ?? null,
        ...(typeof d.active === 'boolean' ? { active: d.active } : {}),
      };
      if (r.action === 'CREATE') await tx.department.create({ data: { code: s('code'), ...data } });
      else
        await tx.department.updateMany({
          where: { code: { equals: s('code'), mode: 'insensitive' } },
          data,
        });
    } else if (entity === 'UNITS') {
      const parent = s('parentcode')
        ? await tx.unit.findFirst({
            where: { code: { equals: s('parentcode'), mode: 'insensitive' } },
            select: { id: true },
          })
        : null;
      const data = {
        name: s('name'),
        type: s('type') as UnitType,
        parentId: parent?.id ?? null,
        province: s('province'),
        city: s('city'),
        country: s('country'),
        address: s('address'),
        phone: s('phone'),
        email: s('email'),
      };
      if (r.action === 'CREATE') await tx.unit.create({ data: { code: s('code'), ...data } });
      else
        await tx.unit.updateMany({
          where: { code: { equals: s('code'), mode: 'insensitive' } },
          data,
        });
    } else if (entity === 'FACILITIES') {
      const data = {
        type: s('type'),
        address: s('address'),
        capacity: typeof d.capacity === 'number' ? d.capacity : undefined,
        latitude: typeof d.latitude === 'number' ? d.latitude : undefined,
        longitude: typeof d.longitude === 'number' ? d.longitude : undefined,
      };
      await tx.admFacility.upsert({
        where: { tenantId_name: { tenantId, name: s('name') } },
        update: r.action === 'UPDATE' ? data : {},
        create: { tenantId, name: s('name'), ...data },
      });
    } else {
      const dep = s('departmentcode')
        ? await tx.department.findFirst({
            where: { code: { equals: s('departmentcode'), mode: 'insensitive' } },
            select: { id: true },
          })
        : null;
      const unit = s('unitcode')
        ? await tx.unit.findFirst({
            where: { code: { equals: s('unitcode'), mode: 'insensitive' } },
            select: { id: true },
          })
        : null;
      if (r.action === 'CREATE') {
        const role = s('role')
          ? await tx.role.findFirst({ where: { name: s('role') }, select: { id: true } })
          : await tx.role.findFirst({ where: { name: 'COLABORADOR' }, select: { id: true } });
        // Reutiliza o fluxo normal (política de e-mail, limite do plano, convite: sem palavra-passe).
        await this.users.create(
          {
            fullName: s('fullname'),
            email: s('email'),
            employeeNumber: s('employeenumber'),
            phone: s('phone'),
            roleId: role?.id,
            departmentId: dep?.id,
            unitId: unit?.id,
          },
          user.id,
          { actorRole: user.role?.name },
        );
      } else {
        // UPDATE: nunca muda perfil nem e-mail (evita escalada de privilégios por ficheiro).
        await tx.user.updateMany({
          where: { email: s('email') },
          data: {
            fullName: s('fullname'),
            ...(s('phone') ? { phone: s('phone') } : {}),
            ...(s('employeenumber') ? { employeeNumber: s('employeenumber') } : {}),
            ...(dep ? { departmentId: dep.id } : {}),
            ...(unit ? { unitId: unit.id } : {}),
          },
        });
      }
    }
  }

  /** Cria primeiro os pais (para o `parentcode` já existir quando o filho é aplicado). */
  private orderByParent(rows: ValidRow[]): ValidRow[] {
    const byCode = new Map(rows.map(r => [String(r.data.code), r]));
    const out: ValidRow[] = [];
    const done = new Set<string>();
    const visit = (r: ValidRow, depth = 0) => {
      const code = String(r.data.code);
      if (done.has(code) || depth > 50) return;
      const p = r.data.parentcode ? byCode.get(String(r.data.parentcode)) : undefined;
      if (p) visit(p, depth + 1);
      done.add(code);
      out.push(r);
    };
    rows.forEach(r => visit(r));
    return out;
  }

  // ── Consulta ────────────────────────────────────────────────────────────
  async list(page = 1, limit = 20) {
    const tenantId = await this.ctx.tenantId();
    const where = { tenantId };
    const [total, rows] = await Promise.all([
      this.prisma.read.admDataTransferJob.count({ where }),
      this.prisma.read.admDataTransferJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          direction: true,
          entity: true,
          format: true,
          status: true,
          mode: true,
          totalRows: true,
          okRows: true,
          errorRows: true,
          createdAt: true,
          finishedAt: true,
          createdById: true,
        },
      }),
    ]);
    return {
      data: rows,
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async get(id: string) {
    const job = await this.mustGet(id);
    return {
      ...this.summary(job),
      errors: ((job.errors ?? []) as unknown as RowError[]).slice(0, 200),
    };
  }

  async errorsReport(id: string): Promise<BinaryFile> {
    const job = await this.mustGet(id);
    const errs = (job.errors ?? []) as unknown as RowError[];
    const csv = toCsv(
      ['linha', 'campo', 'erro'],
      errs.map(e => [e.line, e.field ?? '', e.message]),
    );
    return {
      buffer: Buffer.from(csv, 'utf8'),
      mime: 'text/csv; charset=utf-8',
      filename: `erros-${job.entity.toLowerCase()}-${job.id.slice(-6)}.csv`,
    };
  }

  // ── Exportação ──────────────────────────────────────────────────────────
  async export(user: CurrentUserData, dto: ExportDto): Promise<BinaryFile> {
    const entity = this.entityOf(dto.entity);
    const tenantId = await this.ctx.tenantId();
    const { headers, rows } = await this.exportRows(entity);
    const file = await this.file(entity.toLowerCase(), dto.format, headers, rows);
    const job = await this.prisma.admDataTransferJob.create({
      data: {
        tenantId,
        direction: 'EXPORT',
        entity,
        format: dto.format,
        status: 'DONE',
        totalRows: rows.length,
        okRows: rows.length,
        errorRows: 0,
        createdById: user.id,
        finishedAt: new Date(),
        expiresAt: this.expiry(),
      },
    });
    // Dados pessoais exportados: fica sempre registado (quem, o quê, quantas linhas).
    await this.audit.log(user.id, 'ADM_EXPORT', ADM_AUDIT.TRANSFER, job.id, {
      entity,
      format: dto.format,
      rows: rows.length,
      personalData: entity === 'USERS',
    });
    return file;
  }

  private async exportRows(
    entity: TransferEntity,
  ): Promise<{ headers: string[]; rows: unknown[][] }> {
    const take = 50_000;
    if (entity === 'DEPARTMENTS') {
      const d = await this.prisma.read.department.findMany({
        orderBy: { code: 'asc' },
        take,
        select: {
          code: true,
          name: true,
          acronym: true,
          costCenter: true,
          active: true,
          parentId: true,
        },
      });
      const code = new Map(
        (await this.prisma.read.department.findMany({ select: { id: true, code: true } })).map(
          x => [x.id, x.code],
        ),
      );
      return {
        headers: ['code', 'name', 'acronym', 'parentcode', 'costcenter', 'active'],
        rows: d.map(x => [
          x.code,
          x.name,
          x.acronym,
          x.parentId ? code.get(x.parentId) : '',
          x.costCenter,
          x.active ? 'sim' : 'não',
        ]),
      };
    }
    if (entity === 'UNITS') {
      const u = await this.prisma.read.unit.findMany({ orderBy: { code: 'asc' }, take });
      const code = new Map(u.map(x => [x.id, x.code]));
      return {
        headers: [
          'code',
          'name',
          'type',
          'parentcode',
          'province',
          'city',
          'country',
          'address',
          'phone',
          'email',
        ],
        rows: u.map(x => [
          x.code,
          x.name,
          x.type,
          x.parentId ? code.get(x.parentId) : '',
          x.province,
          x.city,
          x.country,
          x.address,
          x.phone,
          x.email,
        ]),
      };
    }
    if (entity === 'FACILITIES') {
      const f = await this.prisma.read.admFacility.findMany({
        where: { tenantId: await this.ctx.tenantId() },
        orderBy: { name: 'asc' },
        take,
      });
      return {
        headers: ['name', 'type', 'address', 'capacity', 'latitude', 'longitude'],
        rows: f.map(x => [x.name, x.type, x.address, x.capacity, x.latitude, x.longitude]),
      };
    }
    const users = await this.prisma.read.user.findMany({
      orderBy: { fullName: 'asc' },
      take,
      select: {
        fullName: true,
        email: true,
        employeeNumber: true,
        phone: true,
        hrStatus: true,
        role: { select: { name: true } },
        department: { select: { code: true } },
        unit: { select: { code: true } },
      },
    });
    return {
      headers: [
        'fullname',
        'email',
        'employeenumber',
        'phone',
        'role',
        'departmentcode',
        'unitcode',
        'hrstatus',
      ],
      rows: users.map(u => [
        u.fullName,
        u.email,
        u.employeeNumber,
        u.phone,
        u.role?.name,
        u.department?.code,
        u.unit?.code,
        u.hrStatus,
      ]),
    };
  }

  /** Remove ficheiros/payloads temporários antigos (§20.10: ligação à Retenção). */
  async purgeExpired(): Promise<number> {
    const r = await this.prisma.admDataTransferJob.updateMany({
      where: {
        expiresAt: { lt: new Date() },
        OR: [{ payload: { not: Prisma.DbNull } }, { errors: { not: Prisma.DbNull } }],
      },
      data: { payload: Prisma.DbNull, errors: Prisma.DbNull },
    });
    return r.count;
  }

  // ── Internos ────────────────────────────────────────────────────────────
  private entityOf(e: string): TransferEntity {
    if (!['DEPARTMENTS', 'UNITS', 'FACILITIES', 'USERS'].includes(e))
      throw new BadRequestException('Entidade inválida.');
    return e as TransferEntity;
  }

  private expiry(): Date {
    return new Date(Date.now() + TRANSFER_RETENTION_DAYS * 86_400_000);
  }

  private friendly(e: unknown): string {
    const msg = e instanceof Error ? e.message : 'Erro desconhecido';
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      return e.code === 'P2002'
        ? 'Já existe um registo com estes dados.'
        : 'Não foi possível gravar este registo.';
    }
    // Nunca expor mensagens cruas do Prisma/SQL.
    return /prisma|invocation|SELECT|INSERT/i.test(msg)
      ? 'Não foi possível gravar este registo.'
      : msg.slice(0, 200);
  }

  private summary(job: {
    id: string;
    direction: string;
    entity: string;
    format: string;
    status: string;
    mode: string | null;
    totalRows: number | null;
    okRows: number | null;
    errorRows: number | null;
    createdAt: Date;
    finishedAt: Date | null;
  }) {
    const {
      id,
      direction,
      entity,
      format,
      status,
      mode,
      totalRows,
      okRows,
      errorRows,
      createdAt,
      finishedAt,
    } = job;
    return {
      id,
      direction,
      entity,
      format,
      status,
      mode,
      totalRows,
      okRows,
      errorRows,
      createdAt,
      finishedAt,
    };
  }

  private async mustGet(id: string) {
    const tenantId = await this.ctx.tenantId();
    const job = await this.prisma.read.admDataTransferJob.findFirst({ where: { id, tenantId } });
    if (!job) throw new NotFoundException('Importação não encontrada.');
    return job;
  }

  private async readRows(format: 'CSV' | 'XLSX', content: string): Promise<string[][]> {
    if (content.length > MAX_FILE_BYTES * 1.4)
      throw new BadRequestException('Ficheiro demasiado grande.');
    if (format === 'CSV') {
      const rows = parseCsv(content);
      // O download do frontend acrescenta o nome da organização na 1.ª linha: ignora-se (1 célula só).
      const nonEmpty = (r: string[]) => r.filter(c => c.trim()).length;
      return rows.length > 1 && nonEmpty(rows[0]) === 1 && nonEmpty(rows[1]) > 1
        ? rows.slice(1)
        : rows;
    }
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.from(content, 'base64') as unknown as ExcelJS.Buffer);
      const ws = wb.worksheets[0];
      if (!ws) throw new Error('sem folhas');
      const out: string[][] = [];
      ws.eachRow({ includeEmpty: false }, row => {
        const cells: string[] = [];
        for (let c = 1; c <= ws.columnCount; c++) cells.push(row.getCell(c).text ?? '');
        if (cells.some(c => c.trim())) out.push(cells);
      });
      return out;
    } catch {
      throw new BadRequestException('Não foi possível ler o ficheiro XLSX.');
    }
  }

  private async file(
    name: string,
    format: 'CSV' | 'XLSX',
    headers: string[],
    rows: readonly (readonly unknown[])[],
  ): Promise<BinaryFile> {
    if (format === 'CSV') {
      return {
        buffer: Buffer.from(toCsv(headers, rows), 'utf8'),
        mime: 'text/csv; charset=utf-8',
        filename: `${name}.csv`,
      };
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Dados');
    ws.addRow(headers);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) ws.addRow(r.map(c => safeCell(c)));
    const buf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buf),
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: `${name}.xlsx`,
    };
  }

  private async buildContext(
    entity: TransferEntity,
    mode: 'SKIP' | 'UPDATE',
    tenantId: string,
  ): Promise<ImportContext> {
    if (entity === 'DEPARTMENTS') {
      const all = await this.prisma.read.department.findMany({
        select: { id: true, code: true, parentId: true },
      });
      const code = new Map(all.map(d => [d.id, d.code.toUpperCase()]));
      return {
        mode,
        existing: new Set(all.map(d => d.code.toLowerCase())),
        parentOf: new Map(
          all.map(d => [d.code.toUpperCase(), d.parentId ? (code.get(d.parentId) ?? null) : null]),
        ),
      };
    }
    if (entity === 'UNITS') {
      const all = await this.prisma.read.unit.findMany({
        select: { id: true, code: true, parentId: true, type: true, isActive: true },
      });
      const code = new Map(all.map(u => [u.id, u.code.toUpperCase()]));
      const hq = all.find(u => u.type === 'HEADQUARTERS' && u.isActive);
      return {
        mode,
        existing: new Set(all.map(u => u.code.toLowerCase())),
        parentOf: new Map(
          all.map(u => [u.code.toUpperCase(), u.parentId ? (code.get(u.parentId) ?? null) : null]),
        ),
        hqCode: hq ? hq.code.toUpperCase() : null,
      };
    }
    if (entity === 'FACILITIES') {
      const f = await this.prisma.read.admFacility.findMany({
        where: { tenantId },
        select: { name: true },
      });
      return { mode, existing: new Set(f.map(x => x.name.toLowerCase())) };
    }
    const [users, roles, deps, units] = await Promise.all([
      this.prisma.read.user.findMany({ select: { email: true, employeeNumber: true } }),
      this.prisma.read.role.findMany({ select: { name: true } }),
      this.prisma.read.department.findMany({ select: { code: true } }),
      this.prisma.read.unit.findMany({ select: { code: true } }),
    ]);
    return {
      mode,
      existing: new Set(users.map(u => u.email.toLowerCase())),
      roles: new Set(roles.map(r => r.name.toUpperCase())),
      departmentCodes: new Set(deps.map(d => d.code.toUpperCase())),
      unitCodes: new Set(units.map(u => u.code.toUpperCase())),
      employeeNumbers: new Map(
        users.filter(u => u.employeeNumber).map(u => [u.employeeNumber, u.email.toLowerCase()]),
      ),
    };
  }
}
