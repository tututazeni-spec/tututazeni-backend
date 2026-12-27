import { prefillFromCvText } from './cv-prefill';

describe('prefillFromCvText', () => {
  const cv = [
    'João Manuel da Silva',
    'Analista Financeiro',
    'joao.silva@exemplo.com | +244 923 456 789',
    'https://www.linkedin.com/in/joaosilva',
    'Mais de 8 anos de experiência em controlo de gestão.',
    'Formação',
    'Licenciatura em Economia',
    'Competências',
    'Excel, Power BI; SAP',
    'Idiomas',
    'Português, Inglês',
  ].join('\n');

  it('extrai contactos, nome e ligações', () => {
    const r = prefillFromCvText(cv);
    expect(r.fullName).toBe('João Manuel da Silva');
    expect(r.email).toBe('joao.silva@exemplo.com');
    expect(r.phone).toContain('923');
    expect(r.linkedinUrl).toBe('https://www.linkedin.com/in/joaosilva');
  });

  it('extrai perfil profissional', () => {
    const r = prefillFromCvText(cv);
    expect(r.headline).toBe('Analista Financeiro');
    expect(r.yearsOfExperience).toBe(8);
    expect(r.academicLevel).toBe('Licenciatura');
    expect(r.skills).toEqual(['Excel', 'Power BI', 'SAP']);
    expect(r.languages).toEqual(expect.arrayContaining(['Português', 'Inglês']));
  });

  it('não inventa nada com texto vazio', () => {
    const r = prefillFromCvText('');
    expect(r.email).toBeUndefined();
    expect(r.skills).toEqual([]);
  });
});
