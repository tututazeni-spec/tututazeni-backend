import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { ADM_FEATURE_FLAG_RESOLVER, DbFeatureFlagResolver } from './feature-flag.tokens';
import { FeatureFlagsService } from './feature-flags.service';

export const FEATURE_FLAG_KEY = 'featureFlag';

// Uso: @RequireFeature('nova-folha') @UseGuards(FeatureFlagGuard) num handler ou controller.
// Com a flag desligada para o utilizador responde 404, como se a rota não existisse.
// Ligada se o ambiente (FEATURE_FLAGS) a liga para o utilizador OU se a Administração (módulo 20,
// §20.11) a liga para a empresa — o ambiente continua a ser o interruptor de emergência de quem
// opera a plataforma; a BD é o que o Super Admin gere no ecrã.
export const RequireFeature = (flag: string) => SetMetadata(FEATURE_FLAG_KEY, flag);

@Injectable()
export class FeatureFlagGuard implements CanActivate {
  private readonly logger = new Logger(FeatureFlagGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly flags: FeatureFlagsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const flag = this.reflector.getAllAndOverride<string | undefined>(FEATURE_FLAG_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!flag) return true;
    const userId = context.switchToHttp().getRequest().user?.id;
    if (this.flags.isEnabled(flag, userId)) return true;
    if (await this.enabledInDb(flag)) return true;
    throw new NotFoundException();
  }

  private async enabledInDb(flag: string): Promise<boolean> {
    try {
      const resolver = this.moduleRef.get<DbFeatureFlagResolver>(ADM_FEATURE_FLAG_RESOLVER, {
        strict: false,
      });
      return await resolver.isEnabledHere(flag);
    } catch (e) {
      // Sem resolvedor (módulo não carregado) ou BD indisponível: a flag fica desligada, nunca ligada.
      this.logger.debug(`Feature flag '${flag}' sem resolvedor de BD: ${(e as Error).message}`);
      return false;
    }
  }
}
