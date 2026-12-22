// Testes da 16.9 com Prisma, uploads e gateway simulados — nunca chama o fornecedor real.
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import { DocumentProcessingService } from './document-processing.service';

const colab = { id: 9, role: { id: 2, name: 'COLABORADOR' } } as CurrentUserData;
const rh = { id: 1, role: { id: 1, name: 'RH' } } as CurrentUserData;
const auditor = { id: 5, role: { id: 4, name: 'AUDITOR' } } as CurrentUserData;

const BI_TEXT = `BILHETE DE IDENTIDADE
Nome: Ana Maria da Silva
Número do documento: 004567890LA041
Data de nascimento: 12/03/1990
Data de validade: 01/02/2090
Naturalidade: Luanda Filiação: José da Silva`;

const CERT_TEXT = `CERTIFICADO DE FORMAÇÃO
Certifica-se que Ana Maria da Silva concluiu com aproveitamento o curso Excel Avançado
com carga horária de 40 horas, ministrado pela Academia Horizonte.
Data de emissão: 05/04/2024`;

interface Opts {
  text?: string;
  enabled?: boolean;
  killSwitch?: boolean;
  gateway?: unknown;
  duplicate?: boolean;
  row?: Record<string, unknown> | null;
}

function build(o: Opts = {}) {
  const text = o.text ?? BI_TEXT;
  const created: Record<string, any>[] = [];
  const gateway = { run: jest.fn(async () => o.gateway ?? { ok: false, requestLogId: '' }) };
  const uploads = {
    claim: jest.fn(async (id: string) => {
      if (id === 'bad') throw new NotFoundException('Ficheiro não encontrado.');
      return { id, fileName: 'doc.txt', mimeType: 'text/plain', sha256: 'abc', size: 10 };
    }),
    readForOwner: jest.fn(async () => ({
      meta: { fileName: 'doc.txt', mimeType: 'text/plain' },
      bytes: Buffer.from(text),
    })),
    release: jest.fn(async () => undefined),
  };
  const prisma = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) => ({
        id: where.id,
        fullName: 'Ana Maria da Silva',
        birthDate: new Date('1990-03-12'),
      })),
      findMany: jest.fn(async () => []),
    },
    aiDocumentExtraction: {
      findFirst: jest.fn(async (args: { include?: unknown }) =>
        args.include ? (o.row ?? null) : o.duplicate ? { id: 'old' } : null,
      ),
      findMany: jest.fn(async () => []),
      create: jest.fn(async ({ data }: { data: Record<string, any> }) => {
        created.push(data);
        return {
          ...data,
          createdAt: new Date(),
          reviewedAt: null,
          docTypeConfidence: data.docTypeConfidence,
          fields: data.fields.create.map((f: Record<string, unknown>, i: number) => ({
            id: `f${i}`,
            correctedValue: null,
            ...f,
          })),
        };
      }),
      update: jest.fn(async () => ({})),
    },
    aiExtractedField: {
      update: jest.fn(async () => ({})),
      findFirst: jest.fn(async () => ({
        id: 'f1',
        extractionId: 'e1',
        key: 'documentNumber',
        value: '004567890LA041',
        correctedValue: null,
      })),
    },
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
  const settings = {
    resolveTenantId: async () => 't1',
    get: async () => ({ killSwitch: o.killSwitch ?? false }),
    getFeature: async () => ({ enabled: o.enabled ?? true }),
  };
  const audit = { logEntity: jest.fn(async () => undefined) };
  const prompts = { ensureDefault: jest.fn(async () => undefined) };
  const svc = new DocumentProcessingService(
    prisma as never,
    uploads as never,
    gateway as never,
    settings as never,
    prompts as never,
    audit as never,
  );
  return { svc, prisma, uploads, gateway, audit, created };
}

const pendingRow = (extra: Record<string, unknown> = {}) => ({
  id: 'e1',
  tenantId: 't1',
  uploadedById: 9,
  targetUserId: 9,
  fileName: 'doc.txt',
  fileRef: 'file1',
  docType: 'ID_DOCUMENT',
  docTypeConfidence: 0.9,
  sensitive: true,
  status: 'PENDING_REVIEW',
  reviewedAt: null,
  createdAt: new Date(),
  checks: { warnings: [], sha256: 'abc', mimeType: 'text/plain', usedAi: false, sources: {} },
  fields: [
    {
      id: 'f1',
      key: 'fullName',
      value: 'Ana Silva',
      correctedValue: null,
      confidence: 0.7,
      masked: false,
    },
    {
      id: 'f2',
      key: 'documentNumber',
      value: '004567890LA041',
      correctedValue: null,
      confidence: 0.95,
      masked: true,
    },
  ],
  ...extra,
});

