import {
  allDates,
  buildWarnings,
  classify,
  displayValue,
  extractFields,
  groundedInText,
  maskValue,
  namesMatch,
  parseDate,
} from './document-logic';

const BI = `REPÚBLICA DE ANGOLA
BILHETE DE IDENTIDADE
Nome: Ana Maria da Silva
Número do documento: 004567890LA041
Data de nascimento: 12/03/1990
Data de emissão: 01/02/2020
Data de validade: 01/02/2030
Naturalidade: Luanda  Filiação: José da Silva e Maria da Silva`;

const ATESTADO = `ATESTADO MÉDICO – FICHA DE APTIDÃO PARA O TRABALHO
Medicina do Trabalho
Colaborador: Ana Maria da Silva
Diagnóstico: informação clínica reservada que nunca deve ser lida
Conclusão: APTO
Data de emissão: 10/01/2025
Válido até: 10/01/2026`;

describe('classify', () => {
  it('reconhece BI pelo número e palavras-chave', () => {
    const r = classify(BI);
    expect(r.type).toBe('ID_DOCUMENT');
    expect(r.confidence).toBeGreaterThan(0.7);
  });
  it('reconhece atestado médico', () => {
    expect(classify(ATESTADO).type).toBe('MEDICAL_CERTIFICATE');
  });
  it('texto sem pistas fica em OUTRO com confiança baixa', () => {
    expect(classify('Lorem ipsum dolor sit amet').type).toBe('OTHER');
  });
});

describe('parseDate / allDates', () => {
  it('aceita vários formatos e rejeita datas impossíveis', () => {
    expect(parseDate('12/03/1990')).toBe('1990-03-12');
    expect(parseDate('12 de março de 2025')).toBe('2025-03-12');
    expect(parseDate('2025-03-12')).toBe('2025-03-12');
    expect(parseDate('31/02/2025')).toBeNull();
  });
  it('recolhe todas as datas', () => {
    expect(allDates('de 01/02/2020 até 3 de maio de 2021')).toEqual(
      new Set(['2020-02-01', '2021-05-03']),
    );
  });
});

describe('extractFields', () => {
  it('extrai os campos do BI com confiança e marca o número como mascarado', () => {
    const f = Object.fromEntries(extractFields('ID_DOCUMENT', BI).map(x => [x.key, x]));
    expect(f.fullName.value).toBe('Ana Maria da Silva');
    expect(f.documentNumber).toMatchObject({ value: '004567890LA041', masked: true });
    expect(f.documentNumber.confidence).toBeGreaterThan(0.9);
    expect(f.birthDate.value).toBe('1990-03-12');
    expect(f.expiryDate.value).toBe('2030-02-01');
  });

  it('atestado: só aptidão e validade — o diagnóstico nunca aparece em nenhum campo', () => {
    const fields = extractFields('MEDICAL_CERTIFICATE', ATESTADO);
    const f = Object.fromEntries(fields.map(x => [x.key, x.value]));
    expect(f.fitness).toBe('APTO');
    expect(f.validUntil).toBe('2026-01-10');
    expect(JSON.stringify(fields)).not.toMatch(/clínica|diagn/i);
  });

  it('«inapto» não é confundido com «apto»', () => {
    const f = extractFields('MEDICAL_CERTIFICATE', 'Conclusão: INAPTO para o trabalho');
    expect(f.find(x => x.key === 'fitness')?.value).toBe('INAPTO');
  });
});

describe('buildWarnings', () => {
  const registry = { fullName: 'Ana Maria da Silva', birthDate: '1990-03-12' };
  const today = new Date('2026-06-01');

  it('documento coerente e válido não tem avisos', () => {
    const fields = extractFields('ID_DOCUMENT', BI);
    expect(buildWarnings({ type: 'ID_DOCUMENT', text: BI, fields, registry, today })).toEqual([]);
  });

  it('detecta nome e data de nascimento inconsistentes com o registo', () => {
    const fields = extractFields('ID_DOCUMENT', BI);
    const w = buildWarnings({
      type: 'ID_DOCUMENT',
      text: BI,
      fields,
      registry: { fullName: 'Carlos Pereira', birthDate: '1985-01-01' },
      today,
    });
    expect(w).toEqual(expect.arrayContaining(['INCONSISTENT_NAME', 'INCONSISTENT_BIRTHDATE']));
  });

  it('detecta expirado e incompleto', () => {
    const fields = extractFields('MEDICAL_CERTIFICATE', ATESTADO);
    expect(buildWarnings({ type: 'MEDICAL_CERTIFICATE', text: ATESTADO, fields, today })).toContain(
      'EXPIRED',
    );
    const vazio = extractFields('ID_DOCUMENT', 'x'.repeat(60));
    expect(
      buildWarnings({ type: 'ID_DOCUMENT', text: 'x'.repeat(60), fields: vazio, today }),
    ).toContain('INCOMPLETE');
  });

  it('texto vazio ou curto é ilegível (digitalização sem OCR)', () => {
    expect(buildWarnings({ type: 'OTHER', text: '  ', fields: [] })).toEqual(['ILLEGIBLE']);
  });
});

describe('namesMatch', () => {
  it('tolera apelidos em falta e acentos, mas não nomes diferentes', () => {
    expect(namesMatch('Ana Silva', 'Ana Maria da Silva')).toBe(true);
    expect(namesMatch('JOÃO PEREIRA', 'Joao Pereira')).toBe(true);
    expect(namesMatch('Carlos Pereira', 'Ana Silva')).toBe(false);
  });
});

describe('mascaramento', () => {
  it('mantém só os 3 últimos caracteres e oculta valores curtos', () => {
    expect(maskValue('004567890LA041')).toBe('••••••••041');
    expect(maskValue('123')).toBe('••••');
    expect(maskValue(null)).toBeNull();
  });
  it('campo mascarado só se revela quando pedido; o corrigido tem prioridade', () => {
    const f = { value: '004567890LA041', correctedValue: null, masked: true };
    expect(displayValue(f, false)).toBe('••••••••041');
    expect(displayValue(f, true)).toBe('004567890LA041');
    expect(displayValue({ ...f, correctedValue: '999999999XX999' }, true)).toBe('999999999XX999');
  });
});

describe('groundedInText', () => {
  const text = 'Certificado de Excel Avançado, 40 horas, emitido em 05/04/2024 pela Academia X.';
  it('só aceita valores que existam no documento', () => {
    expect(groundedInText('Excel Avançado', 'text', text)).toBe(true);
    expect(groundedInText('Python', 'text', text)).toBe(false);
    expect(groundedInText('2024-04-05', 'date', text)).toBe(true);
    expect(groundedInText('2024-05-05', 'date', text)).toBe(false);
    expect(groundedInText('40', 'number', text)).toBe(true);
  });
});

describe('CV (16.5)', () => {
  const CV = `CURRICULUM VITAE
Dados pessoais
Nome: Ana Pereira
Objectivo profissional: Analista financeira
Habilitações literárias: Licenciatura em Economia
Experiência profissional: 5 anos em contabilidade
Competências: Excel avançado, Power BI, gestão de projectos
Idiomas: Português, Inglês`;

  it('classifica um CV (mesmo com palavras de diploma) e extrai competências e habilitações', () => {
    expect(classify(CV).type).toBe('CV');
    const fields = extractFields('CV', CV);
    const val = (k: string) => fields.find(f => f.key === k)?.value;
    expect(val('holderName')).toBe('Ana Pereira');
    expect(val('skills')).toContain('Excel avançado');
    expect(val('education')).toContain('Economia');
    expect(val('languages')).toContain('Inglês');
  });
});
