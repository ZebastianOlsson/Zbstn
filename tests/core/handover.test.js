import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExpenseSheet, checkExpenses } from '../../js/core/expenses.js';
import { fiscalYearsUntil } from '../../js/core/fiscalYear.js';
import {
  buildHandover, csvText, customPeriod, handoverFolderName, handoverCsvFiles, summaryDocument,
} from '../../js/core/handover.js';

const TODAY = '2026-12-20';
const PERIOD = customPeriod('2026-11-01', '2026-12-31');
const HEADER = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats', 'Moms', 'Kategori', 'Kvitto', 'Anteckning', 'Utländskt köp'];
const RECEIPT = { id: 'id-kvitto-1', name: 'kvitto-1.pdf', mimeType: 'application/pdf', folderPath: '', webViewLink: 'https://drive.example.com/kvitto-1' };
const EXTRA = { ...RECEIPT, id: 'id-extra', name: 'extra.pdf' };

const costs = (rows, files = [RECEIPT, EXTRA]) => checkExpenses(parseExpenseSheet([HEADER, ...rows]).rows, files, TODAY);
const COSTS = costs([
  ['2026-12-05', 'Programvara Inc', 400, 25, '', 'Programvara', '', '', 'EU'],
  ['2026-11-15', 'Leverantör AB', 1250, 25, '', 'Kontor', 'kvitto-1', '=1+1', ''],
  ['2026-11-20', 'Felbutiken', 300, 'abc', '', '', 'kvitto-1', '', ''],
  ['', 'Utan datum', 100, 25, '', '', 'kvitto-1', '', ''],
  ['2026-10-31', 'Före perioden', 100, 25, '', 'Kontor', 'kvitto-1', '', ''],
]);
const invoice = (id, number, status, date, ex, vat, extra = {}) => ({
  id, number, status, invoice_date: date, due_date: '2027-01-15', paid_date: null, refunded_date: null, customer_name: 'Kund AB',
  period_from: '2026-11-01', period_to: '2026-11-30', amount_ex_vat_ore: ex, vat_ore: vat, rounding_ore: 0, total_ore: ex + vat,
  is_credit_note: false, is_credited: false, credits_number: null, original_paid: false, ...extra,
});
const INVOICES = [
  invoice(3, 3, 'issued', '2026-12-10', -100000, -25000, { is_credit_note: true, credits_number: 1 }),
  invoice(1, 1, 'paid', '2026-11-30', 1000000, 250000, { paid_date: '2026-12-12' }),
  invoice(2, 2, 'issued', '2026-12-01', 400000, 100000),
  invoice(4, null, 'draft', null, 50000, 12500),
  invoice(5, 5, 'issued', '2027-01-01', 700000, 175000),
];
const build = (over = {}) => buildHandover({
  invoices: INVOICES, rows: COSTS.rows, unmatchedReceipts: COSTS.unmatchedReceipts, period: PERIOD, today: TODAY, ...over,
});
const parsed = (text) => text.replace(/^\uFEFF/, '').trimEnd().split('\r\n').map((l) => l.split(';'));

test('customPeriod kräver två giltiga datum i ordning', () => {
  assert.equal(PERIOD.label, '2026-11-01 – 2026-12-31');
  assert.equal(customPeriod('2026-12-31', '2026-11-01'), null);
  assert.equal(customPeriod('', '2026-11-01'), null);
  assert.equal(customPeriod('2026-11-01', '2026-02-30'), null);
  assert.equal(customPeriod('2026-11-01', '2026-11-01').to, '2026-11-01');
});

test('bara periodens utfärdade fakturor och kostnader ingår, i ordning', () => {
  const h = build();
  assert.deepEqual(h.invoices.map((i) => i.number), [1, 2, 3]);
  assert.deepEqual(h.costs.map((r) => r.supplier), ['Leverantör AB', 'Programvara Inc']);
  assert.deepEqual(h.excluded.map((r) => r.supplier), ['Felbutiken', 'Utan datum']);
});

test('resultat, moms och kategorier är samma siffror som resten av appen', () => {
  const h = build();
  assert.deepEqual(h.result, { revenueOre: 1300000, costOre: 140000, resultOre: 1160000 });
  assert.equal(h.vat.box05, 1300000);
  assert.equal(h.vat.box21, 40000);
  assert.equal(h.vat.box48, 35000);
  assert.equal(h.vat.box49, 325000 + 10000 - 35000);
  assert.deepEqual(h.categories.map((c) => [c.category, c.exOre]), [['Kontor', 100000], ['Programvara', 40000]]);
});

test('checks räknar upp det som konsulten eller ägaren behöver titta på', () => {
  assert.deepEqual(build().checks, [
    '1 faktura är ett utkast och ingår inte.',
    '2 kostnadsrader räknas inte, eftersom något i dem är fel. De står sist i Kostnader.csv.',
    '1 kostnad saknar kvitto.',
    '1 fil i kvittomappen hör inte till någon kostnad i arket: extra.pdf.',
    'Perioden är inte slut än. Underlaget visar läget 2026-12-20.',
  ]);
});

test('checks är tom när allt stämmer', () => {
  const ok = costs([['2026-11-15', 'Leverantör AB', 1250, 25, '', 'Kontor', 'kvitto-1', '', '']], [RECEIPT]);
  assert.deepEqual(build({ invoices: INVOICES.slice(1, 3), rows: ok.rows, unmatchedReceipts: [], today: '2027-01-02' }).checks, []);
});

