// Testes da lógica pura do módulo 19: IBAN, dinheiro, lançamentos, ICS, ficheiros, SSRF, biometria,
// cofre de segredos e xAPI.
import { isValidIban, ibanFromNib, maskIban, resolveIban } from './iban';
import { centsToString, parseMoneyToCents, toCents } from './money';
import { computePostings } from './postings';
import { buildIcs } from './ics';
import { delimited, resolveDelimiter } from './files';
import { urlProblem } from './net-guard';
import { eventHash, localParts, newToken, sha256 } from './bio';
import { maskSecrets, mergeSecrets, scrub, splitConfig } from './vault';
import { CONNECTOR_CATALOG, catalogEntry } from '../int.constants';
import { statementToResult } from '../lms/int-lms.service';
import { paged } from './paged';

describe('IBAN', () => {
  it('deriva o IBAN angolano do NIB e valida o módulo 97', () => {
    const nib = '004000008217140410151';
    const iban = ibanFromNib(nib);
    expect(iban).toMatch(/^AO\d{2}004000008217140410151$/);
    expect(isValidIban(iban as string)).toBe(true);
  });
  it('recusa IBAN com dígito trocado, tamanho errado ou lixo', () => {
    const iban = ibanFromNib('004000008217140410151') as string;
    const wrong = iban.slice(0, -1) + (iban.endsWith('1') ? '2' : '1');
    expect(isValidIban(wrong)).toBe(false);
    expect(isValidIban('AO06')).toBe(false);
    expect(isValidIban('not an iban')).toBe(false);
  });
  it('NIB com menos de 21 dígitos não gera IBAN', () => {
    expect(ibanFromNib('1234')).toBeNull();
  });
  it('resolveIban prefere o IBAN válido e cai para o NIB', () => {
    const iban = ibanFromNib('004000008217140410151') as string;
    expect(resolveIban(iban, null)).toBe(iban);
    expect(resolveIban('lixo', '004000008217140410151')).toBe(iban);
    expect(resolveIban(null, null)).toBeNull();
  });
  it('mascara o IBAN deixando só os 4 últimos dígitos', () => {
    const masked = maskIban('AO06004000008217140410151');
    expect(masked.endsWith('0151')).toBe(true);
    expect(masked).not.toContain('8217');
  });
});

describe('dinheiro em cêntimos', () => {
  it('arredonda sem erros de vírgula flutuante', () => {
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(1234.565)).toBe(123457);
    expect(centsToString(123457)).toBe('1234.57');
    expect(centsToString(5, ',')).toBe('0,05');
    expect(centsToString(-250)).toBe('-2.50');
  });
  it('lê valores com vírgula ou ponto e recusa lixo', () => {
    expect(parseMoneyToCents('12,5')).toBe(1250);
    expect(parseMoneyToCents('12.50')).toBe(1250);
    expect(parseMoneyToCents('abc')).toBeNull();
  });
});

describe('computePostings', () => {
  const slip = (departmentId: number | null, net: number) => ({
    departmentId,
    totalEarnings: 1000,
    grossSalary: 1000,
    netSalary: net,
    incomeTax: 100,
    socialSecurity: 30,
    employerInss: 80,
  });
  it('equilibra débito e crédito por construção', () => {
    const t = computePostings([slip(1, 850), slip(1, 840), slip(2, 850), slip(null, 850)]);
    expect(t.debitCents).toBe(t.creditCents);
    expect(t.byDepartment.size).toBe(3);
    expect(t.byDepartment.get(1)?.SALARY_EXPENSE).toBe(200_000);
  });
  it('um recibo com líquido a mais continua equilibrado e é assinalado', () => {
    const t = computePostings([slip(1, 990)]);
    expect(t.debitCents).toBe(t.creditCents);
    expect(t.issues.length).toBe(1);
  });
});

describe('ICS', () => {
  it('gera um calendário válido e não vaza o motivo da ausência', () => {
    const ics = buildIcs('Teste', [
      {
        uid: 'a@x',
        title: 'Ausente',
        start: new Date('2027-01-04T00:00:00Z'),
        end: new Date('2027-01-06T00:00:00Z'),
        allDay: true,
      },
      {
        uid: 'b@x',
        title: 'Formação; "A", B',
        start: new Date('2027-01-04T09:00:00Z'),
        end: new Date('2027-01-04T10:00:00Z'),
      },
    ]);
    expect(ics.startsWith('BEGIN:VCALENDAR')).toBe(true);
    expect(ics).toContain('DTSTART;VALUE=DATE:20270104');
    expect(ics).toContain('DTEND;VALUE=DATE:20270107'); // fim exclusivo
    expect(ics).toContain('SUMMARY:Formação\\; "A"\\, B');
    expect(ics.split('\r\n').every(l => l.length <= 75)).toBe(true);
  });
});

describe('ficheiros delimitados', () => {
  it('usa o separador pedido e neutraliza fórmulas', () => {
    expect(resolveDelimiter('TAB')).toBe('\t');
    expect(resolveDelimiter(undefined)).toBe(';');
    const f = delimited(['a', 'b'], [['=CMD()', 'x;y']], ';');
    expect(f).toContain("'=CMD()");
    expect(f).toContain('"x;y"');
  });
});

