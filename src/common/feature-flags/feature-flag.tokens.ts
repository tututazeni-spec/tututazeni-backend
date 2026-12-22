/**
 * Resolvedor das feature flags guardadas na BD (módulo 20, §20.11). O módulo Administração fornece-o
 * com este token; o FeatureFlagGuard procura-o sem importar o módulo (evita dependência circular).
 */
export const ADM_FEATURE_FLAG_RESOLVER = 'ADM_FEATURE_FLAG_RESOLVER';

export interface DbFeatureFlagResolver {
  /** A flag está ligada para a empresa do pedido (empresa → global → desligada; lançamento gradual). */
  isEnabledHere(key: string): Promise<boolean>;
}
