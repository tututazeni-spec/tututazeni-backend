// src/uploads/uploads.service.ts
// Upload genérico. A plataforma não escreve em disco: os bytes ficam em Postgres (como os data URLs
// que já existem noutros módulos), mas aqui passam SEMPRE pela validação central de
// `common/files` (tipo real pelos bytes, tamanho por política, antivírus) e o SHA-256 é calculado
// no servidor — nunca aceite do cliente. Um módulo consumidor «reclama» o ficheiro (um dono só) e
// é ele que controla quem o lê; o endpoint genérico só serve o próprio autor, antes de reclamado.
import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StoredFile } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/services/audit.service';
import { resolveDefaultTenantId } from '../common/helpers/tenant.helper';
import { CurrentUserData } from '../common/types/current-user';
import { FILE_POLICIES, FilePolicyName } from '../common/files/file-policies';
import { inspectInlineFile } from '../common/files/inspect-inline-file';
import { scanForUpload } from '../common/files/antivirus';
import { sanitizeFileName } from '../common/files/sanitize-file-name';
import { UploadFileDto } from './uploads.dto';

export const UPLOAD_AUDIT = 'StoredFile';

/** Metadados públicos: nunca incluem os bytes. */
export type StoredFileMeta = Pick<
  StoredFile,
  'id' | 'fileName' | 'mimeType' | 'size' | 'sha256' | 'purpose' | 'createdAt' | 'claimedAt'
>;

const META_SELECT = {
  id: true,
  fileName: true,
  mimeType: true,
  size: true,
  sha256: true,
  purpose: true,
  createdAt: true,
  claimedAt: true,
} as const;

