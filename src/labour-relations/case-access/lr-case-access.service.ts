// src/labour-relations/case-access/lr-case-access.service.ts
// Acesso por caso: lista explícita de utilizadores. Ninguém vê um caso só por ter o perfil.
// Os restantes serviços do módulo chamam `assertAccess` antes de qualquer leitura/escrita de um caso.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { LrCaseAccess, LrCaseRole, LrCaseType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { LrSettingsService } from '../settings/lr-settings.service';
import { LrAuditService } from '../lr-audit.service';
import { LR_AUDIT } from '../lr.constants';
import { GrantCaseAccessDto } from './lr-case-access.dto';

@Injectable()
export class LrCaseAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LrSettingsService,
    private readonly audit: LrAuditService,
  ) {}

  /** Acesso ativo (não revogado, não expirado) do utilizador ao caso, opcionalmente com um dos papéis. */
  async findActive(
    userId: number,
    caseType: LrCaseType,
    caseId: string,
    roles?: readonly LrCaseRole[],
  ): Promise<LrCaseAccess | null> {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.lrCaseAccess.findFirst({
      where: {
        tenantId,
        userId,
        caseType,
        caseId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        ...(roles ? { role: { in: [...roles] } } : {}),
      },
    });
  }

  /** Lança 403 se o utilizador não estiver na lista do caso. Usar em TODOS os métodos que tocam num caso. */
  async assertAccess(
    user: CurrentUserData,
    caseType: LrCaseType,
    caseId: string,
    roles?: readonly LrCaseRole[],
  ): Promise<LrCaseAccess> {
    const access = await this.findActive(user.id, caseType, caseId, roles);
    if (!access) {
      await this.audit.log(user.id, 'DENIED', LR_AUDIT.CASE_READ, caseId, { caseType });
      throw new ForbiddenException('Não tem acesso a este caso.');
    }
    return access;
  }

  async grant(user: CurrentUserData, dto: GrantCaseAccessDto): Promise<LrCaseAccess> {
    const tenantId = await this.settings.resolveTenantId();
    if (dto.expiresAt && dto.expiresAt.getTime() <= Date.now()) {
      throw new ForbiddenException('A data de expiração tem de ser futura.');
    }
    const target = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('Utilizador não encontrado.');

    // Reaproveita o acesso ativo igual (mesmo utilizador + papel) em vez de duplicar.
    const existing = await this.prisma.lrCaseAccess.findFirst({
      where: {
        tenantId,
        caseType: dto.caseType,
        caseId: dto.caseId,
        userId: dto.userId,
        role: dto.role,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
    if (existing) return existing;

    const row = await this.prisma.lrCaseAccess.create({
      data: { ...dto, tenantId, grantedById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.CASE_ACCESS, row.id, {
      caseType: dto.caseType,
      caseId: dto.caseId,
      userId: dto.userId,
      role: dto.role,
      reason: dto.reason,
      expiresAt: dto.expiresAt ?? null,
    });
    return row;
  }

  /**
   * Concessão feita pelo próprio sistema (autor do registo, responsável que tria). Idempotente e
   * auditada; o chamador já validou o fluxo, por isso não repete as verificações de `grant`.
   */
  async grantSystem(
    tenantId: string,
    userId: number,
    caseType: LrCaseType,
    caseId: string,
    opts: { role: LrCaseRole; reason: string; grantedById: number },
  ): Promise<LrCaseAccess> {
    const existing = await this.prisma.lrCaseAccess.findFirst({
      where: {
        tenantId,
        userId,
        caseType,
        caseId,
        role: opts.role,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
    if (existing) return existing;
    const row = await this.prisma.lrCaseAccess.create({
      data: { tenantId, userId, caseType, caseId, ...opts },
    });
    await this.audit.log(opts.grantedById, 'CREATE', LR_AUDIT.CASE_ACCESS, row.id, {
      caseType,
      caseId,
      userId,
      role: opts.role,
      reason: opts.reason,
    });
    return row;
  }

  async revoke(user: CurrentUserData, id: string, reason: string): Promise<LrCaseAccess> {
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.lrCaseAccess.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Acesso não encontrado.');
    if (found.revokedAt) return found;
    const row = await this.prisma.lrCaseAccess.update({
      where: { id },
      data: { revokedAt: new Date(), revokedById: user.id },
    });
    await this.audit.log(user.id, 'DELETE', LR_AUDIT.CASE_ACCESS, id, {
      caseType: found.caseType,
      caseId: found.caseId,
      userId: found.userId,
      reason,
    });
    return row;
  }

  /** Quem tem (ou teve) acesso a um caso — sensível, por isso a leitura fica auditada. */
  async listForCase(user: CurrentUserData, caseType: LrCaseType, caseId: string) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.read.lrCaseAccess.findMany({
      where: { tenantId, caseType, caseId },
      orderBy: { createdAt: 'desc' },
    });
    await this.audit.log(user.id, 'READ', LR_AUDIT.CASE_ACCESS, caseId, { caseType });
    return rows;
  }

  /** Casos a que o próprio utilizador tem acesso ativo (sem conteúdo). */
  async listMine(user: CurrentUserData): Promise<LrCaseAccess[]> {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.read.lrCaseAccess.findMany({
      where: {
        tenantId,
        userId: user.id,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}