test('övriga varningar på medräknade kostnader nämns', () => {
  const r = costs([['2026-11-15', 'Leverantör AB', 1250, 25, 100, 'Kontor', 'kvitto-1', '', '']], [RECEIPT]);
  const { checks } = build({ invoices: [], rows: r.rows, unmatchedReceipts: [], today: '2027-01-02' });
  assert.deepEqual(checks, ['1 kostnad behöver kontrolleras. Se kolumnen Att kontrollera i Kostnader.csv.']);
});

test('det första räkenskapsåret säger att äldre poster är medräknade', () => {
  const first = fiscalYearsUntil({ start: '2026-11-10', end: '2027-02-28' }, TODAY)[0];
  const h = build({ period: first });
  assert.equal(h.costs.length, 3);
  assert.ok(h.checks.includes('1 post är daterad före 2026-11-10 och ingår i det första räkenskapsåret.'));
});

test('csvText: BOM, semikolon, citattecken och skydd mot formler', () => {
  assert.equal(csvText([['a;b', 'säg "hej"', 'två\nrader', null], ['=1+1', '-x', '@a', { ore: -123450 }]]),
    '\uFEFF"a;b";"säg ""hej""";"två\nrader";\r\n\'=1+1;\'-x;\'@a;-1234,50\r\n');
});

test('CSV-filerna: fakturor, kostnader och moms', () => {
  const files = handoverCsvFiles(build());
  assert.deepEqual(files.map((f) => f.name), ['Fakturor.csv', 'Kostnader.csv', 'Moms.csv']);
  assert.ok(files.every((f) => f.mimeType === 'text/csv'));

  const invoices = parsed(files[0].text);
  assert.deepEqual(invoices[0], ['Nummer', 'Typ', 'Krediterar faktura', 'Kund', 'Fakturadatum', 'Förfallodatum', 'Period från', 'Period till',
    'Exkl. moms', 'Moms', 'Öresutjämning', 'Totalt', 'Status', 'Betald', 'PDF']);
  assert.deepEqual(invoices[1], ['1', 'Faktura', '', 'Kund AB', '2026-11-30', '2027-01-15', '2026-11-01', '2026-11-30',
    '10000,00', '2500,00', '0,00', '12500,00', 'Betald', '2026-12-12', 'Faktura-1.pdf']);
  assert.deepEqual(invoices[3].slice(0, 3), ['3', 'Kreditfaktura', '1']);
  assert.equal(invoices.length, 4);

  const rows = parsed(files[1].text);
  assert.deepEqual(rows[0], ['Rad i arket', 'Räknas', 'Datum', 'Leverantör', 'Kategori', 'Inkl. moms', 'Momssats %', 'Moms', 'Exkl. moms',
    'Utländskt köp', 'Omvänd moms', 'Kvitto', 'Länk till kvittot', 'Anteckning', 'Att kontrollera']);
  assert.deepEqual(rows[1], ['3', 'Ja', '2026-11-15', 'Leverantör AB', 'Kontor', '1250,00', '25', '250,00', '1000,00', '', '0,00',
    'kvitto-1.pdf', 'https://drive.example.com/kvitto-1', "'=1+1", '']);
  assert.deepEqual([rows[2][9], rows[2][10], rows[2][14]], ['EU', '100,00', 'Kvitto saknas']);
  assert.deepEqual(rows.slice(3).map((r) => [r[1], r[3]]), [['Nej', 'Felbutiken'], ['Nej', 'Utan datum']]);

  const vat = parsed(files[2].text);
  assert.deepEqual(vat[0], ['Ruta', 'Beskrivning', 'Belopp']);
  assert.deepEqual(vat[1], ['05', 'Momspliktig försäljning', '13000,00']);
  assert.deepEqual(vat[7], ['49', 'Moms att betala', '3000,00']);
  assert.deepEqual(vat.slice(9), [['Månad', 'Utgående moms', 'Ingående moms', 'Netto'],
    ['2026-11', '2500,00', '250,00', '2250,00'], ['2026-12', '850,00', '100,00', '750,00']]);
});

test('mappens namn har perioden och tidpunkten, så att två underlag går att skilja åt', () => {
  assert.equal(handoverFolderName(PERIOD, new Date(2026, 11, 20, 9, 5)), 'Underlag 2026-11-01 – 2026-12-31 (skapat 2026-12-20 09.05)');
});

test('summaryDocument: bolag, period, siffror och innehåll', () => {
  const doc = summaryDocument(build(), { name: 'Exempelbolaget AB', org_number: '000000-0000' });
  assert.equal(doc.title, 'Underlag');
  assert.equal(doc.date, TODAY);
  assert.deepEqual(doc.header, [['Bolag', 'Exempelbolaget AB'], ['Organisationsnummer', '000000-0000'],
    ['Period', '2026-11-01 – 2026-12-31'], ['Skapat', '2026-12-20']]);
  assert.deepEqual(doc.sections.map((s) => s.heading), ['Resultat', 'Moms', 'Kostnader per kategori']);
  assert.deepEqual(doc.sections[0].rows.map(([l, v]) => [l, v.replace(/\s/g, ' ')]), [
    ['Fakturerat exkl. moms (3 fakturor)', '13 000,00 kr'], ['Kostnader exkl. moms (2 kostnader)', '1 400,00 kr'], ['Resultat före skatt', '11 600,00 kr'],
  ]);
  assert.deepEqual(doc.sections[1].rows[0][0], 'Ruta 05 Momspliktig försäljning');
  assert.equal(doc.checks.length, 5);
  assert.equal(summaryDocument(build(), {}).header[0][0], 'Period');
});