@Injectable()
export class UploadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Upload feito por um utilizador (data URL em JSON): valida, analisa, guarda e devolve os metadados. */
  async upload(user: CurrentUserData, dto: UploadFileDto): Promise<StoredFileMeta> {
    const policy = FILE_POLICIES[(dto.policy ?? 'DOCUMENT') as FilePolicyName];
    const checked = inspectInlineFile(dto.dataUrl, policy);
    if (checked.ok === false) throw new BadRequestException(checked.error);
    const scan = await scanForUpload(checked.bytes, {
      policy: policy.name,
      declaredMime: checked.mime,
    });
    if (scan) throw new BadRequestException(scan);

    const row = await this.persist(user.id, {
      fileName: sanitizeFileName(dto.fileName),
      mimeType: checked.mime,
      bytes: checked.bytes,
      purpose: dto.purpose,
    });
    await this.audit.logEntity(user.id, 'CREATE', UPLOAD_AUDIT, row.id, {
      purpose: dto.purpose,
      size: row.size,
      mimeType: row.mimeType,
    });
    return row;
  }

  /** Ficheiro gerado pelo próprio servidor (ex.: PDF de um modelo). Não passa pela inspeção de entrada. */
  async storeGenerated(
    userId: number,
    file: { fileName: string; mimeType: string; bytes: Buffer; purpose: string },
  ): Promise<StoredFileMeta> {
    const row = await this.persist(userId, {
      ...file,
      fileName: sanitizeFileName(file.fileName),
    });
    await this.audit.logEntity(userId, 'CREATE', UPLOAD_AUDIT, row.id, {
      purpose: file.purpose,
      size: row.size,
      generated: true,
    });
    return row;
  }

  private async persist(
    userId: number,
    f: { fileName: string; mimeType: string; bytes: Buffer; purpose: string },
  ): Promise<StoredFileMeta> {
    const tenantId = await resolveDefaultTenantId(this.prisma);
    return this.prisma.storedFile.create({
      data: {
        tenantId,
        fileName: f.fileName,
        mimeType: f.mimeType,
        size: f.bytes.length,
        sha256: createHash('sha256').update(f.bytes).digest('hex'),
        content: new Uint8Array(f.bytes),
        purpose: f.purpose,
        uploadedById: userId,
      },
      select: META_SELECT,
    });
  }

  /**
   * Reclama um ficheiro para um registo de outro módulo. Só o autor o pode reclamar, uma única vez
   * (atómico: `updateMany` com `claimedAt: null`), e só para a finalidade com que foi enviado.
   */
  async claim(
    fileId: string,
    userId: number,
    owner: { type: string; id: string; purpose: string },
  ): Promise<StoredFileMeta> {
    const tenantId = await resolveDefaultTenantId(this.prisma);
    const file = await this.prisma.storedFile.findFirst({
      where: { id: fileId, tenantId },
      select: { ...META_SELECT, uploadedById: true },
    });
    if (!file) throw new NotFoundException('Ficheiro não encontrado.');
    if (file.uploadedById !== userId) {
      throw new ForbiddenException('Só quem carregou o ficheiro o pode associar.');
    }
    if (file.purpose !== owner.purpose) {
      throw new BadRequestException('Este ficheiro foi enviado para outra finalidade.');
    }
    const res = await this.prisma.storedFile.updateMany({
      where: { id: fileId, claimedAt: null },
      data: { claimedAt: new Date(), claimedByType: owner.type, claimedById: owner.id },
    });
    if (res.count === 0)
      throw new ConflictException('Este ficheiro já foi associado a outro registo.');
    const { uploadedById: _u, ...meta } = file;
    return { ...meta, claimedAt: new Date() };
  }

  /** Desfaz uma reclamação (usado quando a criação do registo consumidor falha a seguir). */
  async release(fileId: string): Promise<void> {
    await this.prisma.storedFile.updateMany({
      where: { id: fileId },
      data: { claimedAt: null, claimedByType: null, claimedById: null },
    });
  }

  /**
   * Leitura para um módulo consumidor. NÃO verifica quem pede: o consumidor tem de ter já
   * autorizado o acesso ao seu registo (caso, prova, …) antes de chamar isto.
   */
  async readForOwner(
    fileId: string,
    owner?: { type: string; id: string },
  ): Promise<{ meta: StoredFileMeta; bytes: Buffer }> {
    const tenantId = await resolveDefaultTenantId(this.prisma);
    const row = await this.prisma.storedFile.findFirst({ where: { id: fileId, tenantId } });
    if (!row) throw new NotFoundException('Ficheiro não encontrado.');
    if (owner && (row.claimedByType !== owner.type || row.claimedById !== owner.id)) {
      throw new NotFoundException('Ficheiro não encontrado.');
    }
    const {
      content,
      uploadedById: _u,
      tenantId: _t,
      claimedByType: _ct,
      claimedById: _ci,
      ...meta
    } = row;
    return { meta, bytes: Buffer.from(content) };
  }

  /** Metadados para o autor (confirmar o que carregou antes de associar). */
  async metaForUploader(user: CurrentUserData, fileId: string): Promise<StoredFileMeta> {
    const tenantId = await resolveDefaultTenantId(this.prisma);
    const row = await this.prisma.storedFile.findFirst({
      where: { id: fileId, tenantId, uploadedById: user.id },
      select: META_SELECT,
    });
    if (!row) throw new NotFoundException('Ficheiro não encontrado.');
    return row;
  }

  /** Pré-visualização pelo autor: só enquanto o ficheiro não foi reclamado (depois manda o consumidor). */
  async contentForUploader(
    user: CurrentUserData,
    fileId: string,
  ): Promise<{ meta: StoredFileMeta; bytes: Buffer }> {
    const meta = await this.metaForUploader(user, fileId);
    if (meta.claimedAt) {
      throw new ForbiddenException(
        'O ficheiro já está associado a um registo; descarregue-o por aí.',
      );
    }
    const file = await this.readForOwner(fileId);
    await this.audit.logEntity(user.id, 'READ', UPLOAD_AUDIT, fileId, { view: 'uploader-preview' });
    return file;
  }
}
