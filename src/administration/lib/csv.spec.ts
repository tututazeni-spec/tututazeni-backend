import { isFormulaCell, parseCsv, rowsToObjects, safeCell, toCsv } from './csv';

describe('csv', () => {
  it('deteta fórmulas mas deixa passar números com sinal', () => {
    expect(isFormulaCell('=SUM(A1)')).toBe(true);
    expect(isFormulaCell('@cmd')).toBe(true);
    expect(isFormulaCell('+244923000000x')).toBe(true);
    expect(isFormulaCell('-15')).toBe(false);
    expect(isFormulaCell('+12,5')).toBe(false);
    expect(isFormulaCell('Recursos Humanos')).toBe(false);
  });

  it('neutraliza fórmulas na exportação com um apóstrofo', () => {
    expect(safeCell('=1+1')).toBe("'=1+1");
    expect(safeCell(null)).toBe('');
  });

  it('exporta com BOM, aspas e cabeçalho', () => {
    const out = toCsv(['a', 'b'], [['x,y', 'say "hi"']]);
    expect(out.startsWith('\uFEFF')).toBe(true);
    expect(out).toContain('"x,y"');
    expect(out).toContain('"say ""hi"""');
  });

  it('lê CSV com ; e aspas e ignora linhas vazias', () => {
    const rows = parseCsv('\uFEFFcode;name\r\nRH;"Recursos; Humanos"\r\n\r\nTI;Tecnologia');
    expect(rows).toEqual([
      ['code', 'name'],
      ['RH', 'Recursos; Humanos'],
      ['TI', 'Tecnologia'],
    ]);
  });

  it('converte para objetos com cabeçalhos normalizados', () => {
    const { headers, items } = rowsToObjects([
      ['Code', 'Parent Code'],
      ['RH', 'X'],
    ]);
    expect(headers).toEqual(['code', 'parentcode']);
    expect(items[0]).toEqual({ code: 'RH', parentcode: 'X' });
  });
});
