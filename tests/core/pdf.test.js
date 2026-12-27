import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { buildInvoiceDocument } from '../../js/core/invoiceDocument.js';
import { renderInvoicePdf, FONT_FILES } from '../../js/pdf/render.js';
import { renderSummaryPdf } from '../../js/pdf/summary.js';
import { issuedInput, draftInput, creditInput } from './invoiceFixtures.js';

const require = createRequire(import.meta.url);
const PDFLib = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');

// Typsnitten läses en gång för hela filen.
const root = new URL('../../', import.meta.url);
const fonts = Object.fromEntries(
  Object.entries(FONT_FILES).map(([key, path]) => [key, readFileSync(new URL(path, root))]),
);

const dir = mkdtempSync(join(tmpdir(), 'zbstn-pdf-'));
after(() => rmSync(dir, { recursive: true, force: true }));

let fileCounter = 0;
async function render(input) {
  const bytes = await renderInvoicePdf(buildInvoiceDocument(input), { PDFLib, fontkit, fonts });
  const path = join(dir, `${++fileCounter}.pdf`);
  writeFileSync(path, bytes);
  return { bytes, path };
}

// Blanksteg (även hårda) normaliseras före jämförelse.
const normalize = (s) => s.replace(/\s+/g, ' ').trim();

// Varje rendering får en egen fil, så texten kan sparas per fil och sida.
const textCache = new Map();
function pdfText(path, page) {
  const key = `${path}:${page ?? 'alla'}`;
  if (!textCache.has(key)) {
    const range = page ? ['-f', String(page), '-l', String(page)] : [];
    textCache.set(key, normalize(execFileSync('pdftotext', [...range, path, '-'], { encoding: 'utf8' })));
  }
  return textCache.get(key);
}

function pageCount(path) {
  return Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [path], { encoding: 'utf8' }))[1]);
}

// Ordens rutor per sida från pdftotext -bbox, i punkter med origo uppe till vänster.
function wordBoxes(path) {
  const html = execFileSync('pdftotext', ['-bbox', path, '-'], { encoding: 'utf8' });
  return html.split('<page ').slice(1).map((page) => {
    const [, width, height] = /width="([\d.]+)" height="([\d.]+)"/.exec(page);
    const words = [...page.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)]
      .map(([, x0, y0, x1, y1, text]) => ({ x0: +x0, y0: +y0, x1: +x1, y1: +y1, text }));
    return { width: +width, height: +height, words };
  });
}

// Inget ord utanför marginalen och inga ord som ligger på varandra.
function assertNothingClipped(path) {
  const MARGIN = 40;
  const SLACK = 0.5;
  for (const [index, page] of wordBoxes(path).entries()) {
    const where = `sida ${index + 1}`;
    for (const w of page.words) {
      assert.ok(w.x0 >= MARGIN - SLACK && w.x1 <= page.width - MARGIN + SLACK, `${where}: "${w.text}" utanför sidans bredd`);
      assert.ok(w.y0 >= MARGIN - SLACK && w.y1 <= page.height - MARGIN + SLACK, `${where}: "${w.text}" utanför sidans höjd`);
    }
    const words = page.words;
    for (let i = 0; i < words.length; i++) {
      for (let j = i + 1; j < words.length; j++) {
        const a = words[i];
        const b = words[j];
        const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > SLACK
          && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > SLACK;
        assert.ok(!overlap, `${where}: "${a.text}" och "${b.text}" överlappar`);
      }
    }
  }
}

function longSpecification(days) {
  const spec = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10);
    spec.push({
      date,
      projectName: i % 2 ? 'Löpande' : 'Utveckling av kundportalen',
      minutes: 240 + (i % 5) * 30,
      notes: `- Arbetspass ${i + 1} med genomgång av ärenden och åtgärder\n`
        + `  - Underpunkt ${i + 1} som beskriver ett delmoment i detalj med lite längre text som behöver radbrytas\n`
        + `- Uppföljning ${i + 1}`,
    });
  }
  return spec;
}

test('PDF innehåller fakturans texter och å, ä, ö', async () => {
  const { path } = await render(issuedInput());
  const text = pdfText(path);
  for (const needle of [
    'Faktura', 'Fakturanummer', '7', 'Att betala', '9 375,00 kr', 'Godkänd för F-skatt', 'Exempelgatan', 'Säte',
    'Org.nr: 000000-0000', 'Momsreg.nr: SE000000000001', 'Förfallodatum', '2027-01-02', 'Betalningsvillkor', '30 dagar',
    'Kundvägen 2', 'Er referens: Anna Exempel', 'Period: 2026-11-01 – 2026-11-30', 'Beskrivning', 'Antal', 'À-pris', 'Belopp',
    'Konsulttjänster november 2026, Kund AB – Löpande', '7,5 h', '1 000,00 kr/h', 'Summa exkl. moms', 'Moms 25 %',
    'Clearingnummer: 1234, kontonummer: 0000000', 'Ange fakturanummer 7 som referens vid betalning.',
    'Tack för uppdraget!', 'Genomgång av krav', 'Sida 1 av 2', 'Sida 2 av 2',
  ]) {
    assert.ok(text.includes(normalize(needle)), `saknar "${needle}"`);
  }
  assert.ok(!text.includes('UTKAST'));
  assertNothingClipped(path);
});

