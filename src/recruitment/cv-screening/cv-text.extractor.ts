// src/recruitment/cv-screening/cv-text.extractor.ts
// Extração de texto de CV (PDF/DOCX) a partir de um data URL, sem dependências novas:
//  - DOCX: zip (directório validado por common/files/zip-directory) → word/document.xml → texto.
//  - PDF: leitura best-effort das operações de texto (Tj/TJ) dos streams (zlib nativo).
//    Cobre PDFs gerados por editores de texto; PDFs digitalizados (imagem) ou com fontes de
//    codificação especial não dão texto — o chamador trata isso como falha recuperável.
// Nunca é feito fetch de URLs externas (SSRF): só data URLs já validados no upload.
import { inflateRawSync, inflateSync } from 'zlib';
import { readZipDirectory } from '../../common/files/zip-directory';

export const MAX_CV_CHARS = 15_000;
const MAX_ZIP_ENTRY_BYTES = 8 * 1024 * 1024;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface DataUrlFile {
  mime: string;
  buffer: Buffer;
}

export function parseDataUrl(dataUrl: string): DataUrlFile | null {
  const m = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) return null;
  return { mime: m[1].toLowerCase(), buffer: Buffer.from(m[2].replace(/\s+/g, ''), 'base64') };
}

export async function extractCvText(dataUrl: string): Promise<string> {
  const file = parseDataUrl(dataUrl);
  if (!file) throw new Error('O CV não está num formato legível pelo sistema.');
  let text: string;
  if (file.mime === 'application/pdf') text = pdfToText(file.buffer);
  else if (file.mime === DOCX_MIME) text = docxToText(file.buffer);
  else throw new Error('Tipo de ficheiro de CV não suportado para triagem.');
  const clean = text
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean.slice(0, MAX_CV_CHARS);
}

function docxToText(buf: Buffer): string {
  const xml = readZipEntry(buf, 'word/document.xml').toString('utf8');
  return xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** Lê o conteúdo de uma entrada de um ZIP (stored/deflate), com limite de tamanho. */
function readZipEntry(buf: Buffer, name: string): Buffer {
  const dir = readZipDirectory(buf);
  if (!dir.ok) throw new Error('Documento Word inválido.');
  const meta = dir.entries.find(e => e.name === name);
  if (!meta || meta.encrypted) throw new Error('Documento Word inválido.');
  if (meta.uncompressedSize > MAX_ZIP_ENTRY_BYTES)
    throw new Error('Documento Word demasiado grande.');
  // Localiza a entrada no directório central para obter o offset do cabeçalho local.
  let p = buf.readUInt32LE(buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 16);
  for (let n = 0; n < 5000 && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    if (buf.toString('utf8', p + 46, p + 46 + nameLen) === name) {
      const method = buf.readUInt16LE(p + 10);
      const compressed = buf.readUInt32LE(p + 20);
      const local = buf.readUInt32LE(p + 42);
      if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) break;
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + compressed);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
      break;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('Documento Word inválido.');
}

/** Decodifica uma string literal PDF `( … )` (escapes \n \r \t \( \) \\ e octais). */
function unescapePdfString(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_m, e: string) => {
    switch (e) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'b':
      case 'f':
        return '';
      case '(':
      case ')':
      case '\\':
        return e;
      default:
        return String.fromCharCode(parseInt(e, 8));
    }
  });
}

function pdfToText(buf: Buffer): string {
  const raw = buf.toString('latin1');
  const lines: string[] = [];
  const streams = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let sm: RegExpExecArray | null;
  while ((sm = streams.exec(raw))) {
    let data = Buffer.from(sm[1], 'latin1');
    try {
      data = inflateSync(data);
    } catch {
      /* stream não comprimido: usa como está */
    }
    const content = data.toString('latin1');
    if (!/\bBT\b/.test(content)) continue;
    // Operadores de texto e de mudança de linha, pela ordem em que aparecem.
    const ops = /\[((?:\\.|[^\]\\])*)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*Tj|\b(T\*|Td|TD|ET)\b/g;
    let om: RegExpExecArray | null;
    let line = '';
    while ((om = ops.exec(content))) {
      if (om[1] !== undefined) {
        const parts = /\(((?:\\.|[^\\()])*)\)|(-?\d+(?:\.\d+)?)/g;
        let pm: RegExpExecArray | null;
        while ((pm = parts.exec(om[1]))) {
          if (pm[1] !== undefined) line += unescapePdfString(pm[1]);
          else if (Number(pm[2]) < -200) line += ' ';
        }
      } else if (om[2] !== undefined) {
        line += unescapePdfString(om[2]);
      } else if (line) {
        lines.push(line);
        line = '';
      }
    }
    if (line) lines.push(line);
  }
  return lines.join('\n');
}

/** Remove contactos do texto antes de o enviar ao fornecedor de IA (minimização de dados). */
export function redactContacts(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(\+?\d[\d\s().-]{7,}\d)/g, '[telefone]');
}
