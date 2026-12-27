// src/common/bootstrap/body-limits.ts
// O parser JSON global aceita até 8 MB porque algumas rotas autenticadas recebem ficheiros inline
// (avatar, PDFs de lição, comprovativos). As rotas de autenticação são públicas e nunca recebem
// ficheiros: ali o corpo fica limitado a 100 KB, para não oferecer 8 MB por pedido a quem não
// tem sessão. Tem de ser montado ANTES de `app.useBodyParser`: o body-parser salta o pedido que
// já foi lido (req._body), por isso o primeiro limite que se aplica é o que vale.
import { json } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';

export const SMALL_BODY_LIMIT = '100kb';
export const SMALL_BODY_PREFIXES: readonly string[] = ['/auth'];

export function applySmallBodyLimits(
  app: Pick<NestExpressApplication, 'use'>,
  prefixes: readonly string[] = SMALL_BODY_PREFIXES,
  limit: string = SMALL_BODY_LIMIT,
): void {
  for (const prefix of prefixes) app.use(prefix, json({ limit }));
}

// Corpo JSON por omissão: 1 MB. Só as rotas listadas em LARGE_BODY_PREFIXES (que recebem
// ficheiros inline em base64/data URL) mantêm 8 MB; o @MaxLength de cada DTO é a fronteira real.
// Montado antes do parser global pela mesma razão que applySmallBodyLimits (o primeiro limite vale).
export const DEFAULT_BODY_LIMIT = '1mb';
export const LARGE_BODY_LIMIT = '8mb';
// Portal público de carreiras: o CV (PDF/DOCX até 3 MB) vai inline em base64 (~4 MB no JSON).
// Limite próprio de 5 MB (e não os 8 MB das rotas autenticadas) por ser uma rota sem sessão.
export const PUBLIC_UPLOAD_BODY_LIMIT = '5mb';
export const PUBLIC_UPLOAD_PREFIXES: readonly string[] = ['/public/careers'];

export function applyPublicUploadBodyLimits(app: Pick<NestExpressApplication, 'use'>): void {
  for (const prefix of PUBLIC_UPLOAD_PREFIXES) {
    app.use(prefix, json({ limit: PUBLIC_UPLOAD_BODY_LIMIT }));
  }
}

export const LARGE_BODY_PREFIXES: readonly string[] = [
  '/users/me/avatar',
  '/courses',
  '/modules',
  '/lessons',
  '/certificates/templates',
  '/certificates/assets',
  '/avatar-training',
  '/library',
  '/content-library',
  '/documents',
  // Upload genérico (data URL base64, até 5 MB por ficheiro; a política decide o tipo e o tamanho).
  '/uploads',
  // Documentos do plano de onboarding: PDF até 3 MB em data URL base64 (~4 MB no JSON).
  '/onboarding/documents',
  // Respostas com ficheiro (FILE_UPLOAD) vão inline em base64 no save/submit da tentativa.
  '/assessments/attempts',
  // Comprovativos de licenças e ausências: PDF/imagem até 4 MB em data URL (~5,5 MB no JSON).
  '/leave',
  // Importação em lote (§20.10 Administração): CSV/XLSX inline (XLSX em base64).
  '/administration/data-transfer',
  // Registo manual de candidatos: foto + CV (≤ 3 MB) e documentos (≤ 5 MB) em data URL base64.
  '/recruitment/candidates',
  // Logótipo (≤ 512 KB) e banner (≤ 2 MB) do portal de carreiras em data URL base64.
  '/recruitment/settings',
];

export function applyLargeBodyLimits(
  app: Pick<NestExpressApplication, 'use'>,
  prefixes: readonly string[] = LARGE_BODY_PREFIXES,
  limit: string = LARGE_BODY_LIMIT,
): void {
  for (const prefix of prefixes) app.use(prefix, json({ limit }));
}
