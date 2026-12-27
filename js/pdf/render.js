// Fakturans PDF av ett InvoiceDocument (js/core/invoiceDocument.js). Samma indata ger samma bytes.
// Modulen hämtar ingenting själv: webbläsaren skickar in window.PDFLib och window.fontkit (vendor/)
// och typsnittens bytes, hämtade från FONT_FILES; testerna skickar in paketen från node_modules.

/** Typsnittsfilerna, relativt repots rot. Statiska instanser gjorda med tools/make-fonts.sh. */
export const FONT_FILES = {
  regular: 'fonts/WorkSans-Regular.ttf',
  semibold: 'fonts/WorkSans-SemiBold.ttf',
  heading: 'fonts/Fraunces-SemiBold.ttf',
};

// Profilens färger för ordbilden: --zb-green och --zb-yellow i css/tokens.css (BRAND.md, Färger).
const ZB_GREEN = '#2F5D4A';
const ZB_YELLOW = '#F2C14E';

// Allt annat är svart på vitt, med grått för etiketter, linjer och vattenstämpeln.
const INK = 0;
const LABEL_GREY = 0.35;
const RULE_GREY = 0.55;
const LIGHT_RULE_GREY = 0.85;
const WATERMARK_GREY = 0.9;

export const PAGE_WIDTH = 595.28; // A4 i punkter
const PAGE_HEIGHT = 841.89;
export const MARGIN = 40;
export const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const PAGE_NUMBER_BASELINE = MARGIN + 4;
const CONTENT_BOTTOM = MARGIN + 30;

export const BODY = 9.5;
export const BODY_LEADING = 14;
const SMALL = 8;
const SMALL_LEADING = 11.5;
const LABEL = 8;
const WORDMARK = 26;
const TITLE = 22;
const SECTION_TITLE = 16;
const TOTAL_EMPHASIS = 11;

const COLUMN_GAP = 14;
const MIN_NUMERIC_WIDTH = 60;
const CELL_PADDING = 4;
const BULLET_INDENT = 12;
const BULLET_TEXT_OFFSET = 9;
const BULLETS = ['•', '–', '–', '–'];