describe('DocumentProcessingService.extract', () => {
  it('BI: classifica e extrai localmente, sem chamar a IA, com o número mascarado', async () => {
    const { svc, gateway, created, audit } = build();
    const r = await svc.extract(colab, { fileId: 'f' });
    expect(gateway.run).not.toHaveBeenCalled();
    expect(r.docType).toBe('ID_DOCUMENT');
    expect(r.sensitive).toBe(true);
    const num = r.fields.find(f => f.key === 'documentNumber');
    expect(num?.value).toBe('••••••••041');
    expect(num?.masked).toBe(true);
    expect(created[0].status).toBe('PENDING_REVIEW');
    expect(audit.logEntity).toHaveBeenCalledWith(
      9,
      'EXTRACT',
      'AiDocumentExtraction',
      expect.any(String),
      expect.objectContaining({ sensitive: true, usedAi: false }),
    );
  });

  it('o texto extraído nunca é guardado', async () => {
    const { svc, created } = build();
    await svc.extract(colab, { fileId: 'f' });
    expect(JSON.stringify(created[0])).not.toContain('Naturalidade');
    expect(JSON.stringify(created[0])).not.toContain('José da Silva');
  });

  it('certificado: a IA só completa campos com valores que existam no documento', async () => {
    const { svc, gateway } = build({
      text: CERT_TEXT,
      gateway: {
        ok: true,
        requestLogId: 'r1',
        data: {
          fields: [
            { key: 'issuer', value: 'Academia Horizonte', confidence: 0.9 },
            { key: 'hours', value: '999', confidence: 0.9 },
          ],
        },
      },
    });
    const r = await svc.extract(colab, { fileId: 'f' });
    expect(gateway.run).toHaveBeenCalledTimes(1);
    const call = (gateway.run.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(call.dataCategories).toEqual(['document_text']);
    expect(r.usedAi).toBe(true);
    expect(r.fields.find(f => f.key === 'issuer')).toMatchObject({
      value: 'Academia Horizonte',
      source: 'AI',
    });
    // «999 horas» não existe no texto: descartado (nada inventado)
    expect(r.fields.find(f => f.key === 'hours')?.value).not.toBe('999');
  });

  it('se a IA falhar, o módulo continua só com regras', async () => {
    const { svc } = build({ text: CERT_TEXT });
    const r = await svc.extract(colab, { fileId: 'f' });
    expect(r.usedAi).toBe(false);
    expect(r.fields.find(f => f.key === 'title')).toBeDefined();
  });

  it('sem texto (imagem/PDF digitalizado) fica ilegível e vai para revisão manual', async () => {
    const { svc } = build({ text: '' });
    const r = await svc.extract(colab, { fileId: 'f' });
    expect(r.warnings.map(w => w.code)).toEqual(['ILLEGIBLE']);
    expect(r.status).toBe('PENDING_REVIEW');
  });

  it('avisa duplicados e inconsistência com o registo', async () => {
    const { svc } = build({
      duplicate: true,
      text: BI_TEXT.replace('Ana Maria da Silva', 'Carlos Pereira'),
    });
    const r = await svc.extract(colab, { fileId: 'f' });
    const codes = r.warnings.map(w => w.code);
    expect(codes).toEqual(expect.arrayContaining(['DUPLICATE', 'INCONSISTENT_NAME']));
  });

  it('colaborador não carrega documentos de outra pessoa; RH sim', async () => {
    const { svc } = build();
    await expect(svc.extract(colab, { fileId: 'f', subjectUserId: 77 })).rejects.toThrow(
      ForbiddenException,
    );
    const r = await svc.extract(rh, { fileId: 'f', subjectUserId: 77 });
    expect(r.subject?.id).toBe(77);
  });

  it('funcionalidade desligada, interruptor ligado e auditor são bloqueados', async () => {
    await expect(build({ enabled: false }).svc.extract(colab, { fileId: 'f' })).rejects.toThrow(
      ForbiddenException,
    );
    await expect(build({ killSwitch: true }).svc.extract(colab, { fileId: 'f' })).rejects.toThrow(
      ForbiddenException,
    );
    await expect(build().svc.extract(auditor, { fileId: 'f' })).rejects.toThrow(ForbiddenException);
  });

  it('liberta o ficheiro se o processamento falhar a seguir à reclamação', async () => {
    const { svc, uploads, prisma } = build();
    prisma.aiDocumentExtraction.create.mockRejectedValueOnce(new Error('db'));
    await expect(svc.extract(colab, { fileId: 'f' })).rejects.toThrow('db');
    expect(uploads.release).toHaveBeenCalledWith('f');
  });
});

describe('DocumentProcessingService.extractBatch', () => {
  it('é reservado ao RH', async () => {
    await expect(build().svc.extractBatch(colab, { fileIds: ['a'] })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('um ficheiro com erro não pára os outros e entra no relatório', async () => {
    const { svc } = build();
    const r = await svc.extractBatch(rh, { fileIds: ['a', 'bad', 'c', 'a'] });
    expect(r.processed).toBe(2);
    expect(r.failed).toBe(1);
    expect(r.items.find(i => i.fileId === 'bad')).toMatchObject({ ok: false });
  });
});

describe('DocumentProcessingService revisão', () => {
  it('quem não tem acesso recebe 404 (sem enumeração)', async () => {
    await expect(build({ row: null }).svc.detail(colab, 'e1')).rejects.toThrow(NotFoundException);
  });

  it('o filtro de visibilidade do colaborador é por autor ou visado', async () => {
    const { svc, prisma } = build({ row: pendingRow() });
    await svc.detail(colab, 'e1');
    const where = (
      prisma.aiDocumentExtraction.findFirst.mock.calls[0] as unknown as [
        { where: Record<string, unknown> },
      ]
    )[0].where;
    expect(where.OR).toEqual([{ uploadedById: 9 }, { targetUserId: 9 }]);
  });

  it('confirmar guarda correcções só nos campos alterados e regista o tipo corrigido', async () => {
    const { svc, prisma, audit } = build({ row: pendingRow() });
    await svc.confirm(colab, 'e1', {
      docType: 'CONTRACT',
      corrections: [
        { fieldId: 'f1', value: 'Ana Maria da Silva' },
        { fieldId: 'f2', value: '004567890LA041' }, // igual: não conta
      ],
    });
    expect(prisma.aiExtractedField.update).toHaveBeenCalledTimes(1);
    expect(prisma.aiExtractedField.update).toHaveBeenCalledWith({
      where: { id: 'f1' },
      data: { correctedValue: 'Ana Maria da Silva' },
    });
    const upd = (
      prisma.aiDocumentExtraction.update.mock.calls[0] as unknown as [{ data: Record<string, any> }]
    )[0].data;
    expect(upd).toMatchObject({ status: 'CONFIRMED', reviewedById: 9, docType: 'CONTRACT' });
    expect(upd.checks).toMatchObject({ fieldsCorrected: 1, docTypeCorrectedTo: 'CONTRACT' });
    expect(audit.logEntity).toHaveBeenCalledWith(
      9,
      'CONFIRM',
      'AiDocumentExtraction',
      'e1',
      expect.any(Object),
    );
  });

  it('rejeita campos de outro documento, valores vazios e extracções já revistas', async () => {
    const { svc } = build({ row: pendingRow() });
    await expect(
      svc.confirm(colab, 'e1', { corrections: [{ fieldId: 'zzz', value: 'x' }] }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.confirm(colab, 'e1', { corrections: [{ fieldId: 'f1', value: '  ' }] }),
    ).rejects.toThrow(BadRequestException);
    const done = build({ row: pendingRow({ status: 'CONFIRMED' }) });
    await expect(done.svc.confirm(colab, 'e1', {})).rejects.toThrow(BadRequestException);
    await expect(done.svc.reject(colab, 'e1', {})).rejects.toThrow(BadRequestException);
  });

  it('só ADMIN/RH revela um campo mascarado, e fica auditado', async () => {
    const { svc, audit } = build();
    await expect(svc.reveal(colab, 'f1')).rejects.toThrow(ForbiddenException);
    const r = await svc.reveal(rh, 'f1');
    expect(r.value).toBe('004567890LA041');
    expect(audit.logEntity).toHaveBeenCalledWith(1, 'REVEAL_FIELD', 'AiDocumentExtraction', 'e1', {
      key: 'documentNumber',
    });
  });
});
