// Upload genérico: validação de entrada, hash calculado no servidor e reclamação por um só dono.
import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UploadsService } from './uploads.service';
import { dataUrl, pdf, png } from '../common/files/file-fixtures';
import { CurrentUserData } from '../common/types/current-user';

jest.mock('../common/helpers/tenant.helper', () => ({
  resolveDefaultTenantId: jest.fn().mockResolvedValue('t1'),
}));

const user = (id = 1): CurrentUserData =>
  ({ id, email: 'x@y.z', active: true, roleId: 1, role: { id: 1, name: 'RH' } }) as CurrentUserData;

function build(findFirst?: unknown, updateCount = 1) {
  const prisma = {
    storedFile: {
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          id: 'f1',
          ...data,
          content: undefined,
          createdAt: new Date(),
          claimedAt: null,
        }),
      ),
      findFirst: jest.fn().mockResolvedValue(findFirst ?? null),
      updateMany: jest.fn().mockResolvedValue({ count: updateCount }),
    },
  };
  const audit = { logEntity: jest.fn().mockResolvedValue(undefined) };
  return { svc: new UploadsService(prisma as never, audit as never), prisma, audit };
}

const dto = (over: Record<string, unknown> = {}) => ({
  fileName: 'prova.pdf',
  dataUrl: dataUrl('application/pdf', pdf('x')),
  purpose: 'LR_DISCIPLINARY_EVIDENCE',
  ...over,
});

describe('UploadsService.upload', () => {
  it('guarda com o SHA-256 calculado pelo servidor sobre os bytes reais', async () => {
    const bytes = pdf('conteudo');
    const { svc, prisma } = build();
    const meta = await svc.upload(
      user(),
      dto({ dataUrl: dataUrl('application/pdf', bytes) }) as never,
    );
    const data = prisma.storedFile.create.mock.calls[0][0].data;
    expect(data.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(data.size).toBe(bytes.length);
    expect(data.mimeType).toBe('application/pdf');
    expect(data.uploadedById).toBe(1);
    expect(meta.id).toBe('f1');
  });

  it('recusa um ficheiro cujo conteúdo não corresponde ao tipo declarado', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.upload(user(), dto({ dataUrl: dataUrl('application/pdf', png()) }) as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.storedFile.create).not.toHaveBeenCalled();
  });

  it('recusa data URL inválido', async () => {
    const { svc } = build();
    await expect(
      svc.upload(user(), dto({ dataUrl: 'não-é-data-url' }) as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('o nome é sanitizado antes de ser guardado', async () => {
    const { svc, prisma } = build();
    await svc.upload(user(), dto({ fileName: '../../etc/passwd\r\n.pdf' }) as never);
    const name = prisma.storedFile.create.mock.calls[0][0].data.fileName as string;
    expect(name).not.toMatch(/[\\/\r\n]|\.\./);
  });

  it('regista a criação na auditoria sem o conteúdo', async () => {
    const { svc, audit } = build();
    await svc.upload(user(), dto() as never);
    const meta = audit.logEntity.mock.calls[0][4];
    expect(meta).not.toHaveProperty('content');
    expect(meta).toMatchObject({ purpose: 'LR_DISCIPLINARY_EVIDENCE' });
  });
});

describe('UploadsService.claim', () => {
  const owner = { type: 'LR_DISCIPLINARY_CASE', id: 'c1', purpose: 'LR_DISCIPLINARY_EVIDENCE' };
  const file = { id: 'f1', uploadedById: 1, purpose: 'LR_DISCIPLINARY_EVIDENCE', claimedAt: null };

  it('só o autor pode associar o ficheiro', async () => {
    const { svc } = build(file);
    await expect(svc.claim('f1', 2, owner)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('só para a finalidade com que foi enviado', async () => {
    const { svc } = build({ ...file, purpose: 'LR_GENERATED_DOCUMENT' });
    await expect(svc.claim('f1', 1, owner)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('um ficheiro já associado não volta a ser associado (atómico)', async () => {
    const { svc } = build(file, 0);
    await expect(svc.claim('f1', 1, owner)).rejects.toBeInstanceOf(ConflictException);
  });

  it('inexistente → 404; sucesso marca o dono', async () => {
    await expect(build().svc.claim('nope', 1, owner)).rejects.toBeInstanceOf(NotFoundException);
    const { svc, prisma } = build(file);
    await svc.claim('f1', 1, owner);
    expect(prisma.storedFile.updateMany).toHaveBeenCalledWith({
      where: { id: 'f1', claimedAt: null },
      data: expect.objectContaining({ claimedByType: 'LR_DISCIPLINARY_CASE', claimedById: 'c1' }),
    });
  });
});

describe('UploadsService leitura', () => {
  it('o dono errado não consegue ler (404, não revela que existe)', async () => {
    const { svc } = build({
      id: 'f1',
      content: Buffer.from('x'),
      claimedByType: 'LR_DISCIPLINARY_CASE',
      claimedById: 'OUTRO',
      uploadedById: 1,
    });
    await expect(
      svc.readForOwner('f1', { type: 'LR_DISCIPLINARY_CASE', id: 'c1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a leitura devolve metadados sem campos internos', async () => {
    const { svc } = build({
      id: 'f1',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      size: 1,
      sha256: 'h',
      purpose: 'P',
      createdAt: new Date(),
      claimedAt: new Date(),
      content: Buffer.from('x'),
      tenantId: 't1',
      uploadedById: 1,
      claimedByType: 'T',
      claimedById: 'c1',
    });
    const r = await svc.readForOwner('f1', { type: 'T', id: 'c1' });
    expect(r.meta).not.toHaveProperty('tenantId');
    expect(r.meta).not.toHaveProperty('uploadedById');
    expect(r.meta).not.toHaveProperty('content');
    expect(r.bytes.toString()).toBe('x');
  });

  it('o autor só pré-visualiza antes de o ficheiro ser associado', async () => {
    const { svc } = build({ id: 'f1', claimedAt: new Date(), uploadedById: 1 });
    await expect(svc.contentForUploader(user(), 'f1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
