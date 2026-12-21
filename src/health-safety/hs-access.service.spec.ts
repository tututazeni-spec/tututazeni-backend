// Separação administrativa/clínica: só o médico designado passa `assertDoctor` (nem Admin nem RH),
// o auditor nunca escreve e o âmbito de leitura segue o perfil (todos, equipa ou só o próprio).
import { ForbiddenException } from '@nestjs/common';
import { HsAccessService } from './hs-access.service';
import { CurrentUserData } from '../common/types/current-user';

const user = (id: number, role: string): CurrentUserData => ({
  id,
  email: `u${id}@t.test`,
  active: true,
  roleId: 1,
  role: { id: 1, name: role },
});

function build(staffRoles: string[] = [], reports: number[] = []) {
  const prisma = {
    hsStaff: { findMany: jest.fn().mockResolvedValue(staffRoles.map(role => ({ role }))) },
    user: { findMany: jest.fn().mockResolvedValue(reports.map(id => ({ id }))) },
  };
  const settings = { resolveTenantId: jest.fn().mockResolvedValue('t1') };
  const svc = new HsAccessService(prisma as never, settings as never);
  return { svc, prisma };
}

describe('HsAccessService', () => {
  it('Admin/RH não têm acesso clínico, mesmo sendo administradores', async () => {
    const { svc } = build();
    const p = await svc.profile(user(1, 'ADMIN'));
    expect(p.isAdmin).toBe(true);
    expect(() => svc.assertDoctor(p)).toThrow(ForbiddenException);
    expect(() => svc.assertManage(p)).not.toThrow();
  });

  it('o médico designado passa assertDoctor mesmo com o perfil mais baixo', async () => {
    const { svc } = build(['OCCUPATIONAL_DOCTOR']);
    const p = await svc.profile(user(2, 'COLABORADOR'));
    expect(p.isDoctor).toBe(true);
    expect(() => svc.assertDoctor(p)).not.toThrow();
    // ...mas isso não lhe dá gestão administrativa do módulo
    expect(() => svc.assertManage(p)).toThrow(ForbiddenException);
  });

  it('o técnico de SST gere o módulo mas não vê dados clínicos', async () => {
    const { svc } = build(['SAFETY_TECHNICIAN']);
    const p = await svc.profile(user(3, 'COLABORADOR'));
    expect(() => svc.assertManage(p)).not.toThrow();
    expect(() => svc.assertDoctor(p)).toThrow(ForbiddenException);
  });

  it('o auditor só lê: nunca escreve nem gere', async () => {
    const { svc } = build();
    const p = await svc.profile(user(4, 'AUDITOR'));
    expect(() => svc.assertCanWrite(p)).toThrow(ForbiddenException);
    expect(() => svc.assertManage(p)).toThrow(ForbiddenException);
  });

  it('âmbito de leitura: todos (RH), equipa + próprio (chefia), só o próprio (colaborador)', async () => {
    const rh = build();
    expect(await rh.svc.visibleUserIds(await rh.svc.profile(user(1, 'RH')))).toBeNull();

    const mgr = build([], [11, 12]);
    expect(await mgr.svc.visibleUserIds(await mgr.svc.profile(user(10, 'GESTOR')))).toEqual([
      10, 11, 12,
    ]);

    const emp = build();
    expect(await emp.svc.visibleUserIds(await emp.svc.profile(user(20, 'COLABORADOR')))).toEqual([
      20,
    ]);
  });

  it('assertCanSeeUser bloqueia o acesso a um colaborador fora do âmbito', async () => {
    const { svc } = build();
    const p = await svc.profile(user(20, 'COLABORADOR'));
    await expect(svc.assertCanSeeUser(p, 21)).rejects.toThrow(ForbiddenException);
    await expect(svc.assertCanSeeUser(p, 20)).resolves.toBeUndefined();
  });
});
