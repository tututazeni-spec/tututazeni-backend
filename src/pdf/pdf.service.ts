// src/pdf/pdf.service.ts
import { formatAmount, platformCurrency } from '../common/utils/money-format.util';
import { Injectable, Optional } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../prisma/prisma.service';
import { type ExportBranding, resolveExportBranding } from '../common/helpers/export-branding';

@Injectable()
export class PdfService {
  // ─── UTILITÁRIOS INTERNOS ────────────────────────────────────

  private createDoc(_title: string): PDFKit.PDFDocument {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    return doc;
  }

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  /** Nome + logo do tenant (Definições › Visão geral › Identidade). `companyName` explícito tem prioridade. */
  private async branding(companyName?: string): Promise<ExportBranding> {
    const b = await resolveExportBranding(this.prisma);
    return companyName?.trim() ? { ...b, name: companyName.trim() } : b;
  }

  private addHeader(doc: PDFKit.PDFDocument, branding: ExportBranding) {
    let textX = 50;
    if (branding.logo) {
      try {
        doc.image(branding.logo, 50, 38, { fit: [90, 44] });
        textX = 150;
      } catch {
        // logo corrompido: o cabeçalho sai só com o nome
      }
    }
    doc
      .fontSize(20)
      .font('Helvetica-Bold')
      .text(branding.name, textX, 45, { lineBreak: false })
      .moveTo(50, 90)
      .lineTo(545, 90)
      .stroke();
    // Repõe o cursor onde o cabeçalho original o deixava (x=50, após a linha de
    // subtítulo a 10pt em y=70), para o corpo do documento ficar na mesma posição.
    doc.fontSize(10).font('Helvetica');
    doc.x = 50;
    doc.y = 70 + doc.currentLineHeight();
    doc.moveDown();
  }

  private addFooter(doc: PDFKit.PDFDocument, pageNum: number) {
    doc
      .fontSize(8)
      .font('Helvetica')
      .text(`Gerado em ${new Date().toLocaleDateString('pt-PT')} — Página ${pageNum}`, 50, 780, {
        align: 'center',
      });
  }

  async generateDeclarationPdf(data: {
    content: string;
    // Só `config.companyName` é lido abaixo — tipado estruturalmente em vez
    // de importar o tipo real do módulo work-declaration (único chamador),
    // para não criar uma dependência inversa de um serviço PDF genérico
    // para um módulo de domínio específico.
    config: { companyName?: string } | null;
    // Não usado dentro deste método — mantido na assinatura porque o
    // chamador (work-declaration.service.ts) já o passa, mas nada aqui lê
    // o seu conteúdo.
    declaration: unknown;
    withWatermark?: boolean;
  }): Promise<Buffer> {
    const doc = this.createDoc('Declaração');
    this.addHeader(doc, await this.branding(data.config?.companyName));

    doc
      .moveDown()
      .fontSize(11)
      .font('Helvetica')
      .text(data.content || 'Conteúdo da declaração.', { align: 'justify', lineGap: 6 });

    if (data.withWatermark) {
      doc
        .save()
        .rotate(45, { origin: [300, 400] })
        .fontSize(60)
        .fillOpacity(0.1)
        .fillColor('red')
        .text('CÓPIA', 150, 350)
        .restore();
    }

    this.addFooter(doc, 1);
    return this.bufferFromDoc(doc);
  }

