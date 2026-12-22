// src/administration/org-units/adm-org-units.service.ts
// 20.3 Unidades organizacionais — estende o modelo `Unit` existente (campos opcionais
// parentId/managerId/facilityId/isActive). Regras: uma só sede, sem ciclos, unidade inativa
// mantém o histórico, não se desativa com colaboradores ativos sem destino.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UnitType } from '@prisma/client';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ADM_AUDIT } from '../adm.constants';
import { AdmAuditService } from '../adm-audit.service';
import { CreateOrgUnitDto, UpdateOrgUnitDto } from '../adm.dto';
import { TreeNode, buildTree, createsCycle } from '../lib/hierarchy';

@Injectable()
export class AdmOrgUnitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AdmAuditService,
  ) {}

  async list(includeInactive: boolean) {
    const rows = await this.prisma.read.unit.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        parentId: true,
        managerId: true,
        facilityId: true,
        province: true,
        city: true,
        country: true,
        address: true,
        phone: true,
        email: true,
        isActive: true,
        _count: { select: { users: true, departments: true } },
      },
    });
    return {
      data: rows.map(({ _count, ...r }) => ({
        ...r,
        employeeCount: _count.users,
        departmentCount: _count.departments,
      })),
      meta: { total: rows.length },
    };
  }

  async tree(includeInactive: boolean) {
    const { data } = await this.list(includeInactive);
    type Row = (typeof data)[number];
    interface Node extends Row {
      children: Node[];
    }
    const toNode = (n: TreeNode<Row>): Node => ({ ...n.item, children: n.children.map(toNode) });
    return { data: buildTree(data, u => u.parentId).map(toNode) };
  }

  async create(user: CurrentUserData, dto: CreateOrgUnitDto) {
    await this.assertUniqueCode(dto.code);
    if (dto.type === UnitType.HEADQUARTERS) await this.assertNoOtherHq();
    if (dto.parentId !== undefined) await this.assertParentExists(dto.parentId);
    await this.assertManager(dto.managerId);
    const created = await this.prisma.unit.create({ data: dto });
    await this.audit.log(user.id, 'ADM_UNIT_CREATE', ADM_AUDIT.UNIT, String(created.id), {
      code: created.code,
      type: created.type,
    });
    return created;
  }

  async update(user: CurrentUserData, id: number, dto: UpdateOrgUnitDto) {
    const current = await this.mustGet(id);
    if (dto.type === UnitType.HEADQUARTERS && current.type !== UnitType.HEADQUARTERS)
      await this.assertNoOtherHq(id);
    if (current.type === UnitType.HEADQUARTERS && dto.type && dto.type !== UnitType.HEADQUARTERS) {
      throw new BadRequestException(
        'A sede não pode mudar de tipo: designe primeiro outra unidade como sede.',
      );
    }
    if (dto.parentId !== undefined && dto.parentId !== null) {
      await this.assertParentExists(dto.parentId);
      await this.assertNoCycle(id, dto.parentId);
    }
    if (dto.managerId) await this.assertManager(dto.managerId);
    const updated = await this.prisma.unit.update({ where: { id }, data: dto });
    const changed = Object.keys(dto).filter(
      k => (dto as Record<string, unknown>)[k] !== (current as Record<string, unknown>)[k],
    );
    await this.audit.log(user.id, 'ADM_UNIT_UPDATE', ADM_AUDIT.UNIT, String(id), { changed });
    return updated;
  }

  /** Desativa mantendo o histórico. Com colaboradores ativos, exige unidade de destino. */
  async deactivate(user: CurrentUserData, id: number, moveToUnitId?: number) {
    const unit = await this.mustGet(id);
    if (unit.type === UnitType.HEADQUARTERS) {
      throw new BadRequestException('A sede não pode ser desativada.');
    }
    const children = await this.prisma.unit.count({ where: { parentId: id, isActive: true } });
    if (children > 0)
      throw new ConflictException(
        'A unidade tem sub-unidades ativas: desative-as ou mova-as primeiro.',
      );
    const members = await this.prisma.user.count({
      where: { unitId: id, hrStatus: { not: 'TERMINATED' } },
    });
    if (members > 0) {
      if (!moveToUnitId || moveToUnitId === id) {
        throw new ConflictException(
          `Há ${members} colaborador(es) nesta unidade: escolha a unidade de destino.`,
        );
      }
      const dest = await this.prisma.unit.findUnique({
        where: { id: moveToUnitId },
        select: { isActive: true },
      });
      if (!dest?.isActive)
        throw new BadRequestException('A unidade de destino não existe ou está inativa.');
      await this.prisma.user.updateMany({ where: { unitId: id }, data: { unitId: moveToUnitId } });
    }
    const updated = await this.prisma.unit.update({ where: { id }, data: { isActive: false } });
    await this.audit.log(user.id, 'ADM_UNIT_DEACTIVATE', ADM_AUDIT.UNIT, String(id), {
      moved: members,
      moveToUnitId: moveToUnitId ?? null,
    });
    return updated;
  }

  async activate(user: CurrentUserData, id: number) {
    await this.mustGet(id);
    const updated = await this.prisma.unit.update({ where: { id }, data: { isActive: true } });
    await this.audit.log(user.id, 'ADM_UNIT_ACTIVATE', ADM_AUDIT.UNIT, String(id));
    return updated;
  }

  private async mustGet(id: number) {
    const u = await this.prisma.unit.findUnique({ where: { id } });
    if (!u) throw new NotFoundException('Unidade não encontrada.');
    return u;
  }

  private async assertUniqueCode(code: string) {
    if (await this.prisma.unit.findUnique({ where: { code }, select: { id: true } })) {
      throw new ConflictException('Já existe uma unidade com este código.');
    }
  }

  private async assertNoOtherHq(ignoreId?: number) {
    const hq = await this.prisma.unit.count({
      where: {
        type: UnitType.HEADQUARTERS,
        isActive: true,
        ...(ignoreId ? { NOT: { id: ignoreId } } : {}),
      },
    });
    if (hq > 0) throw new ConflictException('Já existe uma sede: só pode haver uma por empresa.');
  }

  private async assertParentExists(parentId: number) {
    if (!(await this.prisma.unit.count({ where: { id: parentId } }))) {
      throw new BadRequestException('A unidade superior indicada não existe.');
    }
  }

  private async assertManager(managerId?: number | null) {
    if (managerId && !(await this.prisma.user.count({ where: { id: managerId } }))) {
      throw new BadRequestException('O responsável indicado não existe.');
    }
  }

  private async assertNoCycle(id: number, parentId: number) {
    const all = await this.prisma.unit.findMany({ select: { id: true, parentId: true } });
    const map = new Map(all.map(u => [u.id, u.parentId]));
    if (createsCycle(id, parentId, x => map.get(x as number) ?? null)) {
      throw new BadRequestException('Esta unidade superior criaria um ciclo na hierarquia.');
    }
  }
}
