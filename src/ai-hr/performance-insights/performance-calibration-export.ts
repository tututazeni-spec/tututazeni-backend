// src/ai-hr/performance-insights/performance-calibration-export.ts
// 16.4 — relatório de calibração exportável (XLSX e PDF) para a reunião de calibração. Só sai do
// que já foi gerado pela análise (agregado por avaliador); inclui o aviso de que são sinais para
// rever o contexto, nunca um juízo sobre o avaliador. Acesso restrito a RH/Admin/Auditoria.
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { applyExportLogo } from '../../common/helpers/export-branding';
import { neutralizeFormula } from '../../common/utils/csv-safe.util';
import { PERFORMANCE_DISCLAIMER } from './performance-insights.constants';
import type { BiasPayload } from './performance-insights.service';

export interface CalibrationExportMeta {
  organization: string;
  scopeLabel: string;
  cycleName: string;
  generatedAt: Date;
  exportedBy: string;
}

export const CALIBRATION_NOTE =
  'Sinais para preparar a calibração: verifique sempre o contexto (equipa, função, período) antes de agir. Não são um juízo sobre o avaliador.';

const HEADERS = [
  'Avaliador',
  'Avaliações',
  'Média',
  'Variação',
  'Desvio à organização',
  'Alteração média na calibração',
  'Sinais',
] as const;

const fmtDate = (d: Date): string => d.toISOString().slice(0, 16).replace('T', ' ');
const sign = (n: number): string => (n > 0 ? `+${n}` : String(n));

/** Linhas de texto (já seguras para folhas de cálculo) de cada avaliador. */
export function calibrationRows(bias: BiasPayload): string[][] {
  return bias.findings.map(f => [
    neutralizeFormula(f.reviewerName),
    String(f.reviews),
    String(f.mean),
    String(f.sd),
    sign(f.deviation),
    f.calibrationShift === null ? '—' : sign(f.calibrationShift),
    f.signals.length ? f.signals.map(s => neutralizeFormula(s.label)).join('; ') : 'Sem sinais',
  ]);
}

export async function buildCalibrationXlsx(
  bias: BiasPayload,
  meta: CalibrationExportMeta,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const info = wb.addWorksheet('Resumo');
  info.columns = [
    { header: 'Campo', key: 'k', width: 34 },
    { header: 'Valor', key: 'v', width: 70 },
  ];
  info.getRow(1).font = { bold: true };
  [
    ['Organização', meta.organization],
    ['Âmbito', meta.scopeLabel],
    ['Ciclo', meta.cycleName],
    ['Análise gerada em', fmtDate(meta.generatedAt)],
    ['Exportado por', meta.exportedBy],
    ['Média da organização (0-100)', String(bias.orgMean)],
    ['Variação da organização', String(bias.orgSd)],
    ['Avaliadores analisados', String(bias.analysedReviewers)],
    ['Avaliadores com poucas avaliações (ocultos)', String(bias.suppressedReviewers)],
    ['Avaliadores com sinais', String(bias.flagged)],
    ['Nota', CALIBRATION_NOTE],
    ['Aviso', PERFORMANCE_DISCLAIMER],
  ].forEach(([k, v]) => info.addRow({ k, v: neutralizeFormula(v) }));
  info.getColumn('v').alignment = { wrapText: true, vertical: 'top' };

  const sheet = wb.addWorksheet('Avaliadores');
  sheet.columns = HEADERS.map((h, i) => ({ header: h, key: String(i), width: i === 6 ? 70 : 22 }));
  sheet.getRow(1).font = { bold: true };
  calibrationRows(bias).forEach(r => sheet.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function buildCalibrationPdf(
  bias: BiasPayload,
  meta: CalibrationExportMeta,
  logo: Buffer | null,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
    applyExportLogo(doc, logo);
    const chunks: Buffer[] = [];
    doc.on('data', (d: Buffer) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const weights = [2.2, 1, 1, 1, 1.4, 1.6, 4];
    const total = weights.reduce((a, b) => a + b, 0);
    const colW = weights.map(w => (w / total) * width);

    doc.fontSize(16).font('Helvetica-Bold').text('Relatório de calibração dos avaliadores');
    doc
      .fontSize(8)
      .font('Helvetica')
      .fillColor('#666')
      .text(
        `${meta.organization} · ${meta.scopeLabel} · ${meta.cycleName} · análise de ${fmtDate(meta.generatedAt)} · exportado por ${meta.exportedBy}`,
      )
      .fillColor('#000');
    doc.moveDown(0.5);
    doc
      .fontSize(9)
      .text(
        `Média da organização ${bias.orgMean} (variação ${bias.orgSd}) · ${bias.analysedReviewers} avaliador(es) analisados · ${bias.suppressedReviewers} ocultos por terem poucas avaliações · ${bias.flagged} com sinais.`,
      );
    doc.moveDown(0.3);
    doc.fontSize(8).fillColor('#8a4b00').text(CALIBRATION_NOTE).fillColor('#000');
    doc.moveDown(0.6);

    const drawRow = (values: string[], bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
      const h = Math.max(
        ...values.map((v, i) => doc.heightOfString(v, { width: colW[i] - 4 })),
        10,
      );
      if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
      const top = doc.y;
      let x = left;
      values.forEach((v, i) => {
        doc.text(v, x, top, { width: colW[i] - 4 });
        x += colW[i];
      });
      doc.y = top + h + 3;
    };
    drawRow([...HEADERS], true);
    calibrationRows(bias).forEach(r => drawRow(r, false));
    if (bias.note) {
      doc.moveDown(0.5).font('Helvetica-Oblique').fontSize(8).text(bias.note, left);
    }
    doc
      .moveDown(0.8)
      .font('Helvetica')
      .fontSize(7)
      .fillColor('#666')
      .text(PERFORMANCE_DISCLAIMER, left);
    doc.end();
  });
}
