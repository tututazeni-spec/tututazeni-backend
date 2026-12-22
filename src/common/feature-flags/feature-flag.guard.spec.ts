import { ExecutionContext, NotFoundException } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { FeatureFlagGuard } from './feature-flag.guard';
import { FeatureFlagsService } from './feature-flags.service';

const ctx = (userId = 'u1'): ExecutionContext =>
  ({
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user: { id: userId } }) }),
  }) as unknown as ExecutionContext;

function build(opts: { flag?: string; env?: string; resolver?: unknown }) {
  const reflector = { getAllAndOverride: () => opts.flag } as unknown as Reflector;
  const flags = new FeatureFlagsService();
  jest.spyOn(flags, 'isEnabled').mockImplementation((f: string) => opts.env === f);
  const moduleRef = {
    get: jest.fn(() => {
      if (opts.resolver instanceof Error) throw opts.resolver;
      return opts.resolver;
    }),
  } as unknown as ModuleRef;
  return new FeatureFlagGuard(reflector, flags, moduleRef);
}

describe('FeatureFlagGuard', () => {
  it('sem @RequireFeature deixa passar', async () => {
    await expect(build({}).canActivate(ctx())).resolves.toBe(true);
  });

  it('flag ligada no ambiente passa sem consultar a BD', async () => {
    const resolver = { isEnabledHere: jest.fn() };
    await expect(build({ flag: 'x', env: 'x', resolver }).canActivate(ctx())).resolves.toBe(true);
    expect(resolver.isEnabledHere).not.toHaveBeenCalled();
  });

  it('flag ligada só na BD (Administração) passa', async () => {
    const resolver = { isEnabledHere: jest.fn().mockResolvedValue(true) };
    await expect(build({ flag: 'x', resolver }).canActivate(ctx())).resolves.toBe(true);
    expect(resolver.isEnabledHere).toHaveBeenCalledWith('x');
  });

  it('desligada em ambos → 404', async () => {
    const resolver = { isEnabledHere: jest.fn().mockResolvedValue(false) };
    await expect(build({ flag: 'x', resolver }).canActivate(ctx())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('sem resolvedor ou BD em baixo a flag fica desligada (nunca ligada por engano)', async () => {
    await expect(
      build({ flag: 'x', resolver: new Error('sem provider') }).canActivate(ctx()),
    ).rejects.toBeInstanceOf(NotFoundException);
    const down = { isEnabledHere: jest.fn().mockRejectedValue(new Error('db')) };
    await expect(build({ flag: 'x', resolver: down }).canActivate(ctx())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
