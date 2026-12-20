import JSZip from 'jszip';
import { extractText } from './document-text';

describe('extractText (sem OCR)', () => {
  it('lê texto simples', async () => {
    expect(await extractText('text/plain', Buffer.from('Olá mundo'))).toBe('Olá mundo');
  });

  it('lê DOCX (parágrafos e entidades XML)', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      '<w:document><w:p><w:r><w:t>Nome: Ana &amp; Co</w:t></w:r></w:p><w:p><w:r><w:t>Cargo: Analista</w:t></w:r></w:p></w:document>',
    );
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const text = await extractText(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes,
    );
    expect(text).toContain('Nome: Ana & Co');
    expect(text.split('\n')).toContain('Cargo: Analista');
  });

  it('imagens e ficheiros corrompidos devolvem vazio (sem OCR, nunca rebenta)', async () => {
    expect(await extractText('image/png', Buffer.from([1, 2, 3]))).toBe('');
    expect(await extractText('application/pdf', Buffer.from('não é um pdf'))).toBe('');
  });
});