test('kreditfakturan visar hänvisning och belopp att återfå', async () => {
  const { path } = await render(creditInput());
  const text = pdfText(path);
  for (const needle of ['Kreditfaktura', 'Krediterar faktura nr', 'Att återfå', '-9 375,00 kr', '-7,5 h']) {
    assert.ok(text.includes(normalize(needle)), `saknar "${needle}"`);
  }
  for (const absent of ['Kreditfaktura för', 'Förfallodatum', 'Betalningsvillkor', 'referens vid betalning', 'Specifikation']) {
    assert.ok(!text.includes(absent), `ska inte ha "${absent}"`);
  }
  assert.equal(pageCount(path), 1);
  assertNothingClipped(path);
});

// Text som ritas roterad och med grå fyllning, per sida, läst ur sidornas innehållsströmmar.
// Glyferna avkodas med typsnittets ToUnicode-tabell. Bygger på hur pdf-lib skriver strömmarna.
async function rotatedGreyTexts(bytes) {
  const { PDFDocument, PDFArray, PDFName } = PDFLib;
  const pdf = await PDFDocument.load(bytes);
  const decode = (stream) => {
    const filter = stream.dict.get(PDFName.of('Filter'));
    return (filter ? inflateSync(stream.contents) : Buffer.from(stream.contents)).toString('latin1');
  };
  const toUnicode = new Map();
  const cmapFor = (fontDict) => {
    const ref = fontDict.get(PDFName.of('ToUnicode'));
    if (!toUnicode.has(ref)) {
      const map = new Map();
      for (const [, cid, unicode] of decode(pdf.context.lookup(ref)).matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/gi)) {
        map.set(cid.toUpperCase(), String.fromCodePoint(...unicode.match(/.{4}/g).map((h) => Number.parseInt(h, 16))));
      }
      toUnicode.set(ref, map);
    }
    return toUnicode.get(ref);
  };
  return pdf.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => pdf.context.lookup(r)) : [contents];
    const fonts = page.node.Resources().lookup(PDFName.of('Font'));
    const found = [];
    for (const block of streams.map(decode).join('\n').split('BT\n').slice(1)) {
      const text = block.split('ET\n')[0];
      const grey = /^([\d.]+) g$/m.exec(text);
      const font = /^\/(\S+) [\d.]+ Tf$/m.exec(text);
      const matrix = /^(\S+) (\S+) (\S+) (\S+) \S+ \S+ Tm$/m.exec(text);
      const glyphs = /^<([0-9A-F]*)> Tj$/mi.exec(text);
      if (!grey || !font || !matrix || !glyphs) continue;
      const level = Number(grey[1]);
      const rotated = Number(matrix[2]) !== 0 || Number(matrix[3]) !== 0;
      if (!rotated || level <= 0 || level >= 1) continue;
      const map = cmapFor(pdf.context.lookup(fonts.get(PDFName.of(font[1]))));
      found.push(glyphs[1].toUpperCase().match(/.{4}/g).map((cid) => map.get(cid) ?? '?').join(''));
    }
    return found;
  });
}

test('utkastet är märkt UTKAST', async () => {
  const draft = await render(draftInput());
  const issued = await render(issuedInput());
  const pages = pageCount(draft.path);
  assert.equal(pages, 2);
  // Den diagonala stämpeln: roterad text i grått på varje sida, aldrig på en utfärdad faktura.
  assert.deepEqual(await rotatedGreyTexts(draft.bytes), Array(pages).fill(['UTKAST']));
  assert.deepEqual((await rotatedGreyTexts(issued.bytes)).flat(), []);
  // Den vågräta märkningen i sidfoten går att läsa ut som text.
  for (let page = 1; page <= pages; page++) {
    assert.ok(pdfText(draft.path, page).includes('UTKAST'), `sida ${page} saknar UTKAST`);
  }
  assert.ok(pdfText(draft.path, 1).includes('Sätts vid utfärdande'));
});