function hexColor(PDFLib, hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/**
 * Renderar fakturan som PDF.
 * @param {import('../core/invoiceDocument.js').InvoiceDocument} doc
 * @param {{ PDFLib: object, fontkit: object, fonts: { regular: Uint8Array|ArrayBuffer,
 *   semibold: Uint8Array|ArrayBuffer, heading: Uint8Array|ArrayBuffer } }} deps
 * @returns {Promise<Uint8Array>}
 */
export async function renderInvoicePdf(doc, deps) {
  const layout = await createLayout(doc, doc.invoiceDate, deps);
  drawFirstPage(layout, doc);
  if (doc.specification && doc.specification.length > 0) drawSpecification(layout, doc.specification);
  layout.drawPageNumbers();

  return layout.pdf.save();
}

/** Ett nytt dokument med typsnitt, metadata och första sidan. isoDate (ÅÅÅÅ-MM-DD) blir dokumentets datum, så att samma indata ger samma bytes. */
export async function createLayout(doc, isoDate, { PDFLib, fontkit, fonts }) {
  const pdf = await PDFLib.PDFDocument.create({ updateMetadata: false });
  pdf.registerFontkit(fontkit);
  const font = {};
  const metrics = new Map(); // över- och underhäng i em per inbäddat typsnitt
  for (const key of ['regular', 'semibold', 'heading']) {
    const bytes = fonts[key] instanceof Uint8Array ? fonts[key] : new Uint8Array(fonts[key]);
    font[key] = await pdf.embedFont(bytes, { subset: true });
    // pdf-lib 1.17.1 räknar fel höjd ovanför baslinjen (heightAtSize utan underhäng) för typsnitt
    // som inte har 1000 enheter per em, till exempel Fraunces, så måtten läses direkt ur typsnittet.
    const face = fontkit.create(bytes);
    metrics.set(font[key], { ascent: face.ascent / face.unitsPerEm, descent: -face.descent / face.unitsPerEm });
  }

  const date = new Date(`${isoDate}T00:00:00Z`);
  pdf.setTitle(doc.pdfTitle);
  pdf.setProducer('Zbstn');
  pdf.setCreator('Zbstn');
  pdf.setCreationDate(date);
  pdf.setModificationDate(date);
  pdf.setLanguage('sv-SE');

  const layout = new Layout(PDFLib, pdf, font, metrics, doc);
  layout.newPage();
  return layout;
}

// ---------------------------------------------------------------------------
// Sidor och flöde
// ---------------------------------------------------------------------------

class Layout {
  constructor(PDFLib, pdf, font, metrics, doc) {
    this.PDFLib = PDFLib;
    this.pdf = pdf;
    this.font = font;
    this.metrics = metrics;
    this.doc = doc;
    this.pages = [];
    this.page = null;
    this.contentTop = 0; // innehållets överkant under sidhuvudet
    this.y = 0; // överkanten för nästa innehåll
    this.tableHeader = null; // ritas överst på nästa sida när en tabell bryts
  }

  gray(level) {
    return this.PDFLib.grayscale(level);
  }

  width(text, font, size) {
    return font.widthOfTextAtSize(text, size);
  }

  ascent(font, size) {
    return this.metrics.get(font).ascent * size;
  }

  descent(font, size) {
    return this.metrics.get(font).descent * size;
  }

  newPage() {
    this.page = this.pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.pages.push(this.page);
    if (this.doc.isDraft) this.drawWatermark();
    this.drawPageHeader();
    if (this.tableHeader) this.tableHeader();
  }

  // Ny sida om höjden inte ryms. Står vi redan överst hjälper ingen ny sida.
  ensure(height) {
    if (this.y - height < CONTENT_BOTTOM && !this.atTop) this.newPage();
  }

  get atTop() {
    return this.y === this.contentTop;
  }

  space(height) {
    this.y -= height;
  }

  // Baslinjen för en textrad med given storlek, centrerad i radhöjden från this.y.
  baseline(font, size, leading) {
    const ascent = this.ascent(font, size);
    return this.y - (leading - ascent - this.descent(font, size)) / 2 - ascent;
  }

  text(text, x, baseline, { font = this.font.regular, size = BODY, color = this.gray(INK) } = {}) {
    if (text !== '') this.page.drawText(text, { x, y: baseline, size, font, color });
  }

  rule(y, grey = RULE_GREY, thickness = 0.5, x0 = MARGIN, x1 = PAGE_WIDTH - MARGIN) {
    this.page.drawLine({ start: { x: x0, y }, end: { x: x1, y }, thickness, color: this.gray(grey) });
  }

  // Bryter texten efter uppmätt bredd. Radbrytningar i texten behålls; ord som är längre än
  // bredden delas mellan tecken. Hårda blanksteg (i belopp) bryts aldrig.
  wrap(text, font, size, width) {
    const lines = [];
    for (const paragraph of String(text).replace(/\t/g, ' ').split(/\r?\n/)) {
      let line = '';
      for (const word of paragraph.split(' ').filter((w) => w !== '')) {
        const candidate = line === '' ? word : `${line} ${word}`;
        if (this.width(candidate, font, size) <= width) {
          line = candidate;
          continue;
        }
        if (line !== '') lines.push(line);
        line = '';
        for (const part of this.splitWord(word, font, size, width)) {
          if (line !== '') lines.push(line);
          line = part;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  splitWord(word, font, size, width) {
    const parts = [];
    let part = '';
    for (const char of word) {
      if (part !== '' && this.width(part + char, font, size) > width) {
        parts.push(part);
        part = '';
      }
      part += char;
    }
    parts.push(part);
    return parts;
  }

  // Ett stycke som flödar rad för rad och bryts över sidor.
  paragraph(text, { font = this.font.regular, size = BODY, leading = BODY_LEADING, color, width = CONTENT_WIDTH, x = MARGIN } = {}) {
    for (const line of this.wrap(text, font, size, width)) {
      this.ensure(leading);
      this.text(line, x, this.baseline(font, size, leading), { font, size, color });
      this.space(leading);
    }
  }

  drawWatermark() {
    const word = 'UTKAST';
    const font = this.font.semibold;
    const size = 120;
    const angle = Math.atan2(PAGE_HEIGHT, PAGE_WIDTH);
    const w = this.width(word, font, size);
    const h = this.ascent(font, size);
    // Textens mittpunkt hamnar i sidans mitt.
    const x = PAGE_WIDTH / 2 - (w / 2) * Math.cos(angle) + (h / 2) * Math.sin(angle);
    const y = PAGE_HEIGHT / 2 - (w / 2) * Math.sin(angle) - (h / 2) * Math.cos(angle);
    this.page.drawText(word, {
      x, y, size, font, color: this.gray(WATERMARK_GREY), rotate: this.PDFLib.degrees((angle * 180) / Math.PI),
    });
  }

  // Ordbilden till vänster och dokumentets titel till höger, på samma baslinje.
  drawPageHeader() {
    const heading = this.font.heading;
    const baseline = PAGE_HEIGHT - MARGIN - this.ascent(heading, WORDMARK);
    // Ordbilden: gemener, spärrning -0.02em och en gul punkt (diameter 0.17em, 0.03em efter n) på baslinjen.
    let x = MARGIN;
    for (const char of 'zbstn') {
      this.page.drawText(char, { x, y: baseline, size: WORDMARK, font: heading, color: hexColor(this.PDFLib, ZB_GREEN) });
      x += this.width(char, heading, WORDMARK) - 0.02 * WORDMARK;
    }
    const radius = (0.17 * WORDMARK) / 2;
    this.page.drawCircle({ x: x + 0.03 * WORDMARK + radius, y: baseline + radius, size: radius, color: hexColor(this.PDFLib, ZB_YELLOW) });

    const title = this.doc.title;
    this.text(title, PAGE_WIDTH - MARGIN - this.width(title, heading, TITLE), baseline, { font: heading, size: TITLE });

    const ruleY = baseline - 14;
    this.rule(ruleY, LIGHT_RULE_GREY);
    this.contentTop = ruleY - 22;
    this.y = this.contentTop;
  }

  drawPageNumbers() {
    const total = this.pages.length;
    this.pages.forEach((page, index) => {
      this.page = page;
      const options = { size: SMALL, color: this.gray(LABEL_GREY) };
      // Utkastet märks även vågrätt, så att märkningen syns i utdrag och vid sökning i texten.
      const name = this.doc.isDraft ? `${this.doc.title} – UTKAST` : this.doc.pdfTitle;
      this.text(name, MARGIN, PAGE_NUMBER_BASELINE, options);
      const label = `Sida ${index + 1} av ${total}`;
      this.text(label, PAGE_WIDTH - MARGIN - this.width(label, this.font.regular, SMALL), PAGE_NUMBER_BASELINE, options);
    });
  }

  // -------------------------------------------------------------------------
  // Tabeller: celler är listor av rader, varje rad en lista av textbitar { text, dx, font, color }.
  // Rubrikraden upprepas när tabellen bryts och står aldrig ensam längst ned på en sida. En rad som
  // inte ryms flyttas till nästa sida, och en rad som är högre än en hel sida bryts mellan sina
  // textrader; ryms inte ens radens första textrad börjar den på nästa sida. Med
  // `continued(rowIndex)` visar första kolumnen den texten när raden fortsätter på en ny sida (till
  // exempel "2026-11-05 (forts.)"). `before = { height, draw }` ritas före rubrikraden (till exempel
  // en rubrik) och hålls ihop med rubrikraden och början av första raden.
  // -------------------------------------------------------------------------

  table(columns, rows, { size = BODY, leading = BODY_LEADING, continued = null, before = null } = {}) {
    const xs = [];
    let x = MARGIN;
    for (const column of columns) {
      xs.push(x);
      x += column.width + COLUMN_GAP;
    }
    const headerLeading = SMALL_LEADING + 2;
    const headerHeight = headerLeading + CELL_PADDING;
    const drawHeader = () => {
      columns.forEach((column, i) => {
        const font = this.font.semibold;
        const dx = column.align === 'right' ? column.width - this.width(column.title, font, LABEL) : 0;
        this.text(column.title, xs[i] + dx, this.baseline(font, LABEL, headerLeading), { font, size: LABEL });
      });
      this.space(headerHeight);
      this.rule(this.y + CELL_PADDING / 2, RULE_GREY);
    };
    const rowHeight = (cells) => Math.max(...cells.map((cell) => cell.length)) * leading + 2 * CELL_PADDING;
    // Höjden en rad kan få på en ny sida, under sidhuvudet och rubrikraden.
    const rowRoom = this.pageRoom() - headerHeight;

    // Det som står före, rubrikraden och första raden hålls ihop, högst en sida. En första rad som
    // inte ryms under dem bryts på samma sida i stället för att lämna dem ensamma.
    const beforeHeight = before ? before.height : 0;
    const firstRoom = rowRoom - beforeHeight;
    const first = rows.length > 0 ? rowHeight(rows[0]) : leading + 2 * CELL_PADDING;
    this.ensure(beforeHeight + headerHeight + Math.min(first, firstRoom));
    if (before) before.draw();
    drawHeader();
    this.tableHeader = drawHeader;

    rows.forEach((cells, rowIndex) => {
      const height = rowHeight(cells);
      const fits = this.y - height >= CONTENT_BOTTOM;
      const firstLineFits = this.y - CELL_PADDING - leading >= CONTENT_BOTTOM;
      // En rad som ryms på en ny sida flyttas dit hel; en högre rad börjar här om minst en textrad ryms.
      if (!fits && ((rowIndex > 0 && height <= rowRoom) || !firstLineFits)) this.newPage();
      this.space(CELL_PADDING);
      // Rader i första kolumnen; byts mot fortsättningstexten när raden bryts över en sida.
      let firstColumn = cells[0];
      let firstOffset = 0;
      let lineCount = Math.max(...cells.map((cell) => cell.length));
      for (let line = 0; line < lineCount; line++) {
        if (this.y - leading < CONTENT_BOTTOM) {
          this.newPage();
          this.space(CELL_PADDING);
          // Bara när minst en textrad av raden står på en tidigare sida.
          if (continued && line > 0) {
            firstColumn = this.textCell(continued(rowIndex), columns[0].width);
            firstOffset = line;
            lineCount = Math.max(lineCount, line + firstColumn.length);
          }
        }
        cells.forEach((cell, i) => {
          const pieces = i === 0 ? firstColumn[line - firstOffset] : cell[line];
          for (const piece of pieces ?? []) {
            const font = piece.font ?? this.font.regular;
            const dx = columns[i].align === 'right'
              ? columns[i].width - this.width(piece.text, font, size)
              : (piece.dx ?? 0);
            this.text(piece.text, xs[i] + dx, this.baseline(font, size, leading), { font, size, color: piece.color });
          }
        });
        this.space(leading);
      }
      this.space(CELL_PADDING);
      this.rule(this.y, LIGHT_RULE_GREY, 0.5, MARGIN, xs.at(-1) + columns.at(-1).width);
    });
    this.tableHeader = null;
  }

  // Innehållets höjd på en ny sida, under sidhuvudet.
  pageRoom() {
    return this.contentTop - CONTENT_BOTTOM;
  }

  textCell(text, width, font = this.font.regular, size = BODY) {
    return this.wrap(text, font, size, width).map((line) => [{ text: line, font }]);
  }
}

// ---------------------------------------------------------------------------
// Sida 1
// ---------------------------------------------------------------------------

function drawFirstPage(layout, doc) {
  drawParties(layout, doc);
  layout.space(18);
  drawHeaderFields(layout, doc.header);
  layout.space(14);
  layout.paragraph(doc.periodLine);
  layout.space(14);
  drawLines(layout, doc.lines);
  layout.space(10);
  drawTotals(layout, doc.totals);

  if (doc.paymentLines.length > 0) {
    layout.space(22);
    drawSection(layout, 'Betalning', doc.paymentLines);
  }
  if (doc.note) {
    layout.space(18);
    layout.paragraph(doc.note);
  }
  if (doc.footer) drawFooter(layout, doc.footer);
}

export function drawFooter(layout, text) {
  layout.space(22);
  layout.ensure(SMALL_LEADING + 8);
  layout.rule(layout.y, LIGHT_RULE_GREY);
  layout.space(6);
  layout.paragraph(text, { size: SMALL, leading: SMALL_LEADING, color: layout.gray(LABEL_GREY) });
}

// Säljare och köpare sida vid sida. Varje kolumn radbryts för sig och raderna flödar parvis.
function drawParties(layout, doc) {
  const width = (CONTENT_WIDTH - 2 * COLUMN_GAP) / 2;
  const columnX = [MARGIN, MARGIN + width + 2 * COLUMN_GAP];
  const columns = [['Säljare', doc.sellerLines], ['Köpare', doc.buyerLines]].map(([label, lines]) => [
    [{ text: label, font: layout.font.semibold, size: LABEL, color: layout.gray(LABEL_GREY) }],
    ...lines.flatMap((line, index) => {
      const font = index === 0 ? layout.font.semibold : layout.font.regular;
      return layout.wrap(line, font, BODY, width).map((text) => [{ text, font, size: BODY }]);
    }),
  ]);
  const rows = Math.max(columns[0].length, columns[1].length);
  for (let row = 0; row < rows; row++) {
    layout.ensure(BODY_LEADING);
    columns.forEach((column, i) => {
      for (const piece of column[row] ?? []) {
        layout.text(piece.text, columnX[i], layout.baseline(piece.font, piece.size, BODY_LEADING), piece);
      }
    });
    layout.space(BODY_LEADING);
  }
}

// Etikett och värde rad för rad.
export function drawHeaderFields(layout, header) {
  const labelWidth = 130;
  const valueX = MARGIN + labelWidth + COLUMN_GAP;
  const valueWidth = CONTENT_WIDTH - labelWidth - COLUMN_GAP;
  for (const [label, value] of header) {
    const labels = layout.wrap(label, layout.font.regular, BODY, labelWidth);
    const values = layout.wrap(value, layout.font.semibold, BODY, valueWidth);
    for (let i = 0; i < Math.max(labels.length, values.length); i++) {
      layout.ensure(BODY_LEADING);
      const baseline = layout.baseline(layout.font.regular, BODY, BODY_LEADING);
      layout.text(labels[i] ?? '', MARGIN, baseline, { color: layout.gray(LABEL_GREY) });
      layout.text(values[i] ?? '', valueX, baseline, { font: layout.font.semibold });
      layout.space(BODY_LEADING);
    }
  }
}

// Talkolumnerna blir så breda som sitt innehåll, så att beskrivningen får resten. Tillsammans
// tar de högst halva bredden; längre tal radbryts hellre än att skriva in i grannkolumnen.
function drawLines(layout, lines) {
  const numeric = [['Antal', 'quantity'], ['À-pris', 'unitPrice'], ['Belopp', 'amount']].map(([title, key]) => ({
    title,
    key,
    align: 'right',
    width: Math.ceil(Math.max(
      MIN_NUMERIC_WIDTH,
      layout.width(title, layout.font.semibold, LABEL),
      ...lines.map((line) => layout.width(line[key], layout.font.regular, BODY)),
    )),
  }));
  const maxNumeric = CONTENT_WIDTH / 2 - numeric.length * COLUMN_GAP;
  const used = numeric.reduce((sum, c) => sum + c.width, 0);
  if (used > maxNumeric) for (const c of numeric) c.width = Math.floor((c.width * maxNumeric) / used);
  const descriptionWidth = CONTENT_WIDTH - numeric.reduce((sum, c) => sum + c.width + COLUMN_GAP, 0);

  const columns = [{ title: 'Beskrivning', width: descriptionWidth }, ...numeric];
  const rows = lines.map((line) => [
    layout.textCell(line.description, descriptionWidth),
    ...numeric.map((c) => layout.textCell(line[c.key], c.width)),
  ]);
  layout.table(columns, rows);
}

// Summorna högerställda; den sista (Att betala / Att återfå) i halvfet och större.
function drawTotals(layout, totals) {
  const width = 250;
  const x0 = PAGE_WIDTH - MARGIN - width;
  const x1 = PAGE_WIDTH - MARGIN;
  const emphasisLeading = 20;
  layout.ensure((totals.length - 1) * BODY_LEADING + emphasisLeading + 8);
  totals.forEach(([label, value], index) => {
    const last = index === totals.length - 1;
    const font = last ? layout.font.semibold : layout.font.regular;
    const size = last ? TOTAL_EMPHASIS : BODY;
    const leading = last ? emphasisLeading : BODY_LEADING;
    if (last) {
      layout.space(4);
      layout.rule(layout.y, RULE_GREY, 0.75, x0, x1);
      layout.space(2);
    }
    const baseline = layout.baseline(font, size, leading);
    layout.text(label, x0, baseline, { font, size });
    layout.text(value, x1 - layout.width(value, font, size), baseline, { font, size });
    layout.space(leading);
  });
}

function drawSection(layout, heading, lines) {
  layout.ensure(BODY_LEADING * 2);
  layout.paragraph(heading, { font: layout.font.semibold });
  for (const line of lines) layout.paragraph(line);
}

// ---------------------------------------------------------------------------
// Specifikationen, från en ny sida
// ---------------------------------------------------------------------------

function drawSpecification(layout, rows) {
  layout.newPage();
  const heading = layout.font.heading;
  const headingLeading = 24;
  const title = {
    height: headingLeading + 8,
    draw: () => {
      layout.text('Specifikation', MARGIN, layout.baseline(heading, SECTION_TITLE, headingLeading), { font: heading, size: SECTION_TITLE });
      layout.space(headingLeading + 8);
    },
  };

  const withProject = rows.some((row) => row.project !== null);
  const fixed = [
    { title: 'Datum', width: 62 },
    ...(withProject ? [{ title: 'Projekt', width: 110 }] : []),
    { title: 'Timmar', width: 44, align: 'right' },
  ];
  const notesWidth = CONTENT_WIDTH - fixed.reduce((sum, c) => sum + c.width + COLUMN_GAP, 0);
  const columns = [...fixed, { title: 'Anteckningar', width: notesWidth }];

  const cells = rows.map((row) => [
    layout.textCell(row.date, 62),
    ...(withProject ? [layout.textCell(row.project, 110)] : []),
    layout.textCell(row.hours, 44),
    notesCell(layout, row.notes, notesWidth),
  ]);
  layout.table(columns, cells, { continued: (index) => `${rows[index].date} (forts.)`, before: title });
}

// Punkter med indrag per nivå. Fortsättningsrader linjerar med punktens text.
function notesCell(layout, notes, width) {
  const lines = [];
  for (const { level, text } of notes) {
    const indent = level * BULLET_INDENT;
    const textX = indent + BULLET_TEXT_OFFSET;
    layout.wrap(text, layout.font.regular, BODY, width - textX).forEach((line, index) => {
      const pieces = [{ text: line, dx: textX }];
      if (index === 0) pieces.unshift({ text: BULLETS[Math.min(level, BULLETS.length - 1)], dx: indent });
      lines.push(pieces);
    });
  }
  return lines;
}
