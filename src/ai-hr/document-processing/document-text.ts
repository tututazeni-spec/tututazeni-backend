// src/ai-hr/document-processing/document-text.ts
// Extracção de TEXTO local (sem OCR): PDF com camada de texto, DOCX e texto simples. Imagens e
// PDFs digitalizados devolvem texto vazio → o documento fica «ilegível, rever manualmente».
// O texto vive só em memória durante o processamento; nunca é guardado nem enviado em bruto.
import JSZip from 'jszip';

export const TEXT_MIMES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  csv: 'text/csv',
} as const;

const MAX_TEXT_CHARS = 60_000;

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

async function docxText(bytes: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) return '';
  return decodeXml(
    xml
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:tab\/>/g, ' ')
      .replace(/<[^>]+>/g, ''),
  );
}

async function pdfText(bytes: Buffer): Promise<string> {
  const mod = await import('pdf-parse/lib/pdf-parse.js');
  const r = await mod.default(bytes);
  return r.text ?? '';
}

/** Devolve o texto do ficheiro, ou '' se não houver camada de texto (imagem, PDF digitalizado). */
export async function extractText(mimeType: string, bytes: Buffer): Promise<string> {
  try {
    let text = '';
    if (mimeType === TEXT_MIMES.pdf) text = await pdfText(bytes);
    else if (mimeType === TEXT_MIMES.docx) text = await docxText(bytes);
    else if (mimeType === TEXT_MIMES.txt || mimeType === TEXT_MIMES.csv) {
      text = bytes.toString('utf8');
    }
    return text.split(String.fromCharCode(0)).join('').slice(0, MAX_TEXT_CHARS);
  } catch {
    return '';
  }
}
