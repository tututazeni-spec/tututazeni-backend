// Modelos de documentos: variáveis permitidas, validação e substituição (funções puras).
import { LrDocumentKind } from '@prisma/client';
import {
  DEFAULT_TEMPLATES,
  DOCUMENT_VARIABLES,
  extractVariables,
  formatDate,
  renderTemplate,
  unknownVariables,
} from './lr-document-templates';

const KINDS = Object.values(LrDocumentKind);

describe('modelos por omissão', () => {
  it.each(KINDS)('%s só usa variáveis que o seu tipo permite (corpo e assinaturas)', kind => {
    const t = DEFAULT_TEMPLATES[kind];
    expect(unknownVariables(kind, t.body)).toEqual([]);
    for (const sig of t.signatures) expect(unknownVariables(kind, sig)).toEqual([]);
  });

  it('todas as variáveis permitidas são únicas por tipo', () => {
    for (const kind of KINDS) {
      const vars = DOCUMENT_VARIABLES[kind];
      expect(new Set(vars).size).toBe(vars.length);
    }
  });

  it('os modelos por omissão não citam artigos nem números de lei', () => {
    for (const kind of KINDS) {
      expect(DEFAULT_TEMPLATES[kind].body).not.toMatch(/art(igo|\.)\s*\d|lei\s*n/i);
    }
  });
});

describe('unknownVariables', () => {
  it('aceita variáveis do tipo e recusa as de outro tipo ou inventadas', () => {
    expect(unknownVariables('CHARGE', 'Olá {{employee.fullName}} {{ charge.facts }}')).toEqual([]);
    expect(unknownVariables('CHARGE', '{{decision.outcome}}')).toEqual(['decision.outcome']);
    expect(unknownVariables('CHARGE', '{{process.env.SECRET}} {{x}}')).toEqual([
      'process.env.SECRET',
      'x',
    ]);
  });
});

describe('renderTemplate', () => {
  it('substitui todas as ocorrências, com ou sem espaços', () => {
    expect(renderTemplate('{{a.b}} e {{ a.b }} e {{c}}', { 'a.b': 'X', c: 'Y' })).toBe('X e X e Y');
  });

  it('recusa emitir com variáveis sem valor (nunca deixa lacunas)', () => {
    expect(() => renderTemplate('{{a}} {{b}}', { a: '1' })).toThrow(/b/);
  });

  it('o valor é texto simples: não é reinterpretado como modelo', () => {
    expect(renderTemplate('{{a}}', { a: '{{b}}', b: 'SEGREDO' })).toBe('{{b}}');
  });

  it('extractVariables não repete', () => {
    expect(extractVariables('{{a}} {{a}} {{b.c}}')).toEqual(['a', 'b.c']);
  });
});

describe('formatDate', () => {
  it('usa travessão para datas em falta', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate(undefined)).toBe('—');
  });
  it('formata em pt-PT no fuso de Luanda', () => {
    expect(formatDate(new Date('2027-03-05T12:00:00Z'))).toMatch(/2027/);
  });
});
