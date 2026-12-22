import { FormSchema, validateAnswers, validateSchema } from './form-schema';

const schema: FormSchema = {
  sections: [
    {
      title: 'Dados',
      fields: [
        { key: 'motivo', type: 'TEXT', label: 'Motivo', required: true },
        { key: 'tipo', type: 'LIST', label: 'Tipo', options: ['A', 'B'] },
        {
          key: 'detalhe',
          type: 'LONG_TEXT',
          label: 'Detalhe',
          required: true,
          showIf: { field: 'tipo', equals: 'B' },
        },
        { key: 'dias', type: 'NUMBER', label: 'Dias', min: 1, max: 10 },
      ],
    },
  ],
};

describe('form-schema', () => {
  it('aceita um esquema válido', () => {
    expect(validateSchema(schema)).toEqual([]);
  });

  it('recusa chaves repetidas, listas sem opções e condições para campos futuros', () => {
    const bad = {
      sections: [
        {
          title: 'S',
          fields: [
            { key: 'a', type: 'LIST', label: 'A' },
            { key: 'a', type: 'TEXT', label: 'A2' },
            { key: 'b', type: 'TEXT', label: 'B', showIf: { field: 'zzz', equals: 1 } },
          ],
        },
      ],
    };
    const errs = validateSchema(bad).join(' | ');
    expect(errs).toMatch(/repetido/);
    expect(errs).toMatch(/opções/);
    expect(validateSchema({ sections: [] })).toHaveLength(1);
  });

  it('valida respostas, ignora ocultos e chaves desconhecidas', () => {
    const ok = validateAnswers(schema, {
      motivo: ' férias ',
      tipo: 'A',
      detalhe: 'x',
      extra: 'y',
      dias: '3',
    });
    expect(ok.errors).toEqual([]);
    expect(ok.clean).toEqual({ motivo: 'férias', tipo: 'A', dias: 3 });
  });

  it('exige o campo condicional só quando visível e valida intervalos', () => {
    const r = validateAnswers(schema, { motivo: 'm', tipo: 'B', dias: 99 });
    expect(r.errors.map(e => e.field).sort()).toEqual(['detalhe', 'dias']);
    expect(validateAnswers(schema, {}).errors.map(e => e.field)).toEqual(['motivo']);
    expect(validateAnswers(schema, { motivo: 'm', tipo: 'Z' }).errors[0].field).toBe('tipo');
  });
});