  private bufferFromDoc(doc: PDFKit.PDFDocument): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      doc.on('data', chunk => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.end();
    });
  }

  // ─── DECLARAÇÃO DE TRABALHO ──────────────────────────────────

  async generateDeclaration(data: {
    employeeName: string;
    employeeId: string;
    position: string;
    department: string;
    startDate: string;
    purpose: string;
    companyName?: string;
    signerName?: string;
    signerPosition?: string;
  }): Promise<Buffer> {
    const doc = this.createDoc('Declaração de Trabalho');
    this.addHeader(doc, await this.branding(data.companyName));

    doc
      .moveDown(2)
      .fontSize(16)
      .font('Helvetica-Bold')
      .text('DECLARAÇÃO', { align: 'center' })
      .moveDown(2)
      .fontSize(11)
      .font('Helvetica')
      .text(
        `Declaramos para os devidos fins que ${data.employeeName}, ` +
          `titular do número de colaborador ${data.employeeId}, ` +
          `exerce funções de ${data.position} no departamento de ${data.department}, ` +
          `desde ${data.startDate}.`,
        { align: 'justify', lineGap: 6 },
      )
      .moveDown()
      .text(`A presente declaração é emitida a pedido do interessado para ${data.purpose}.`, {
        align: 'justify',
        lineGap: 6,
      })
      .moveDown(3)
      .text(`Data: ${new Date().toLocaleDateString('pt-PT')}`, { align: 'right' })
      .moveDown(4)
      .text('_______________________________', { align: 'center' })
      .text(data.signerName ?? 'Recursos Humanos', { align: 'center' })
      .text(data.signerPosition ?? 'Diretor de RH', { align: 'center' });

    this.addFooter(doc, 1);
    return this.bufferFromDoc(doc);
  }

  // ─── CARTA DE PROPOSTA DE EMPREGO ────────────────────────────

  async generateOfferLetter(data: {
    candidateName: string;
    positionTitle: string;
    department?: string;
    salary: string;
    allowances: { name: string; amount: string }[];
    benefits: string[];
    contractType?: string;
    startDate?: string;
    validUntil?: string;
    specialConditions?: string;
    companyName?: string;
    signerName?: string;
    signerPosition?: string;
  }): Promise<Buffer> {
    const doc = this.createDoc('Proposta de Emprego');
    this.addHeader(doc, await this.branding(data.companyName));

    doc
      .moveDown(2)
      .fontSize(16)
      .font('Helvetica-Bold')
      .text('PROPOSTA DE EMPREGO', { align: 'center' })
      .moveDown(2)
      .fontSize(11)
      .font('Helvetica')
      .text(`Exmo.(a) Sr.(a) ${data.candidateName},`, { lineGap: 6 })
      .moveDown()
      .text(
        `Temos o prazer de lhe propor a função de ${data.positionTitle}` +
          `${data.department ? ` no departamento de ${data.department}` : ''}` +
          `${data.contractType ? `, com ${data.contractType}` : ''}` +
          `${data.startDate ? `, com início previsto em ${data.startDate}` : ''}.`,
        { align: 'justify', lineGap: 6 },
      )
      .moveDown()
      .font('Helvetica-Bold')
      .text(`Remuneração base: ${data.salary}`);
    if (data.allowances.length > 0) {
      doc.moveDown(0.5).font('Helvetica-Bold').text('Subsídios:').font('Helvetica');
      for (const a of data.allowances) doc.text(`• ${a.name}: ${a.amount}`);
    }
    if (data.benefits.length > 0) {
      doc.moveDown(0.5).font('Helvetica-Bold').text('Benefícios:').font('Helvetica');
      for (const b of data.benefits) doc.text(`• ${b}`);
    }
    if (data.specialConditions) {
      doc
        .moveDown()
        .font('Helvetica-Bold')
        .text('Condições especiais:')
        .font('Helvetica')
        .text(data.specialConditions, { align: 'justify', lineGap: 4 });
    }
    doc
      .moveDown()
      .font('Helvetica')
      .text(
        data.validUntil
          ? `Esta proposta é válida até ${data.validUntil}. A aceitação é feita através do link pessoal enviado por e-mail.`
          : 'A aceitação é feita através do link pessoal enviado por e-mail.',
        { align: 'justify', lineGap: 6 },
      )
      .moveDown(3)
      .text(`Data: ${new Date().toLocaleDateString('pt-PT')}`, { align: 'right' })
      .moveDown(4)
      .text('_______________________________', { align: 'center' })
      .text(data.signerName ?? 'Recursos Humanos', { align: 'center' })
      .text(data.signerPosition ?? 'Direção de Recursos Humanos', { align: 'center' });

    this.addFooter(doc, 1);
    return this.bufferFromDoc(doc);
  }

  // ─── CERTIFICADO DE FORMAÇÃO ─────────────────────────────────

  async generateCertificate(data: {
    employeeName: string;
    courseName: string;
    completedAt: string;
    durationHours: number;
    instructorName?: string;
    companyName?: string;
  }): Promise<Buffer> {
    const doc = this.createDoc('Certificado');
    this.addHeader(doc, await this.branding(data.companyName));

    doc
      .moveDown(2)
      .fontSize(22)
      .font('Helvetica-Bold')
      .text('CERTIFICADO DE CONCLUSÃO', { align: 'center' })
      .moveDown()
      .fontSize(12)
      .font('Helvetica')
      .text('Certificamos que', { align: 'center' })
      .moveDown()
      .fontSize(18)
      .font('Helvetica-Bold')
      .text(data.employeeName, { align: 'center' })
      .moveDown()
      .fontSize(12)
      .font('Helvetica')
      .text(`concluiu com sucesso a formação`, { align: 'center' })
      .moveDown()
      .fontSize(14)
      .font('Helvetica-Bold')
      .text(`"${data.courseName}"`, { align: 'center' })
      .moveDown()
      .fontSize(11)
      .font('Helvetica')
      .text(`Duração: ${data.durationHours} horas`, { align: 'center' })
      .text(`Data de conclusão: ${data.completedAt}`, { align: 'center' })
      .moveDown(3);

    if (data.instructorName) {
      doc
        .text('_______________________________', { align: 'center' })
        .text(data.instructorName, { align: 'center' })
        .text('Formador', { align: 'center' });
    }

    this.addFooter(doc, 1);
    return this.bufferFromDoc(doc);
  }

  // ─── PAYSLIP ─────────────────────────────────────────────────

  async generatePayslip(data: {
    employeeName: string;
    employeeId: string;
    period: string;
    baseSalary: number;
    allowances: { label: string; amount: number }[];
    deductions: { label: string; amount: number }[];
    netSalary: number;
    companyName?: string;
    /** Símbolo de moeda no corpo do recibo. Omisso: '€' (compat. com chamadas antigas). */
    currencySymbol?: string;
    /** Selo digital opcional (recibos publicados). Chamadas antigas não passam nenhum destes. */
    receiptCode?: string;
    issuedAt?: string | Date;
    stampHash?: string;
  }): Promise<Buffer> {
    const doc = this.createDoc('Recibo de Vencimento');
    this.addHeader(doc, await this.branding(data.companyName));

    const cur = data.currencySymbol ?? platformCurrency();
    const totalAllowances = data.allowances.reduce((s, a) => s + a.amount, 0);
    const totalDeductions = data.deductions.reduce((s, d) => s + d.amount, 0);

    doc
      .moveDown()
      .fontSize(14)
      .font('Helvetica-Bold')
      .text('RECIBO DE VENCIMENTO', { align: 'center' })
      .moveDown()
      .fontSize(11)
      .font('Helvetica')
      .text(`Colaborador: ${data.employeeName}`)
      .text(`Nº Colaborador: ${data.employeeId}`)
      .text(`Período: ${data.period}`)
      .moveDown()
      .font('Helvetica-Bold')
      .text('VENCIMENTOS')
      .font('Helvetica')
      .text(`Salário Base: ${formatAmount(data.baseSalary)} ${cur}`);

    data.allowances.forEach(a => {
      doc.text(`${a.label}: ${formatAmount(a.amount)} ${cur}`);
    });
    if (data.allowances.length > 0) {
      doc
        .font('Helvetica-Oblique')
        .text(`Total Subsídios: ${formatAmount(totalAllowances)} ${cur}`);
    }

    doc.moveDown().font('Helvetica-Bold').text('DESCONTOS').font('Helvetica');

    data.deductions.forEach(d => {
      doc.text(`${d.label}: ${formatAmount(d.amount)} ${cur}`);
    });
    if (data.deductions.length > 0) {
      doc
        .font('Helvetica-Oblique')
        .text(`Total Descontos: ${formatAmount(totalDeductions)} ${cur}`);
    }

    doc
      .moveDown()
      .moveTo(50, doc.y)
      .lineTo(545, doc.y)
      .stroke()
      .moveDown()
      .font('Helvetica-Bold')
      .fontSize(13)
      .text(`LÍQUIDO A RECEBER: ${formatAmount(data.netSalary)} ${cur}`, { align: 'right' });

    if (data.receiptCode) {
      doc
        .moveDown(2)
        .fontSize(8)
        .font('Helvetica')
        .text(`Código do recibo: ${data.receiptCode}`, { align: 'left' })
        .text(
          `Emitido: ${data.issuedAt ? new Date(data.issuedAt).toLocaleDateString('pt-AO') : '—'}` +
            (data.stampHash ? `   •   Ref.: ${data.stampHash}` : ''),
          { align: 'left' },
        )
        .text('Documento processado por computador.', { align: 'left' });
    }

    this.addFooter(doc, 1);
    return this.bufferFromDoc(doc);
  }

  // ─── RELATÓRIO EXECUTIVO ─────────────────────────────────────

  async generateExecutiveReport(data: {
    title: string;
    period: string;
    metrics: { label: string; value: string | number }[];
    sections: { title: string; content: string }[];
    companyName?: string;
  }): Promise<Buffer> {
    const doc = this.createDoc(data.title);
    this.addHeader(doc, await this.branding(data.companyName));

    doc
      .moveDown()
      .fontSize(16)
      .font('Helvetica-Bold')
      .text(data.title, { align: 'center' })
      .fontSize(11)
      .font('Helvetica')
      .text(`Período: ${data.period}`, { align: 'center' })
      .moveDown(2);

    // Métricas resumo
    doc.font('Helvetica-Bold').text('RESUMO EXECUTIVO').moveDown(0.5);
    data.metrics.forEach(m => {
      doc.font('Helvetica').text(`${m.label}: ${m.value}`);
    });

    // Secções
    data.sections.forEach(section => {
      doc
        .moveDown()
        .font('Helvetica-Bold')
        .text(section.title)
        .moveDown(0.5)
        .font('Helvetica')
        .text(section.content, { align: 'justify', lineGap: 4 });
    });

    this.addFooter(doc, 1);
    return this.bufferFromDoc(doc);
  }

  // ─── RELATÓRIO TABULAR GENÉRICO (módulo 12 e outros) ─────────────────────

  /**
   * Relatório com KPIs, texto livre (ex.: resumo) e tabelas. Tudo é desenhado como texto simples;
   * as tabelas quebram de página e repetem o cabeçalho.
   */
  async generateTabularReport(data: {
    title: string;
    subtitle?: string;
    kpis?: { label: string; value: string }[];
    notes?: { title: string; text: string }[];
    tables: { title: string; headers: string[]; rows: string[][] }[];
  }): Promise<Buffer> {
    const doc = this.createDoc(data.title);
    this.addHeader(doc, await this.branding());
    doc.moveDown().fontSize(16).font('Helvetica-Bold').text(data.title, { align: 'center' });
    if (data.subtitle) doc.fontSize(10).font('Helvetica').text(data.subtitle, { align: 'center' });
    doc.moveDown();

    if (data.kpis?.length) {
      doc.fontSize(11).font('Helvetica-Bold').text('INDICADORES').moveDown(0.3);
      data.kpis.forEach(k => doc.font('Helvetica').fontSize(10).text(`${k.label}: ${k.value}`));
      doc.moveDown();
    }
    for (const n of data.notes ?? []) {
      doc.font('Helvetica-Bold').fontSize(11).text(n.title).moveDown(0.3);
      doc.font('Helvetica').fontSize(10).text(n.text, { align: 'justify', lineGap: 3 }).moveDown();
    }

    const left = 50;
    const width = 495;
    const bottom = 760;
    for (const t of data.tables) {
      if (!t.headers.length) continue;
      const colW = width / t.headers.length;
      const drawRow = (cells: string[], bold: boolean) => {
        const h = Math.max(
          14,
          ...cells.map(c =>
            doc
              .font(bold ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(8)
              .heightOfString(c, { width: colW - 6 }),
          ),
        );
        if (doc.y + h > bottom) {
          doc.addPage();
          doc.y = 50;
        }
        const y = doc.y;
        if (bold)
          doc
            .rect(left, y - 2, width, h + 4)
            .fill('#0F1F3D')
            .fillColor('white');
        else doc.fillColor('black');
        cells.forEach((c, i) =>
          doc
            .font(bold ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(8)
            .text(c, left + i * colW + 3, y, { width: colW - 6, lineBreak: true }),
        );
        doc.fillColor('black');
        doc.y = y + h + 4;
        doc.x = left;
      };
      if (doc.y + 60 > bottom) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).text(t.title, left).moveDown(0.4);
      drawRow(t.headers, true);
      t.rows.slice(0, 1500).forEach(r => drawRow(r, false));
      doc.moveDown();
    }
    this.addFooter(doc, 1);
    return this.bufferFromDoc(doc);
  }

  // ─── DOCUMENTOS DE RELAÇÕES LABORAIS (nota de culpa, ata, decisão) ──────────

  /**
   * PDF de texto corrido a partir de um modelo já preenchido. Linhas que começam por «## » são
   * títulos de secção; linhas em branco separam parágrafos. O texto é desenhado como texto simples
   * (nunca interpretado), por isso os valores das variáveis não podem injetar nada no documento.
   */
  async generateLabourDocumentPdf(data: {
    title: string;
    reference: string;
    body: string;
    signatureLines?: string[];
    companyName?: string;
  }): Promise<Buffer> {
    const doc = new PDFDocument({ margin: 50, size: 'A4', bufferPages: true });
    this.addHeader(doc, await this.branding(data.companyName));

    doc
      .moveDown(1.5)
      .fontSize(15)
      .font('Helvetica-Bold')
      .text(data.title.toUpperCase(), { align: 'center' })
      .moveDown(0.3)
      .fontSize(9)
      .font('Helvetica')
      .text(`Ref. ${data.reference}`, { align: 'center' })
      .moveDown(1.5);

    for (const block of data.body.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
      const text = block.trim();
      if (!text) continue;
      if (text.startsWith('## ')) {
        doc.moveDown(0.5).fontSize(11).font('Helvetica-Bold').text(text.slice(3), { lineGap: 4 });
        doc.font('Helvetica').moveDown(0.3);
      } else {
        doc
          .fontSize(10.5)
          .font('Helvetica')
          .text(text, { align: 'justify', lineGap: 4 })
          .moveDown(0.8);
      }
    }

    if (data.signatureLines?.length) {
      doc.moveDown(3).fontSize(10);
      for (const line of data.signatureLines) {
        doc
          .text('_______________________________', { align: 'center' })
          .text(line, { align: 'center' })
          .moveDown(1.5);
      }
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      this.addFooter(doc, i + 1);
    }
    return this.bufferFromDoc(doc);
  }
}
