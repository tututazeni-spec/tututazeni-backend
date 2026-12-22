// src/administration/lib/template-pdf.ts
// Modelos (§20.9) → PDF. Recebe o HTML JÁ renderizado e sanitizado (renderTemplate + sanitizeHtml) e
// desenha-o com pdfkit: títulos, parágrafos, listas, tabelas simples e linhas. Se houver ligação de
// verificação, acrescenta um QR code no fim (certificados). Sem BD nem rede: lógica pura e testável.
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

export interface PdfRun {
  text: string;
  bold: boolean;
  italic: boolean;
}
export interface PdfBlock {
  kind: 'h1' | 'h2' | 'h3' | 'p' | 'li' | 'hr';
  runs: PdfRun[];
  /** Posição numa lista numerada (1-based); ausente = marcador «•». */
  order?: number;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};
const decode = (s: string): string =>
  s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, m => ENTITIES[m] ?? m);

const BLOCK_TAGS = new Set(['p', 'div', 'blockquote', 'tr', 'ul', 'ol', 'table']);
const HEADINGS: Record<string, PdfBlock['kind']> = { h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h3' };

/** Converte HTML sanitizado em blocos de texto com negrito/itálico. */
export function htmlToBlocks(html: string): PdfBlock[] {
  const blocks: PdfBlock[] = [];
  let cur: PdfBlock | null = null;
  let bold = 0;
  let italic = 0;
  const lists: { ordered: boolean; n: number }[] = [];

  const flush = () => {
    if (cur) {
      const text = cur.runs
        .map(r => r.text)
        .join('')
        .trim();
      if (text || cur.kind === 'hr') blocks.push(cur);
    }
    cur = null;
  };
  const open = (kind: PdfBlock['kind'], order?: number) => {
    flush();
    cur = { kind, runs: [], order };
  };
  const push = (text: string) => {
    if (!text) return;
    if (!cur) open('p');
    cur!.runs.push({ text, bold: bold > 0 || cur!.kind.startsWith('h'), italic: italic > 0 });
  };

  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)[^>]*>|([^<]+)/g;
  for (const m of html.matchAll(re)) {
    if (m[3] !== undefined) {
      push(decode(m[3].replace(/\s+/g, ' ')));
      continue;
    }
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (tag === 'strong' || tag === 'b') bold += closing ? -1 : 1;
    else if (tag === 'em' || tag === 'i') italic += closing ? -1 : 1;
    else if (tag === 'br') push('\n');
    else if (tag === 'hr' && !closing) {
      open('hr');
      flush();
    } else if (HEADINGS[tag]) {
      if (closing) flush();
      else open(HEADINGS[tag]);
    } else if (tag === 'ul' || tag === 'ol') {
      flush();
      if (closing) lists.pop();
      else lists.push({ ordered: tag === 'ol', n: 0 });
    } else if (tag === 'li') {
      if (closing) flush();
      else {
        const l = lists[lists.length - 1];
        if (l) l.n += 1;
        open('li', l?.ordered ? l.n : undefined);
      }
    } else if (tag === 'td' || tag === 'th') {
      if (closing) push('   ');
    } else if (BLOCK_TAGS.has(tag)) {
      if (closing) flush();
      else open('p');
    }
  }
  flush();
  // Remove espaços finais de cada bloco (células de tabela).
  for (const b of blocks) {
    const last = b.runs[b.runs.length - 1];
    if (last) last.text = last.text.replace(/\s+$/, '');
  }
  return blocks;
}

export interface TemplatePdfInput {
  html: string;
  title: string;
  locale: 'pt' | 'en' | 'fr' | string;
  /** Ligação que o QR codifica; ausente = sem QR. */
  qrUrl?: string;
  /** Certificados saem na horizontal e com texto centrado. */
  certificate?: boolean;
  /** Rodapé opcional (ex.: «Pré-visualização com dados de exemplo»). */
  footer?: string;
}

const QR_CAPTION: Record<string, string> = {
  pt: 'Verifique a autenticidade',
  en: 'Verify authenticity',
  fr: 'Vérifiez l’authenticité',
};
const SIZE = { h1: 24, h2: 18, h3: 14, p: 12, li: 12, hr: 12 } as const;

function fontOf(run: PdfRun): string {
  if (run.bold && run.italic) return 'Helvetica-BoldOblique';
  if (run.bold) return 'Helvetica-Bold';
  if (run.italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

export async function renderTemplatePdf(input: TemplatePdfInput): Promise<Buffer> {
  const layout = input.certificate ? 'landscape' : 'portrait';
  const doc = new PDFDocument({
    size: 'A4',
    layout,
    margin: 56,
    info: { Title: input.title, Producer: 'INNOVA' },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const align = input.certificate ? 'center' : 'left';
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  if (input.certificate) {
    doc
      .lineWidth(2)
      .rect(24, 24, doc.page.width - 48, doc.page.height - 48)
      .stroke();
    doc.moveDown(2);
  }

  for (const b of htmlToBlocks(input.html)) {
    if (b.kind === 'hr') {
      doc.moveDown(0.3);
      const y = doc.y;
      doc
        .moveTo(doc.page.margins.left, y)
        .lineTo(doc.page.margins.left + width, y)
        .lineWidth(0.5)
        .stroke();
      doc.moveDown(0.5);
      continue;
    }
    const size = SIZE[b.kind];
    const prefix = b.kind === 'li' ? (b.order ? `${b.order}. ` : '•  ') : '';
    const indent = b.kind === 'li' ? 14 : 0;
    const runs: PdfRun[] = prefix
      ? [{ text: prefix, bold: false, italic: false }, ...b.runs]
      : b.runs;
    runs.forEach((r, i) => {
      doc.font(fontOf(r)).fontSize(size);
      doc.text(r.text, i === 0 ? doc.page.margins.left + indent : undefined, undefined, {
        continued: i < runs.length - 1,
        align,
        width: width - indent,
      });
    });
    doc.moveDown(b.kind.startsWith('h') ? 0.6 : 0.4);
  }

  if (input.qrUrl) {
    const qr = await QRCode.toBuffer(input.qrUrl, { margin: 1, width: 240 });
    const box = 84;
    const needed = box + 36;
    if (doc.y + needed > doc.page.height - doc.page.margins.bottom) doc.addPage();
    const y = doc.page.height - doc.page.margins.bottom - needed;
    const x = input.certificate
      ? (doc.page.width - box) / 2
      : doc.page.width - doc.page.margins.right - box;
    doc.image(qr, x, y, { width: box, height: box });
    doc
      .font('Helvetica')
      .fontSize(8)
      .text(QR_CAPTION[input.locale] ?? QR_CAPTION.pt, x - 40, y + box + 2, {
        width: box + 80,
        align: 'center',
        lineBreak: false,
      });
  }

  if (input.footer) {
    doc.page.margins.bottom = 0; // o rodapé fica na margem: sem isto o pdfkit abria uma página nova
    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .text(input.footer, doc.page.margins.left, doc.page.height - 36, {
        width,
        align: 'center',
        lineBreak: false,
      });
  }

  doc.end();
  return done;
}
