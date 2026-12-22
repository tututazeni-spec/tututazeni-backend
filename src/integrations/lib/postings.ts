// src/integrations/lib/postings.ts
// Cálculo PURO dos lançamentos contabilísticos de uma folha (19.5). Tudo em cêntimos inteiros e
// equilibrado por construção: Débito = remunerações + INSS da entidade patronal; Crédito = líquido +
// IRT + INSS (colaborador + patronal) + outros descontos. Sem I/O → testável.
import { toCents } from './money';

export interface PostingPayslip {
  departmentId: number | null;
  totalEarnings: number;
  grossSalary: number;
  netSalary: number;
  incomeTax: number;
  socialSecurity: number;
  employerInss: number;
}

export const ACCOUNT_KEYS = [
  'SALARY_EXPENSE',
  'EMPLOYER_INSS_EXPENSE',
  'NET_PAYABLE',
  'IRT_PAYABLE',
  'INSS_PAYABLE',
  'OTHER_DEDUCTIONS',
] as const;
export type AccountKey = (typeof ACCOUNT_KEYS)[number];

export const ACCOUNT_LABELS: Record<AccountKey, string> = {
  SALARY_EXPENSE: 'Custos com remunerações (débito)',
  EMPLOYER_INSS_EXPENSE: 'Encargos sociais da entidade patronal (débito)',
  NET_PAYABLE: 'Remunerações a pagar — líquido (crédito)',
  IRT_PAYABLE: 'IRT a pagar (crédito)',
  INSS_PAYABLE: 'Segurança Social a pagar (crédito)',
  OTHER_DEDUCTIONS: 'Outros descontos a regularizar (crédito)',
};

const SIDE: Record<AccountKey, 'DEBIT' | 'CREDIT'> = {
  SALARY_EXPENSE: 'DEBIT',
  EMPLOYER_INSS_EXPENSE: 'DEBIT',
  NET_PAYABLE: 'CREDIT',
  IRT_PAYABLE: 'CREDIT',
  INSS_PAYABLE: 'CREDIT',
  OTHER_DEDUCTIONS: 'CREDIT',
};

export interface PostingTotals {
  /** departmentId (ou 0 = sem departamento) → chave de conta → cêntimos */
  byDepartment: Map<number, Record<AccountKey, number>>;
  debitCents: number;
  creditCents: number;
  issues: string[];
}

const zero = (): Record<AccountKey, number> => ({
  SALARY_EXPENSE: 0,
  EMPLOYER_INSS_EXPENSE: 0,
  NET_PAYABLE: 0,
  IRT_PAYABLE: 0,
  INSS_PAYABLE: 0,
  OTHER_DEDUCTIONS: 0,
});

export function computePostings(slips: readonly PostingPayslip[]): PostingTotals {
  const byDepartment = new Map<number, Record<AccountKey, number>>();
  const issues: string[] = [];
  let debit = 0;
  let credit = 0;
  for (const s of slips) {
    const earn = toCents(s.totalEarnings > 0 ? s.totalEarnings : s.grossSalary);
    const net = toCents(s.netSalary);
    const irt = toCents(s.incomeTax);
    const inss = toCents(s.socialSecurity);
    const emp = toCents(s.employerInss);
    const other = earn - net - irt - inss;
    if (other < 0)
      issues.push('Há recibos em que líquido + IRT + INSS excede o total de remunerações.');
    const acc = byDepartment.get(s.departmentId ?? 0) ?? zero();
    acc.SALARY_EXPENSE += earn;
    acc.EMPLOYER_INSS_EXPENSE += emp;
    acc.NET_PAYABLE += net;
    acc.IRT_PAYABLE += irt;
    acc.INSS_PAYABLE += inss + emp;
    // Um «outros» negativo desequilibraria o lançamento: vai a débito de remunerações para manter a partida dobrada.
    if (other >= 0) acc.OTHER_DEDUCTIONS += other;
    else acc.SALARY_EXPENSE += -other;
    byDepartment.set(s.departmentId ?? 0, acc);
    debit += earn + emp + (other < 0 ? -other : 0);
    credit += net + irt + inss + emp + (other >= 0 ? other : 0);
  }
  return {
    byDepartment,
    debitCents: debit,
    creditCents: credit,
    issues: [...new Set(issues)],
  };
}

export const sideOf = (key: AccountKey): 'DEBIT' | 'CREDIT' => SIDE[key];
