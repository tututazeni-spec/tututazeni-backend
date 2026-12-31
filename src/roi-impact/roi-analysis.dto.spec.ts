import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import {
  ComputeRoiAnalysisDto,
  CreateRoiAnalysisDto,
  UpdateRoiAnalysisDto,
} from './roi-impact.dto';

async function messages(cls: new () => object, plain: object): Promise<string[]> {
  const walk = (errors: ValidationError[]): string[] =>
    errors.flatMap(e => [...Object.values(e.constraints ?? {}), ...walk(e.children ?? [])]);
  return walk(await validate(plainToInstance(cls, plain)));
}

describe('DTOs da análise de ROI — mensagens em português', () => {
  it('fator de isolamento acima de 1', async () => {
    expect(await messages(UpdateRoiAnalysisDto, { isolationFactor: 30 })).toEqual([
      'O fator de isolamento deve estar entre 0 e 1 (ex.: 0,3 para 30%).',
    ]);
  });

  it('nenhuma mensagem fica em inglês', async () => {
    const bad = { a: 'x'.repeat(5000), n: -1 };
    const all = [
      ...(await messages(CreateRoiAnalysisDto, {
        name: bad.a,
        initiativeType: 'X',
        initiativeId: 'x',
        departmentId: 'x',
        unit: bad.a,
        responsibleId: 'x',
        referencePeriodStart: 'x',
        referencePeriodEnd: 'x',
        measurementPeriodDays: bad.n,
      })),
      ...(await messages(UpdateRoiAnalysisDto, {
        name: bad.a,
        departmentId: 'x',
        unit: bad.a,
        responsibleId: 'x',
        referencePeriodStart: 'x',
        referencePeriodEnd: 'x',
        measurementPeriodDays: bad.n,
        costDirect: bad.n,
        costIndirect: bad.n,
        costOpportunity: bad.n,
        costItems: [{ category: 'X', label: '', amount: bad.n }],
        benefitType: 'X',
        benefitIndicator: bad.a,
        benefitBaselineValue: 'x',
        benefitExpectedValue: 'x',
        benefitConversionNote: bad.a,
        benefitValidatorId: 'x',
        evaluationModelUsed: bad.a,
        isolationFactor: bad.n,
        dataSource: bad.a,
        hasControlGroup: 'x',
        assumptions: bad.a,
      })),
      ...(await messages(ComputeRoiAnalysisDto, {
        monetaryBenefitOverride: bad.n,
        observations: bad.a,
      })),
    ];
    expect(all.length).toBeGreaterThan(30);
    expect(all.filter(m => / must | should |each value/.test(m))).toEqual([]);
  });
});
