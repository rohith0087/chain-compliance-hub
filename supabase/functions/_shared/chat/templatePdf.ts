import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'npm:pdf-lib@1.17.1';
import type { TemplateDraft } from './agentPipelines.ts';

/* Renders a Compass-drafted template as a fillable PDF: one labelled form
   field per item, then an attestation with name, signature and date. */

const A4 = { w: 595.28, h: 841.89 };
const M = 48;
const INK = rgb(0.05, 0.12, 0.11);
const MUTED = rgb(0.42, 0.5, 0.47);
const LINE = rgb(0.86, 0.89, 0.87);
const GREEN = rgb(0.07, 0.63, 0.43);

/** pdf-lib's standard fonts are WinAnsi only: replace what they can't draw. */
const safe = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = safe(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export async function renderTemplatePdf(draft: TemplateDraft, opts: { buyerName: string }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(safe(draft.title));
  pdf.setCreator('TraceR2C Compliance Compass');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const form = pdf.getForm();
  const width = A4.w - M * 2;

  let page: PDFPage = pdf.addPage([A4.w, A4.h]);
  let y = A4.h - M;
  let n = 0;
  const ensure = (needed: number) => {
    if (y - needed < M + 20) {
      page = pdf.addPage([A4.w, A4.h]);
      y = A4.h - M;
    }
  };
  const text = (t: string, size: number, f: PDFFont, color = INK, gap = 4) => {
    for (const line of wrap(t, f, size, width)) {
      ensure(size + gap);
      page.drawText(line, { x: M, y: y - size, size, font: f, color });
      y -= size + gap;
    }
  };
  const field = (label: string, hint: string | undefined, kind: string) => {
    const h = kind === 'long' ? 54 : 22;
    ensure(14 + h + 14);
    page.drawText(safe(label), { x: M, y: y - 10, size: 9.5, font: bold, color: INK });
    y -= 15;
    const tf = form.createTextField(`f${++n}_${safe(label).replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40)}`);
    if (kind === 'long') tf.enableMultiline();
    tf.addToPage(page, { x: M, y: y - h, width, height: h, borderColor: LINE, borderWidth: 1, font });
    tf.setFontSize(10);
    y -= h + 4;
    if (hint) {
      page.drawText(safe(`e.g. ${hint}`).slice(0, 110), { x: M, y: y - 8, size: 7.5, font, color: MUTED });
      y -= 12;
    }
    y -= 6;
  };

  // Header
  page.drawRectangle({ x: 0, y: A4.h - 6, width: A4.w, height: 6, color: GREEN });
  text(opts.buyerName ? `${opts.buyerName} · supplier document` : 'Supplier document', 9, font, MUTED, 6);
  text(draft.title, 20, bold, INK, 8);
  if (draft.intro) text(draft.intro, 10, font, MUTED, 4);
  y -= 6;
  page.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 1, color: LINE });
  y -= 16;

  for (const [i, sec] of draft.sections.entries()) {
    ensure(40);
    text(`${i + 1}. ${sec.heading}`, 12.5, bold, INK, 8);
    for (const f of sec.fields) {
      if (f.kind === 'yesno') {
        ensure(24);
        const cb = form.createCheckBox(`f${++n}_yes`);
        cb.addToPage(page, { x: M, y: y - 13, width: 11, height: 11, borderColor: MUTED, borderWidth: 1 });
        page.drawText(safe(f.label), { x: M + 18, y: y - 11, size: 9.5, font: bold, color: INK });
        y -= 20;
        if (f.hint) {
          page.drawText(safe(f.hint).slice(0, 110), { x: M + 18, y: y - 6, size: 7.5, font, color: MUTED });
          y -= 12;
        }
        y -= 4;
      } else field(f.label, f.hint, f.kind);
    }
    y -= 6;
  }

  // Attestation and signature
  ensure(150);
  page.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 1, color: LINE });
  y -= 18;
  text('Declaration', 12.5, bold, INK, 8);
  text(draft.attestation, 10, font, INK, 4);
  y -= 6;
  const half = (width - 16) / 2;
  for (const row of [['Name', 'Title / role'], ['Signature', 'Date']]) {
    ensure(46);
    row.forEach((label, i) => {
      const x = M + i * (half + 16);
      page.drawText(label, { x, y: y - 10, size: 9.5, font: bold, color: INK });
      const tf = form.createTextField(`sign_${label.replace(/\W+/g, '_').toLowerCase()}`);
      tf.addToPage(page, { x, y: y - 40, width: half, height: 22, borderColor: LINE, borderWidth: 1, font });
      tf.setFontSize(10);
    });
    y -= 50;
  }

  // Footer on every page
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    p.drawText(safe(`${draft.title} · page ${i + 1} of ${pages.length}`), { x: M, y: 24, size: 7.5, font, color: MUTED });
    p.drawText('Drafted with TraceR2C Compliance Compass', { x: A4.w - M - font.widthOfTextAtSize('Drafted with TraceR2C Compliance Compass', 7.5), y: 24, size: 7.5, font, color: MUTED });
  });

  form.updateFieldAppearances(font);
  return await pdf.save();
}
