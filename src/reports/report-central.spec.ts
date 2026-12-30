import { reportScope } from './report-scope';
import { nextRun } from './report-schedule.runner';
import { retentionCohorts, suppress, addMonths } from './catalog/aggregate-reports.service';
import { toRows, toTabular } from './catalog/tabular';
import type { CurrentUserData } from '../common/decorators';

const user = (name: string) => ({ id: 7, role: { name } }) as CurrentUserData;
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('Central de Relatórios', () => {
  it('só ADMIN/RH vêem a organização; chefias ficam limitadas à equipa', () => {
    expect(reportScope(user('ADMIN'))).toBeUndefined();
    expect(reportScope(user('RH'))).toBeUndefined();
    for (const role of ['GESTOR', 'LIDER', 'DIRECTOR']) {
      expect(JSON.stringify(reportScope(user(role)))).toContain('"managerId":7');
    }
  });

  it('agendamentos: primeira execução no início, ONCE não repete, fim de mês não transborda', () => {
    expect(nextRun('DAILY', d('2026-01-01'), null)).toEqual(d('2026-01-01'));
    expect(nextRun('ONCE', d('2026-01-01'), d('2026-01-01'))).toBeNull();
    expect(nextRun('MONTHLY', d('2026-01-01'), d('2026-01-31'))).toEqual(d('2026-02-28'));
    expect(nextRun('WEEKLY', d('2026-01-01'), d('2026-01-05'))).toEqual(d('2026-01-12'));
    expect(addMonths(d('2026-01-31'), 1)).toEqual(d('2026-02-28'));
  });

  it('oculta grupos pequenos e só calcula marcos já decorridos', () => {
    expect(suppress(0)).toBe(0);
    expect(suppress(4)).toBe('< 5');
    expect(suppress(5)).toBe(5);
    const members = Array.from({ length: 5 }, (_, i) => ({
      hireDate: d('2025-01-10'),
      exitDate: i === 0 ? d('2025-03-01') : null,
    }));
    expect(retentionCohorts(members, d('2026-02-01'))).toEqual([
      { cohort: '2025-T1', hired: 5, m6: 80, m12: 80, m24: null },
    ]);
  });

  it('converte o resultado de um módulo em KPIs e tabelas exportáveis', () => {
    const body = toTabular({
      filters: {},
      totals: { events: 2 },
      byDepartment: [{ departmentId: 1, department: { name: 'RH' }, count: 3 }],
    });
    expect(body.summary).toEqual([{ label: 'Eventos', value: 2 }]);
    expect(body.sections[0].rows).toEqual([{ department: 'RH', count: 3 }]);
    const flat = toRows({ title: 't', generatedAt: new Date(), ...body });
    expect(flat.headers).toEqual(['Secção', 'Indicador', 'Valor', 'Departamento', 'Quantidade']);
    expect(flat.rows).toHaveLength(2);
  });
});
