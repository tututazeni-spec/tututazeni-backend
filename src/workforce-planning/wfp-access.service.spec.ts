// src/workforce-planning/wfp-access.service.spec.ts
// Âmbito por perfil e autoridade (regra 14: confirmado por método). Prisma simulado só aqui,
// porque o objetivo é a lógica de âmbito; os nomes dos campos Prisma são exercitados no teste de
// integração (regra 11).
import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUserData } from '../common/types/current-user';
import { WfpAccessService, pageParams } from './wfp-access.service';

const user = (id: number, role: string): CurrentUserData => ({
  id,
  email: `${id}@x.test`,
  active: true,
  roleId: 1,
  role: { id: 1, name: role },
});

function service(opts: { departmentId?: number | null; headed?: number[] } = {}) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ departmentId: opts.departmentId ?? null }) },
    department: { findMany: jest.fn().mockResolvedValue((opts.headed ?? []).map(id => ({ id }))) },
  } as unknown as PrismaService;
  return new WfpAccessService(prisma);
}

describe('WfpAccessService.scopeOf', () => {
  it('ADMIN, RH, DIRECTOR e AUDITOR veem tudo sem consultar a BD', async () => {
    const svc = service();
    for (const role of ['ADMIN', 'RH', 'DIRECTOR', 'AUDITOR']) {
      const s = await svc.scopeOf(user(1, role));
      expect(s.all).toBe(true);
    }
  });

  it('GESTOR vê o próprio departamento e os que chefia', async () => {
    const s = await service({ departmentId: 3, headed: [5, 7] }).scopeOf(user(9, 'GESTOR'));
    expect(s.all).toBe(false);
    expect(s.isManager).toBe(true);
    expect([...s.departmentIds].sort()).toEqual([3, 5, 7]);
  });

  it('chefia sem departamento não vê nada', async () => {
    const svc = service({ departmentId: null, headed: [] });
    const s = await svc.scopeOf(user(9, 'LIDER'));
    expect(s.departmentIds).toEqual([]);
    expect(svc.departmentFilter(s)).toEqual({ departmentId: { in: [-1] } });
  });
});

describe('WfpAccessService — permissões', () => {
  const svc = service();

  it('o auditor nunca escreve', () => {
    expect(() => svc.assertCanWrite(user(1, 'AUDITOR'))).toThrow(ForbiddenException);
    expect(() => svc.assertCanWrite(user(1, 'RH'))).not.toThrow();
  });

  it('só RH/administração gere; a direção não', async () => {
    expect(() => svc.assertManage({ isAdmin: false } as never)).toThrow(ForbiddenException);
    expect(() => svc.assertManage({ isAdmin: true } as never)).not.toThrow();
    const dir = await svc.scopeOf(user(2, 'DIRECTOR'));
    expect(() => svc.assertManage(dir)).toThrow(ForbiddenException);
  });

  it('aprovar é da direção (e do admin); RH não aprova', async () => {
    const dir = await svc.scopeOf(user(2, 'DIRECTOR'));
    const rh = await svc.scopeOf(user(3, 'RH'));
    const admin = await svc.scopeOf(user(4, 'ADMIN'));
    expect(() => svc.assertAuthority(dir, 'APPROVE')).not.toThrow();
    expect(() => svc.assertAuthority(admin, 'APPROVE')).not.toThrow();
    expect(() => svc.assertAuthority(rh, 'APPROVE')).toThrow(ForbiddenException);
    expect(() => svc.assertAuthority(rh, 'VALIDATE')).not.toThrow();
    expect(() => svc.assertAuthority(dir, 'SUBMIT')).toThrow(ForbiddenException);
  });

  it('chefia só acede ao seu departamento', async () => {
    const s = await service({ departmentId: 3 }).scopeOf(user(9, 'GESTOR'));
    expect(() => svc.assertDepartment(s, 3)).not.toThrow();
    expect(() => svc.assertDepartment(s, 4)).toThrow(ForbiddenException);
    expect(() => svc.assertDepartment(s, null)).toThrow(ForbiddenException);
  });
});

describe('pageParams', () => {
  it('limita página e tamanho', () => {
    expect(pageParams()).toMatchObject({ page: 1, limit: 20, skip: 0, take: 20 });
    expect(pageParams(3, 500)).toMatchObject({ page: 3, limit: 100, skip: 200 });
    expect(pageParams(0, 0)).toMatchObject({ page: 1, limit: 1 });
  });
});
