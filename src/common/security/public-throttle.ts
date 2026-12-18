// Limites por IP para endpoints @Public que aceitam um código/segredo adivinhável.
/** Verificação pública por código (QR/URL): impede enumeração de códigos. */
export const PUBLIC_VERIFY_THROTTLE = { default: { limit: 30, ttl: 60_000 } };
/** Candidatura no portal de carreiras (recebe CV inline): poucas por IP e minuto contra spam. */
export const PUBLIC_APPLY_THROTTLE = { default: { limit: 5, ttl: 60_000 } };
/** Leitura pública do portal de carreiras (lista/detalhe de vagas). */
export const PUBLIC_CAREERS_READ_THROTTLE = { default: { limit: 60, ttl: 60_000 } };
/** Link de partilha com password opcional: impede brute-force da password. */
export const PUBLIC_SHARE_THROTTLE = { default: { limit: 10, ttl: 60_000 } };
