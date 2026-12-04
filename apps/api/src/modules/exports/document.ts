import PDFDocument from 'pdfkit';
import { env } from '../../config/env';

/**
 * Minimal document builder for the M8 exports: A4 PDF (pdfkit, standard Helvetica — WinAnsi
 * encoding, French accents supported) and CSV (UTF-8 with BOM, `;` separator for French
 * spreadsheet software).
 */
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const REPLACEMENTS: Record<string, string> = {
  '\u2192': '->',
  '\u2190': '<-',
  '\u2265': '>=',
  '\u2264': '<=',
  '\u25ce': '(o)',
  '\u2713': 'oui',
  '\u2717': 'non',
  '\u202f': ' ',
  '\u2009': ' ',
};

/** Keeps the characters the standard PDF fonts can render. */
export function pdfText(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  let out = '';
  for (const ch of s) {
    if (REPLACEMENTS[ch] !== undefined) out += REPLACEMENTS[ch];
    else if (ch.charCodeAt(0) < 256 || WIN_ANSI_EXTRA.has(ch)) out += ch;
    else out += '?';
  }
  return out;
}

export interface TableColumn {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

export class PdfReport {
  readonly doc: PDFKit.PDFDocument;
  private readonly chunks: Buffer[] = [];
  private readonly done: Promise<Buffer>;

  constructor(title: string, subtitle?: string) {
    this.doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: pdfText(title), Author: 'R13 — Patrimoine et occupation des salles' } });
    this.done = new Promise((resolve, reject) => {
      this.doc.on('data', (c: Buffer) => this.chunks.push(c));
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      this.doc.on('error', reject);
    });
    this.doc.font('Helvetica-Bold').fontSize(16).fillColor('#0f172a').text(pdfText(title));
    if (subtitle) this.doc.font('Helvetica').fontSize(10).fillColor('#475569').text(pdfText(subtitle));
    const generated = new Intl.DateTimeFormat('fr-FR', { timeZone: env.APP_TIMEZONE, dateStyle: 'long', timeStyle: 'short' }).format(new Date());
    this.doc.fontSize(8).fillColor('#64748b').text(pdfText(`Édité le ${generated} — R13 Patrimoine et occupation des salles`));
    this.doc.moveDown(0.8).fillColor('#0f172a');
  }

  section(title: string): this {
    this.ensureSpace(40);
    this.doc.moveDown(0.5).font('Helvetica-Bold').fontSize(12).fillColor('#1e3a8a').text(pdfText(title));
    this.doc.moveDown(0.2).font('Helvetica').fontSize(9).fillColor('#0f172a');
    return this;
  }

  paragraph(text: string): this {
    this.doc.font('Helvetica').fontSize(9).fillColor('#0f172a').text(pdfText(text), { width: this.contentWidth() });
    return this;
  }

  keyValues(pairs: [string, unknown][]): this {
    const x = this.doc.page.margins.left;
    for (const [k, v] of pairs) {
      this.ensureSpace(14);
      const y = this.doc.y;
      this.doc.font('Helvetica-Bold').fontSize(9).text(pdfText(k), x, y, { width: 160 });
      this.doc.font('Helvetica').text(pdfText(v), x + 165, y, { width: this.contentWidth() - 165 });
      this.doc.x = x;
    }
    return this;
  }

  table(columns: TableColumn[], rows: unknown[][], emptyText = 'Aucune donnée'): this {
    const x0 = this.doc.page.margins.left;
    const total = columns.reduce((s, c) => s + c.width, 0);
    const scale = this.contentWidth() / total;
    const widths = columns.map((c) => c.width * scale);
    const drawRow = (cells: unknown[], bold: boolean, shade: boolean) => {
      this.doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      const heights = cells.map((c, i) => this.doc.heightOfString(pdfText(c), { width: widths[i] - 6 }));
      const h = Math.max(12, ...heights) + 4;
      this.ensureSpace(h, bold ? undefined : () => drawRow(columns.map((c) => c.header), true, true));
      const y = this.doc.y;
      if (shade) this.doc.rect(x0, y, this.contentWidth(), h).fill(bold ? '#e2e8f0' : '#f8fafc').fillColor('#0f172a');
      let x = x0;
      cells.forEach((c, i) => {
        this.doc.fillColor('#0f172a').text(pdfText(c), x + 3, y + 2, { width: widths[i] - 6, align: columns[i].align ?? 'left' });
        x += widths[i];
      });
      this.doc.x = x0;
      this.doc.y = y + h;
    };
    drawRow(columns.map((c) => c.header), true, true);
    if (!rows.length) {
      this.doc.font('Helvetica-Oblique').fontSize(8).text(pdfText(emptyText), x0 + 3);
      this.doc.moveDown(0.3);
    }
    rows.forEach((r, i) => drawRow(r, false, i % 2 === 1));
    this.doc.moveDown(0.4);
    return this;
  }

  async toBuffer(): Promise<Buffer> {
    this.doc.end();
    return this.done;
  }

  private contentWidth(): number {
    return this.doc.page.width - this.doc.page.margins.left - this.doc.page.margins.right;
  }

  private ensureSpace(h: number, onNewPage?: () => void) {
    if (this.doc.y + h > this.doc.page.height - this.doc.page.margins.bottom) {
      this.doc.addPage();
      onNewPage?.();
    }
  }
}

/** CSV with BOM and `;` separator; numbers use a decimal comma. */
export function toCsv(header: string[], rows: unknown[][]): Buffer {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v);
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [header, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
  return Buffer.concat([Buffer.from('﻿', 'utf8'), Buffer.from(csv, 'utf8')]);
}

export const pct = (n: number) => `${(n * 100).toFixed(1).replace('.', ',')} %`;
export const hours = (n: number) => `${n.toFixed(1).replace('.', ',')} h`;
export const money = (n: number | null | undefined) => (n === null || n === undefined ? '' : `${n.toFixed(2).replace('.', ',')} DA`);
export const fmtDateTime = (d: Date | string) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: env.APP_TIMEZONE, dateStyle: 'short', timeStyle: 'short' }).format(new Date(d));
export const fmtDate = (d: Date | string) => new Intl.DateTimeFormat('fr-FR', { timeZone: env.APP_TIMEZONE, dateStyle: 'short' }).format(new Date(d));
