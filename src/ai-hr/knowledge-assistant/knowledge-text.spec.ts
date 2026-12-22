import { buildTsQuery, chunkText, fold, isExcluded, stripHtml, tokenize } from './knowledge-text';

describe('knowledge-text', () => {
  it('fold remove acentos e põe em minúsculas', () => {
    expect(fold('Férias Pagas — Açúcar')).toBe('ferias pagas — acucar');
  });

  it('tokenize ignora stopwords, curtas e duplicadas', () => {
    expect(tokenize('Quantos dias de férias tenho direito? Férias!')).toEqual([
      'dias',
      'ferias',
      'direito',
    ]);
  });

  it('buildTsQuery junta termos com OR e prefixo; vazio sem termos úteis', () => {
    expect(buildTsQuery('regras de férias')).toBe('regras:* | ferias:*');
    expect(buildTsQuery('o que é a')).toBe('');
  });

  it('stripHtml tira etiquetas e scripts', () => {
    expect(stripHtml('<p>Olá <b>mundo</b></p><script>x()</script>')).toBe('Olá mundo');
  });

  it('chunkText devolve secções únicas e respeita o tamanho', () => {
    const text = `# Intro\n${'a '.repeat(400)}\n# Regras\nTexto curto\n# Regras\nOutro`;
    const chunks = chunkText(text, 500);
    const sections = chunks.map(c => c.section);
    expect(new Set(sections).size).toBe(sections.length);
    expect(chunks.every(c => c.content.length <= 500)).toBe(true);
    expect(chunks.some(c => c.section.includes('(cont.)'))).toBe(true);
  });

  it('chunkText vazio devolve lista vazia', () => {
    expect(chunkText('   ')).toEqual([]);
  });

  describe('isExcluded', () => {
    it('exclui casos concretos confidenciais', () => {
      expect(isExcluded('Processo disciplinar n.º 12', [])).toBe(true);
      expect(isExcluded('Parecer jurídico sobre rescisão', [])).toBe(true);
      expect(isExcluded('Manual', ['Confidencial'])).toBe(true);
    });
    it('não exclui políticas gerais sobre o tema', () => {
      expect(isExcluded('Política do canal de denúncias', [])).toBe(false);
      expect(isExcluded('Regulamento disciplinar', [])).toBe(false);
    });
    it('respeita palavras de exclusão do administrador (sem acentos)', () => {
      expect(isExcluded('Plano de Reestruturação', [], ['reestruturacao'])).toBe(true);
    });
  });
});
