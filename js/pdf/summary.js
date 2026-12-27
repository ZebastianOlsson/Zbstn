// Sammanfattning.pdf i underlaget till redovisningskonsulten (summaryDocument i core/handover.js), med fakturans sidhuvud och typsnitt.
import { createLayout, BODY, BODY_LEADING, CONTENT_WIDTH, MARGIN, PAGE_WIDTH, drawFooter, drawHeaderFields } from './render.js';

const HEADING_LEADING = 22;
const ROW_LEADING = 17;

function heading(layout, text) {
  layout.space(16);
  layout.ensure(HEADING_LEADING + 2 * ROW_LEADING); // rubriken får inte stå ensam längst ned
  layout.text(text, MARGIN, layout.baseline(layout.font.semibold, 11, HEADING_LEADING), { font: layout.font.semibold, size: 11 });
  layout.space(HEADING_LEADING);
}

/** Etikett till vänster och belopp till höger. Sista raden är i halvfet när total är satt. */
function amounts(layout, { rows, total }) {
  rows.forEach(([label, value], index) => {
    const font = total && index === rows.length - 1 ? layout.font.semibold : layout.font.regular;
    const valueWidth = layout.width(value, font, BODY);
    const lines = layout.wrap(label, font, BODY, CONTENT_WIDTH - valueWidth - 14);
    layout.ensure(lines.length * BODY_LEADING + ROW_LEADING - BODY_LEADING);
    lines.forEach((line, i) => {
      const baseline = layout.baseline(font, BODY, ROW_LEADING);
      layout.text(line, MARGIN, baseline, { font });
      if (i === 0) layout.text(value, PAGE_WIDTH - MARGIN - valueWidth, baseline, { font });
      layout.space(i === lines.length - 1 ? ROW_LEADING : BODY_LEADING);
    });
    layout.rule(layout.y, 0.85);
  });
}

/** @returns {Promise<Uint8Array>} samma indata ger samma bytes */
export async function renderSummaryPdf(doc, deps) {
  const layout = await createLayout(doc, doc.date, deps);
  drawHeaderFields(layout, doc.header);
  for (const section of doc.sections) {
    heading(layout, section.heading);
    amounts(layout, section);
  }
  for (const [title, lines] of [['Att kontrollera', doc.checks], ['Filerna i mappen', doc.contents]]) {
    if (lines.length === 0) continue;
    heading(layout, title);
    for (const line of lines) {
      layout.paragraph(line);
      layout.space(3);
    }
  }
  drawFooter(layout, doc.footer);
  layout.drawPageNumbers();
  return layout.pdf.save();
}