describe('proteção SSRF', () => {
  it('recusa destinos internos, credenciais no URL e protocolos não https', () => {
    expect(urlProblem('https://localhost/x', false)).not.toBeNull();
    expect(urlProblem('https://10.0.0.5/x', false)).not.toBeNull();
    expect(urlProblem('https://169.254.169.254/latest', false)).not.toBeNull();
    expect(urlProblem('https://user:pw@api.exemplo.ao/x', false)).not.toBeNull();
    expect(urlProblem('http://api.exemplo.ao/x', false)).not.toBeNull();
    expect(urlProblem('ftp://api.exemplo.ao/x', true)).not.toBeNull();
    expect(urlProblem('https://api.exemplo.ao/x', false)).toBeNull();
    expect(urlProblem('http://api.exemplo.ao/x', true)).toBeNull();
  });
});

describe('biometria', () => {
  it('o hash deduplica ao segundo e separa dispositivo/utilizador', () => {
    const t = new Date('2027-01-04T08:00:00.100Z');
    expect(eventHash('d1', '7', t)).toBe(
      eventHash('d1', '7', new Date('2027-01-04T08:00:00.900Z')),
    );
    expect(eventHash('d1', '7', t)).not.toBe(eventHash('d2', '7', t));
    expect(eventHash('d1', '7', t)).not.toBe(eventHash('d1', '8', t));
  });
  it('converte para o dia/hora civil do fuso do relógio', () => {
    const p = localParts(new Date('2027-01-04T23:30:00Z'), 'Africa/Luanda'); // UTC+1
    expect(p.ymd).toBe('2027-01-05');
    expect(p.hhmm).toBe('00:30');
    expect(localParts(new Date('2027-01-04T10:00:00Z'), 'Fuso/Invalido').hhmm).toBe('11:00');
  });
  it('o token só se guarda como hash e mostra um prefixo curto', () => {
    const t = newToken('ibt');
    expect(t.raw.startsWith('ibt_')).toBe(true);
    expect(t.hash).toBe(sha256(t.raw));
    expect(t.preview.length).toBeLessThan(t.raw.length);
  });
});

describe('cofre de segredos', () => {
  const entry = catalogEntry('email.smtp');
  it('separa segredos de parâmetros públicos segundo o catálogo', () => {
    const { config, secrets } = splitConfig(entry?.fields ?? [], {
      host: 'smtp.exemplo.ao',
      port: '587',
      password: 'segredo-123',
      desconhecido: 'x',
    });
    expect(config).toEqual({ host: 'smtp.exemplo.ao', port: 587 });
    expect(secrets).toEqual({ password: 'segredo-123' });
  });
  it('mascara os segredos e só os troca quando se escreve um novo', () => {
    expect(maskSecrets(entry?.fields ?? [], { password: 'x' })).toEqual({ password: '••••••' });
    expect(mergeSecrets({ password: 'antigo' }, { password: '' })).toEqual({ password: 'antigo' });
    expect(mergeSecrets({ password: 'antigo' }, { password: '••••••' })).toEqual({
      password: 'antigo',
    });
    expect(mergeSecrets({ password: 'antigo' }, { password: 'novo' })).toEqual({
      password: 'novo',
    });
  });
  it('remove segredos das mensagens de erro', () => {
    expect(
      scrub('auth falhou com segredo-123 no servidor', { password: 'segredo-123' }),
    ).not.toContain('segredo-123');
  });
});

describe('catálogo de conectores', () => {
  it('só marca como disponíveis conectores sem campos em falta e códigos únicos', () => {
    const codes = CONNECTOR_CATALOG.map(c => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of CONNECTOR_CATALOG.filter(x => !x.available)) expect(c.fields).toEqual([]);
  });
});

describe('xAPI', () => {
  it('converte uma declaração de conclusão', () => {
    const r = statementToResult({
      actor: { mbox: 'mailto:ana@empresa.ao' },
      verb: { id: 'http://adlnet.gov/expapi/verbs/completed' },
      object: { id: 'https://lms.exemplo.ao/cursos/42' },
      result: { score: { scaled: 0.85 } },
      timestamp: '2027-01-04T10:00:00Z',
    });
    expect(r).toEqual({
      externalUserId: 'ana@empresa.ao',
      externalCourseId: 'https://lms.exemplo.ao/cursos/42',
      status: 'COMPLETED',
      score: 85,
      completedAt: '2027-01-04T10:00:00Z',
    });
  });
  it('ignora declarações sem ator, atividade ou verbo conhecido', () => {
    expect(statementToResult({ verb: { id: 'x/completed' } })).toBeNull();
    expect(
      statementToResult({
        actor: { mbox: 'mailto:a@b.c' },
        verb: { id: 'x/danced' },
        object: { id: 'y' },
      }),
    ).toBeNull();
  });
});

describe('paginação', () => {
  it('segue o formato do resto da API', () => {
    expect(paged([1, 2], 25, 2, 10)).toEqual({
      data: [1, 2],
      meta: { total: 25, page: 2, limit: 10, totalPages: 3 },
    });
    expect(paged([], 0, 1, 10).meta.totalPages).toBe(1);
  });
});
