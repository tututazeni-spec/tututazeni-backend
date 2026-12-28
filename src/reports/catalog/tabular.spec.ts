import {
  CompetencyCategory,
  ContentFormat,
  CourseLevel,
  PayslipStatus,
  RecruitmentChannelType,
  RecruitmentVacancyStatus,
  RoiAnalysisStatus,
  RoiInitiativeType,
  TrainingPlanPeriod,
  TrainingPlanStatus,
  TrainingType,
} from '@prisma/client';
import { cell, labelFor, toRows } from './tabular';

// Os ficheiros exportados não podem levar códigos internos nem inglês.
describe('relatórios exportados em português', () => {
  // Siglas e nomes de formato que se escrevem assim em português.
  const SAME = new Set(['PDI', 'PDF', 'SCORM', 'HTML5']);

  it.each(
    Object.entries({
      CompetencyCategory,
      ContentFormat,
      CourseLevel,
      PayslipStatus,
      RecruitmentChannelType,
      RecruitmentVacancyStatus,
      RoiAnalysisStatus,
      RoiInitiativeType,
      TrainingPlanPeriod,
      TrainingPlanStatus,
      TrainingType,
    }),
  )('traduz todos os valores de %s', (_name, values) => {
    const raw = Object.values(values as Record<string, string>).filter(
      v => !SAME.has(v) && cell(v) === v,
    );
    expect(raw).toEqual([]);
  });

  it('traduz a origem das horas de trabalho (Saúde e Segurança)', () => {
    expect(cell('ESTIMATED')).toBe('Estimativa');
    expect(cell('NONE')).toBe('Sem dados');
  });

  it('dá rótulo português à coluna do colaborador', () => {
    expect(labelFor('collaborator')).toBe('Colaborador');
  });

  it('marca as colunas e indicadores em dinheiro', () => {
    const report = {
      title: 't',
      generatedAt: new Date(),
      summary: [
        { label: 'Custo total', value: 1500 },
        { label: 'Pedidos no período', value: 3 },
      ],
      sections: [
        {
          title: 's',
          columns: [
            { key: 'budget', label: 'Orçamento' },
            { key: 'overtime', label: 'Horas extra' },
          ],
          rows: [{ budget: 10, overtime: 2 }],
        },
      ],
    };
    expect(toRows(report).money.map(m => [...m])).toEqual([['Valor'], [], ['Orçamento']]);
    expect([...toRows(report, true).money[2]]).toEqual(['Orçamento', 'Horas extra']);
  });
});