test('specifikationen börjar på sida 2', async () => {
  const { path } = await render(issuedInput());
  assert.ok(!pdfText(path, 1).includes('Specifikation'));
  const page2 = pdfText(path, 2);
  assert.ok(page2.includes('Specifikation'));
  assert.ok(page2.includes('2026-11-02'));
  assert.ok(page2.includes('Planering av projektet'));
});

test('samma indata ger samma bytes', async () => {
  const a = await render(issuedInput());
  const b = await render(issuedInput());
  assert.ok(Buffer.from(a.bytes).equals(Buffer.from(b.bytes)));
  const info = execFileSync('pdfinfo', ['-isodates', a.path], { encoding: 'utf8' });
  assert.match(info, /Title:\s+Faktura 7/);
  assert.match(info, /Producer:\s+Zbstn/);
  assert.match(info, /Creator:\s+Zbstn/);
  assert.match(info, /CreationDate:\s+2026-12-03T00:00:00(Z|\+00)/);
  assert.match(info, /ModDate:\s+2026-12-03T00:00:00(Z|\+00)/);
});

test('lång specifikation bryts över sidor utan att text klipps', async () => {
  const input = issuedInput();
  input.specification = longSpecification(60);
  const { path } = await render(input);
  const pages = pageCount(path);
  assert.ok(pages > 3, `förväntade flera sidor, fick ${pages}`);
  const text = pdfText(path);
  for (const row of input.specification) assert.ok(text.includes(row.date), `saknar ${row.date}`);
  assert.ok(text.includes('2026-10-30'), 'sista datumet finns');
  assert.ok(text.includes('Uppföljning 60'));
  for (let page = 2; page <= pages; page++) {
    const pageText = pdfText(path, page);
    assert.ok(pageText.includes('Datum') && pageText.includes('Anteckningar'), `sida ${page} saknar rubrikraden`);
    assert.ok(pageText.includes(`Sida ${page} av ${pages}`));
  }
  assertNothingClipped(path);
});

test('många rader bryts över sidor med rubrikraden upprepad', async () => {
  const input = issuedInput();
  input.lines = Array.from({ length: 45 }, (_, i) => ({
    id: i + 1, project_id: i + 1, description: `Konsulttjänster november 2026, Kund AB – Projekt nummer ${i + 1}`,
    minutes: 60, hourly_rate_ore: 100000, amount_ore: 100000,
  }));
  input.invoice.include_specification = false;
  const { path } = await render(input);
  const pages = pageCount(path);
  assert.ok(pages >= 3, `förväntade minst tre sidor, fick ${pages}`);
  for (let page = 1; page <= pages; page++) {
    const pageText = pdfText(path, page);
    if (pageText.includes('Projekt nummer')) assert.ok(pageText.includes('Beskrivning'), `sida ${page} saknar rubrikraden`);
  }
  const text = pdfText(path);
  assert.ok(text.includes('Projekt nummer 45'));
  assert.ok(text.indexOf('Projekt nummer 45') < text.indexOf('Att betala'), 'summorna kommer efter sista raden');
  assertNothingClipped(path);
});

test('lång text radbryts inom sin kolumn', async () => {
  const input = issuedInput();
  const long = 'Mycket lång text som måste radbrytas för att inte hamna utanför sidan eller i en annan kolumn';
  input.lines[0].description = `${long}, ${long}`;
  input.invoice.customer_snapshot.name = `Kund AB med ett ovanligt långt namn som inte får skriva över säljarens kolumn`;
  input.invoice.customer_snapshot.address = `Kundvägen 2, ${long}\n543 21 Kundstad`;
  input.invoice.seller_snapshot.address = `Exempelgatan 1, ${long}\n123 45 Exempelstad`;
  input.invoice.note = `${long}. ${long}.\nEn andra rad i anteckningen.`;
  input.invoice.seller_snapshot.invoice_footer = `${long}. ${long}. ${long}.`;
  input.specification[0].notes = `- ${long}, ${long}\n  - Underpunkt: ${long}`;
  input.specification[0].projectName = 'Ett projekt med ett mycket långt namn som måste radbrytas';
  const { path } = await render(input);
  const text = pdfText(path);
  assert.ok(text.includes('En andra rad i anteckningen.'));
  assertNothingClipped(path);
});

test('rubrikraden står aldrig ensam längst ned på en sida', async () => {
  const long = 'Mycket lång text som måste radbrytas för att inte hamna utanför sidan eller i en annan kolumn';
  for (let rows = 26; rows <= 32; rows++) {
    const input = issuedInput();
    input.invoice.customer_snapshot.address = Array.from({ length: rows }, (_, i) => `Rad ${i + 1}`).join('\n');
    input.lines[0].description = `FÖRSTA ${long} ${long} ${long}`;
    const { path } = await render(input);
    for (let page = 1; page <= pageCount(path); page++) {
      const text = pdfText(path, page);
      if (text.includes('Beskrivning')) assert.ok(text.includes('FÖRSTA'), `${rows} adressrader: sida ${page} har bara rubrikraden`);
    }
  }
});

