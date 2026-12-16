import type { PrismaService } from '../../prisma/prisma.service';
import { runAsSystem } from '../rls/rls-context';
import { resolveDefaultTenantId } from './tenant.helper';

/** Identidade da organização usada no cabeçalho de documentos exportados (PDF/CSV). */
export interface ExportBranding {
  /** Nome do tenant guardado em Definições › Visão geral › Identidade. */
  name: string;
  /** Logo em PNG/JPEG pronto para o pdfkit; null se não existir ou for de outro formato (ex.: SVG). */
  logo: Buffer | null;
}

export const FALLBACK_EXPORT_NAME = 'INNOVA';

/** Converte um data URL PNG/JPEG em Buffer. O pdfkit não renderiza SVG/WebP, que devolvem null. */
export function logoDataUrlToBuffer(dataUrl?: string | null): Buffer | null {
  if (!dataUrl) return null;
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  try {
    const buf = Buffer.from(m[2], 'base64');
    return buf.length ? buf : null;
  } catch {
    return null;
  }
}

/**
 * Nome + logo do tenant para documentos exportados. Nunca lança: se a BD falhar,
 * o documento sai com o nome de omissão em vez de rebentar a exportação.
 */
export async function resolveExportBranding(
  prisma?: Pick<PrismaService, 'tenantConfig'> | null,
): Promise<ExportBranding> {
  if (!prisma) return { name: FALLBACK_EXPORT_NAME, logo: null };
  try {
    const id = await resolveDefaultTenantId(prisma as PrismaService);
    const t = await runAsSystem(() =>
      prisma.tenantConfig.findUnique({
        where: { id },
        select: { tenantName: true, logoUrl: true },
      }),
    );
    return {
      name: t?.tenantName?.trim() || FALLBACK_EXPORT_NAME,
      logo: logoDataUrlToBuffer(t?.logoUrl),
    };
  } catch {
    return { name: FALLBACK_EXPORT_NAME, logo: null };
  }
}

/** Logo (PNG/JPEG) do tenant, ou null. Nunca lança — ver `resolveExportBranding`. */
export async function resolveExportLogo(
  prisma?: Pick<PrismaService, 'tenantConfig'> | null,
): Promise<Buffer | null> {
  return (await resolveExportBranding(prisma)).logo;
}

/**
 * Põe o logo do tenant no canto superior direito de cada página do PDF
 * (a actual e as que o pdfkit vier a acrescentar). Fica na margem de topo,
 * por isso não depende do layout de cada relatório. Sem logo, ou com um logo
 * corrompido, o documento sai como antes.
 */
export function applyExportLogo(doc: PDFKit.PDFDocument, logo: Buffer | null): void {
  if (!logo) return;
  const draw = () => {
    try {
      const { width, margins } = doc.page;
      const w = 90;
      doc.image(logo, width - margins.right - w, 6, { fit: [w, Math.max(margins.top - 10, 20)] });
    } catch {
      // logo corrompido: o documento sai sem ele
    }
  };
  draw();
  doc.on('pageAdded', draw);
}
