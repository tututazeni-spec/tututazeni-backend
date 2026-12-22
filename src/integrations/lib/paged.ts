// src/integrations/lib/paged.ts
// Formato de paginação do resto da API: { data, meta: { total, page, limit, totalPages } }.
export function paged<T>(data: T[], total: number, page: number, limit: number) {
  return { data, meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}
