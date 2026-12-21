// src/workforce-planning/reports/wfp-report.types.ts
export interface ReportTable {
  title: string;
  headers: string[];
  rows: string[][];
}

/** Conteúdo neutro de um relatório: serve PDF, Excel e o resumo com IA (só agregados). */
export interface ReportData {
  title: string;
  subtitle: string;
  filename: string;
  kpis: { label: string; value: string }[];
  tables: ReportTable[];
}

export interface AiSummary {
  available: boolean;
  message?: string;
  summary?: string;
  highlights?: string[];
  risks?: string[];
  questions?: string[];
  source?: string;
}
