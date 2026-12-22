import { htmlToBlocks, renderTemplatePdf } from './template-pdf';

describe('template-pdf', () => {
  it('converte HTML em blocos com negrito, listas e entidades', () => {
    const blocks = htmlToBlocks(
      '<h1>Certificado</h1><p>Certifica-se que <strong>Maria &amp; Filhos</strong> concluiu.</p>' +
        '<ol><li>Um</li><li>Dois</li></ol><ul><li>Ponto</li></ul><hr><p>Fim</p>',
    );
    expect(blocks.map(b => b.kind)).toEqual(['h1', 'p', 'li', 'li', 'li', 'hr', 'p']);
    expect(blocks[0].runs[0].bold).toBe(true);
    const p = blocks[1].runs;
    expect(p.map(r => r.text).join('')).toBe('Certifica-se que Maria & Filhos concluiu.');
    expect(p.find(r => r.text.includes('Maria'))?.bold).toBe(true);
    expect(blocks[2].order).toBe(1);
    expect(blocks[3].order).toBe(2);
    expect(blocks[4].order).toBeUndefined();
  });

  it('não gera blocos vazios nem texto de tags desconhecidas', () => {
    expect(htmlToBlocks('<p>  </p><div></div>')).toEqual([]);
    expect(
      htmlToBlocks('<p>a<br>b</p>')[0]
        .runs.map(r => r.text)
        .join(''),
    ).toBe('a\nb');
  });

  it('gera um PDF válido, com e sem QR', async () => {
    const html = '<h1>Certificado</h1><p>Maria da Silva concluiu o curso.</p>';
    const semQr = await renderTemplatePdf({ html, title: 'T', locale: 'pt' });
    const comQr = await renderTemplatePdf({
      html,
      title: 'T',
      locale: 'en',
      qrUrl: 'https://app.exemplo.ao/verify/CERT-1',
      certificate: true,
      footer: 'Preview',
    });
    expect(semQr.subarray(0, 5).toString()).toBe('%PDF-');
    expect(comQr.subarray(0, 5).toString()).toBe('%PDF-');
    // O QR é uma imagem embutida: o PDF com QR é maior e traz um objeto /Image.
    expect(comQr.length).toBeGreaterThan(semQr.length);
    expect(comQr.toString('latin1')).toContain('/Subtype /Image');
    expect(semQr.toString('latin1')).not.toContain('/Subtype /Image');
  });
});