test('en specifikationsrad som bryts visar datumet på nästa sida', async () => {
  const input = issuedInput();
  input.specification[0].notes = Array.from({ length: 80 }, (_, i) => `- Punkt ${i + 1} i en mycket lång dag`).join('\n');
  const { path } = await render(input);
  const pages = pageCount(path);
  assert.ok(pages >= 3, `förväntade minst tre sidor, fick ${pages}`);
  assert.ok(!pdfText(path, 2).includes('(forts.)'));
  for (let page = 3; page <= pages; page++) {
    const text = pdfText(path, page);
    assert.ok(text.includes('2026-11-03 (forts.)'), `sida ${page} saknar "2026-11-03 (forts.)"`);
  }
  assert.ok(pdfText(path, pages).includes('Punkt 80'));
  assertNothingClipped(path);
});

// Granskningens prov: en första dag med `n` anteckningsrader och sedan en dag med 80 punkter.
function tallDays(n) {
  const input = issuedInput();
  const base = input.specification[0];
  input.specification = [
    { ...base, date: '2026-11-03', notes: Array.from({ length: n }, (_, i) => `- Första dagen ${i + 1}`).join('\n') },
    { ...base, date: '2026-11-04', notes: Array.from({ length: 80 }, (_, i) => `- Andra dagen ${i + 1}`).join('\n') },
  ];
  return input;
}

// De två testerna nedan delar samma renderingar.
const tallDaysPdfs = new Map();
const renderTallDays = (n) => {
  if (!tallDaysPdfs.has(n)) tallDaysPdfs.set(n, render(tallDays(n)));
  return tallDaysPdfs.get(n);
};

test('(forts.) bara för en rad som började på en tidigare sida', async () => {
  for (let n = 40; n <= 46; n++) {
    const { path } = await renderTallDays(n);
    const pages = pageCount(path);
    let earlier = '';
    for (let page = 1; page <= pages; page++) {
      const text = pdfText(path, page);
      for (const [, date] of text.matchAll(/(\d{4}-\d{2}-\d{2}) \(forts\.\)/g)) {
        assert.ok(earlier.includes(date), `n=${n}: sida ${page} visar "${date} (forts.)" men raden började inte tidigare`);
      }
      earlier += ` ${text}`;
    }
    if (n === 43) assertNothingClipped(path); // granskningens fall
  }
});

test('rubriken Specifikation står aldrig ensam på en sida', async () => {
  for (let n = 40; n <= 46; n++) {
    const { path } = await renderTallDays(n);
    for (let page = 1; page <= pageCount(path); page++) {
      const text = pdfText(path, page);
      if (text.includes('Specifikation')) {
        assert.ok(text.includes('Datum') && text.includes('2026-11-03'), `n=${n}: sida ${page} har bara rubriken`);
      }
    }
  }
});

test('sammanfattningen i underlaget: rubriker, belopp och det som ska kontrolleras, och långa listor bryts över sidor', async () => {
  const doc = {
    title: 'Underlag', pdfTitle: 'Underlag 2026-11-01 – 2026-12-31', date: '2026-12-20',
    header: [['Bolag', 'Exempelbolaget AB'], ['Period', '2026-11-01 – 2026-12-31']],
    sections: [
      { heading: 'Resultat', rows: [['Fakturerat exkl. moms', '13 000,00 kr'], ['Resultat före skatt', '11 600,00 kr']], total: true },
      { heading: 'Kostnader per kategori', rows: Array.from({ length: 60 }, (_, i) => [`Kategori ${i + 1}`, '100,00 kr']) },
    ],
    checks: ['1 kostnad saknar kvitto.'],
    contents: ['Fakturor.csv'],
    footer: 'Räknat av appen.',
  };
  const bytes = await renderSummaryPdf(doc, { PDFLib, fontkit, fonts });
  const path = join(dir, `${++fileCounter}.pdf`);
  writeFileSync(path, bytes);
  assert.ok(pageCount(path) >= 2);
  const text = pdfText(path);
  for (const part of ['Underlag', 'Exempelbolaget AB', '13 000,00 kr', 'Kategori 60', 'Att kontrollera', '1 kostnad saknar kvitto.', 'Fakturor.csv', 'Sida 2 av']) {
    assert.ok(text.includes(part), part);
  }
  const { width, words } = wordBoxes(path)[0];
  assert.ok(words.every((w) => w.x0 >= 39 && w.x1 <= width - 39));
});
