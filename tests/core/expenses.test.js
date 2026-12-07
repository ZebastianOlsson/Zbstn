import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_HEADERS, NO_CATEGORY, EXPENSE_FLAG, FLAG_TEXT, parseExpenseSheet, kronorToOre,
  parseVatRate, suggestedVatOre, checkExpenses, isCounted, inPeriod, expenseTotals, byCategory,
  parseDriveId,
} from '../../js/core/expenses.js';

const HEADER = ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats', 'Moms', 'Kategori', 'Kvitto', 'Anteckning'];
const parse = (...dataRows) => parseExpenseSheet([HEADER, ...dataRows]);
const one = (...cells) => parse(cells).rows[0];
const file = (name, folderPath = '', id = `id-${folderPath}-${name}`) =>
  ({ id, name, mimeType: 'application/pdf', folderPath, webViewLink: `https://drive.example.com/${id}` });

test('konstanter', () => {
  assert.deepEqual(REQUIRED_HEADERS, ['Datum', 'Leverantör', 'Belopp inkl. moms', 'Momssats']);
  assert.equal(NO_CATEGORY, 'Utan kategori');
  assert.equal(FLAG_TEXT[EXPENSE_FLAG.no_receipt].label, 'Kvitto saknas');
  assert.equal(FLAG_TEXT.vat_differs.severity, 'warning');
  assert.equal(FLAG_TEXT.invalid_date.severity, 'error');
  for (const code of Object.values(EXPENSE_FLAG)) assert.ok(FLAG_TEXT[code], code);
});

test('rubriker i valfri ordning och skiftläge; extra kolumner ignoreras', () => {
  const { rows, missingHeaders } = parseExpenseSheet([
    ['Extra', ' MOMSSATS ', 'belopp inkl. moms', 'leverantör', 'DATUM', 'kategori'],
    ['x', 25, 125, 'Leverantör AB', '2026-12-01', 'Programvara'],
  ]);
  assert.deepEqual(missingHeaders, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].supplier, 'Leverantör AB');
  assert.equal(rows[0].date, '2026-12-01');
  assert.equal(rows[0].amountInclOre, 12500);
  assert.equal(rows[0].vatRate, 25);
  assert.equal(rows[0].category, 'Programvara');
  assert.equal(rows[0].rowNumber, 2);
});

test('saknade obligatoriska rubriker listas och ger inga rader', () => {
  const r = parseExpenseSheet([['Datum', 'Leverantör', 'Belopp inkl. moms'], ['2026-12-01', 'A', 100]]);
  assert.deepEqual(r, { rows: [], missingHeaders: ['Momssats'] });
  assert.deepEqual(parseExpenseSheet([]).missingHeaders, REQUIRED_HEADERS);
  assert.deepEqual(parseExpenseSheet([]).rows, []);
});

test('datumtal 46361 blir 2026-12-05; texten 2026-12-05 godtas; 2026-13-01 ger invalid_date', () => {
  assert.equal(one(46361, 'A', 100, 25).date, '2026-12-05');
  assert.equal(one(46361.75, 'A', 100, 25).date, '2026-12-05');
  assert.equal(one('2026-12-05', 'A', 100, 25).date, '2026-12-05');
  const bad = one('2026-13-01', 'A', 100, 25);
  assert.equal(bad.date, null);
  assert.ok(bad.flags.includes('invalid_date'));
  assert.ok(one('', 'A', 100, 25).flags.includes('invalid_date'));
  assert.ok(one(-5, 'A', 100, 25).flags.includes('invalid_date'));
  assert.ok(one(true, 'A', 100, 25).flags.includes('invalid_date'));
});

test('belopp 19.99 blir 1999 öre; "1 234,50" blir 123450; 0 och tomt ger invalid_amount', () => {
  assert.equal(one('2026-12-01', 'A', 19.99, 25).amountInclOre, 1999);
  assert.equal(one('2026-12-01', 'A', '1 234,50', 25).amountInclOre, 123450);
  assert.equal(one('2026-12-01', 'A', '19,99 kr', 25).amountInclOre, 1999);
  for (const v of [0, '', undefined, 'abc', true]) {
    const row = one('2026-12-01', 'A', v, 25);
    assert.ok(row.flags.includes('invalid_amount'), String(v));
    assert.equal(isCounted(row), false);
  }
  assert.equal(one('2026-12-01', 'A', 0, 25).amountInclOre, 0);
  assert.equal(one('2026-12-01', 'A', 'abc', 25).amountInclOre, null);
});

test('kronorToOre: decimaltext och heltalsaritmetik', () => {
  assert.equal(kronorToOre(19.99), 1999);
  assert.equal(kronorToOre(1.005), 101);
  assert.equal(kronorToOre(1.004), 100);
  assert.equal(kronorToOre(-1.005), -101);
  assert.equal(kronorToOre(0.29), 29);
  assert.equal(kronorToOre(1.1), 110);
  assert.equal(kronorToOre(8.575), 858);
  assert.equal(kronorToOre(100), 10000);
  assert.equal(kronorToOre(-500), -50000);
  assert.equal(kronorToOre(0), 0);
  assert.ok(Object.is(kronorToOre(-0), 0));
  assert.equal(kronorToOre(1e-7), null);
  assert.equal(kronorToOre(1e21), null);
  assert.equal(kronorToOre(NaN), null);
  assert.equal(kronorToOre(Infinity), null);
  assert.equal(kronorToOre('1 234,50'), 123450);
  assert.equal(kronorToOre('-1 234,50'), -123450);
  assert.equal(kronorToOre('-19,99 kr'), -1999);
  assert.equal(kronorToOre('−5'), -500);
  assert.equal(kronorToOre('-'), null);
  assert.equal(kronorToOre('--5'), null);
  assert.equal(kronorToOre('abc'), null);
  assert.equal(kronorToOre(''), null);
  assert.equal(kronorToOre(null), null);
  assert.equal(kronorToOre(undefined), null);
  assert.equal(kronorToOre(true), null);
  assert.equal(kronorToOre({}), null);
});

test('momssats 25, 0.25, "25 %" och "25%" blir 25; 13 ger invalid_vat_rate', () => {
  for (const v of [25, 0.25, '25', '25 %', '25%', ' 25 % ']) assert.equal(parseVatRate(v), 25, String(v));
  assert.equal(parseVatRate(12), 12);
  assert.equal(parseVatRate(0.12), 12);
  assert.equal(parseVatRate('6 %'), 6);
  assert.equal(parseVatRate(0.06), 6);
  assert.equal(parseVatRate(0), 0);
  assert.equal(parseVatRate('0'), 0);
  for (const v of [13, '13', '', null, undefined, 'abc', true, 0.5, -25]) assert.equal(parseVatRate(v), null, String(v));
  const row = one('2026-12-01', 'A', 100, 13);
  assert.equal(row.vatRate, null);
  assert.ok(row.flags.includes('invalid_vat_rate'));
  assert.equal(isCounted(row), false);
  assert.ok(one('2026-12-01', 'A', 100, '').flags.includes('invalid_vat_rate'));
});

test('tom moms ger föreslagen: 1250 kr à 25 % → 250 kr; 99,99 kr à 6 % → 5,66 kr', () => {
  assert.equal(suggestedVatOre(125000, 25), 25000);
  assert.equal(suggestedVatOre(9999, 6), 566);
  assert.equal(suggestedVatOre(-12500, 25), -2500);
  const a = one('2026-12-01', 'A', 1250, 25);
  assert.equal(a.vatOre, 25000);
  assert.equal(a.vatGiven, false);
  assert.equal(a.exVatOre, 100000);
  const b = one('2026-12-01', 'A', 99.99, 6, '');
  assert.equal(b.vatOre, 566);
  assert.equal(b.vatGiven, false);
  assert.equal(b.exVatOre, 9433);
  assert.deepEqual(b.flags, []);
});

test('ifylld moms 0 vid 25 % godtas men ger vat_differs', () => {
  const row = one('2026-12-01', 'A', 1000, 25, 0);
  assert.equal(row.vatGiven, true);
  assert.equal(row.vatOre, 0);
  assert.equal(row.exVatOre, 100000);
  assert.deepEqual(row.flags, ['vat_differs']);
  assert.equal(isCounted(row), true);
  const ok = one('2026-12-01', 'A', 1000, 25, 200.5);
  assert.deepEqual(ok.flags, []);
  assert.equal(ok.vatOre, 20050);
  assert.deepEqual(one('2026-12-01', 'A', 1000, 25, 201).flags, []);
  assert.deepEqual(one('2026-12-01', 'A', 1000, 25, 201.01).flags, ['vat_differs']);
  assert.deepEqual(one('2026-12-01', 'A', 1000, 0, 0).flags, []);
});

test('moms större än beloppet eller med annat tecken ger vat_too_large', () => {
  for (const v of [150, -20]) {
    const row = one('2026-12-01', 'A', 100, 25, v);
    assert.deepEqual(row.flags, ['vat_too_large'], String(v));
    assert.equal(isCounted(row), false);
  }
});

test('moms som inte är ett tal eller är orimligt stor ger invalid_vat', () => {
  for (const v of ['abc', true, 12345678901234]) {
    const row = one('2026-12-01', 'A', 100, 25, v);
    assert.deepEqual(row.flags, ['invalid_vat'], String(v));
    assert.equal(row.vatOre, null);
    assert.equal(row.exVatOre, null);
    assert.equal(isCounted(row), false);
  }
  assert.equal(FLAG_TEXT.invalid_vat.label, 'Ogiltig moms');
});

test('moms större än beloppet: fler fall', () => {
  assert.deepEqual(one('2026-12-01', 'A', -100, 25, 20).flags, ['vat_too_large']);
  assert.equal(one('2026-12-01', 'A', 100, 25, 100).flags.includes('vat_too_large'), false);
});

test('negativt belopp (återbetalning) räknas med negativ moms', () => {
  const row = one('2026-12-01', 'A', -500, 25);
  assert.equal(row.amountInclOre, -50000);
  assert.equal(row.vatOre, -10000);
  assert.equal(row.exVatOre, -40000);
  assert.equal(isCounted(row), true);
  const given = one('2026-12-01', 'A', -500, 25, -100);
  assert.equal(given.vatOre, -10000);
  assert.deepEqual(given.flags, []);
});

test('helt tom rad hoppas över men radnumren följer arket', () => {
  const { rows } = parse(
    ['2026-12-01', 'A', 100, 25],
    [],
    ['', '  ', '', 25, '', 'Övrigt'],
    ['2026-12-02', 'B', 100, 25],
  );
  assert.deepEqual(rows.map((r) => r.rowNumber), [2, 5]);
});

test('stora tal kastar inte: 14 siffror ger invalid_amount', () => {
  for (const v of [12345678901234, 3.7e12, 100000001]) {
    const row = one('2026-12-01', 'A', v, 25);
    assert.deepEqual(row.flags, ['invalid_amount'], String(v));
    assert.equal(row.amountInclOre, null);
  }
  assert.equal(one('2026-12-01', 'A', 100000000, 25).amountInclOre, 10000000000);
  assert.equal(kronorToOre(12345678901234), null);
});

test('rader kortare än rubrikraden: saknade celler är tomma; indata muteras inte', () => {
  const values = [HEADER, ['2026-12-01', 'A', 100, 25]];
  const copy = JSON.parse(JSON.stringify(values));
  const row = parseExpenseSheet(values).rows[0];
  assert.deepEqual(values, copy);
  assert.equal(row.category, NO_CATEGORY);
  assert.equal(row.receipt, '');
  assert.equal(row.note, '');
  assert.equal(row.vatGiven, false);
  assert.deepEqual(row.flags, []);
  assert.equal(row.receiptFile, null);
  assert.deepEqual(row.receiptMatches, []);
});

test('tom kategori blir Utan kategori; text trimmas', () => {
  assert.equal(one('2026-12-01', 'A', 100, 25, '', '').category, NO_CATEGORY);
  assert.equal(one('2026-12-01', 'A', 100, 25, '', '   ').category, NO_CATEGORY);
  const row = one('2026-12-01', ' Leverantör AB ', 100, 25, '', ' Resor ', ' kvitto.pdf ', ' hej ');
  assert.equal(row.category, 'Resor');
  assert.equal(row.supplier, 'Leverantör AB');
  assert.equal(row.receipt, 'kvitto.pdf');
  assert.equal(row.note, 'hej');
});

const rowWithReceipt = (receipt, date = '2026-12-01') => one(date, 'A', 100, 25, '', 'Övrigt', receipt);
const check = (rows, files, today = '2026-12-05') => checkExpenses(rows, files, today);

test('kvitto matchas på namn oavsett skiftläge, med eller utan ändelse, och på Drive-länk', () => {
  const f = file('Kvitto-Skrivbord.pdf', '', 'AbC_123-xyzAbC_123-xyz');
  const other = file('annat.pdf');
  for (const cell of ['kvitto-skrivbord.pdf', '  KVITTO-SKRIVBORD  ', 'kvitto-skrivbord',
    'https://drive.google.com/file/d/AbC_123-xyzAbC_123-xyz/view?usp=sharing', 'AbC_123-xyzAbC_123-xyz']) {
    const { rows } = check([rowWithReceipt(cell)], [other, f]);
    assert.equal(rows[0].receiptFile, f, cell);
    assert.deepEqual(rows[0].receiptMatches, [f], cell);
    assert.deepEqual(rows[0].flags, [], cell);
  }
});

test('samma namn i Kvitton och Fixade ger receipt_ambiguous, och filen i roten vinner', () => {
  const inRoot = file('kvitto.pdf', '');
  const inFixade = file('kvitto.pdf', 'Fixade');
  const inYear = file('Kvitto.PDF', 'Fixade/2026');
  const { rows, unmatchedReceipts } = check([rowWithReceipt('kvitto.pdf')], [inYear, inFixade, inRoot]);
  assert.equal(rows[0].receiptFile, inRoot);
  assert.deepEqual(rows[0].receiptMatches, [inRoot, inYear, inFixade]);
  assert.deepEqual(rows[0].flags, ['receipt_ambiguous']);
  assert.deepEqual(unmatchedReceipts, []);
});

test('tom kvittocell ger no_receipt; okänt namn ger receipt_not_found', () => {
  const { rows } = check([rowWithReceipt(''), rowWithReceipt('finns-inte.pdf')], [file('annat.pdf')]);
  assert.deepEqual(rows[0].flags, ['no_receipt']);
  assert.equal(rows[0].receiptFile, null);
  assert.deepEqual(rows[1].flags, ['receipt_not_found']);
  assert.deepEqual(rows[1].receiptMatches, []);
  assert.equal(isCounted(rows[0]) && isCounted(rows[1]), true);
});

test('filer som ingen rad pekar på blir unmatchedReceipts, sorterade', () => {
  const used = file('a.pdf');
  const z = file('z.pdf', '');
  const inFixade = file('b.pdf', 'Fixade');
  const a = file('a.pdf', 'Fixade');
  const { unmatchedReceipts } = check([rowWithReceipt('a.pdf')], [inFixade, z, used, a]);
  assert.deepEqual(unmatchedReceipts, [z, inFixade]);
});

test('checkExpenses ändrar inte indata och är idempotent', () => {
  const input = [rowWithReceipt('kvitto.pdf', '2027-01-01')];
  const snapshot = JSON.parse(JSON.stringify(input));
  const files = [file('kvitto.pdf')];
  const once = check(input, files);
  assert.deepEqual(input, snapshot);
  assert.notEqual(once.rows[0], input[0]);
  assert.deepEqual(input[0].flags, []);
  const twice = check(once.rows, files);
  assert.deepEqual(twice.rows[0].flags, ['future_date']);
});

test('framtida datum ger future_date men räknas', () => {
  const { rows } = check([rowWithReceipt('', '2026-12-06'), rowWithReceipt('', '2026-12-05')], []);
  assert.deepEqual(rows[0].flags, ['no_receipt', 'future_date']);
  assert.deepEqual(rows[1].flags, ['no_receipt']);
  assert.equal(isCounted(rows[0]), true);
});

test('expenseTotals och byCategory räknar bara rader utan fel', () => {
  const mk = (date, amount, category, rate = 25) => one(date, 'A', amount, rate, '', category);
  const rows = [
    mk('2026-12-01', 1250, 'Resor'),
    mk('2026-12-15', 125, 'Programvara'),
    mk('2026-12-20', 250, ''),
    mk('2026-11-30', 500, 'Resor'),
    mk('2026-12-02', 999, 'Resor', 13),       // fel: momssats
    mk('2026-12-03', -125, 'Resor'),          // återbetalning
    mk('2025-12-03', 1000, 'Resor', 0),
    mk('2026-12-04', 100, 'Åtgärder', 25),
    mk('2026-12-04', 100, 'övrigt', 25),
  ];
  assert.deepEqual(expenseTotals(rows, { month: '2026-12' }),
    { inclOre: 125000 + 12500 + 25000 - 12500 + 10000 + 10000, vatOre: 25000 + 2500 + 5000 - 2500 + 2000 + 2000, exOre: 100000 + 10000 + 20000 - 10000 + 8000 + 8000, count: 6 });
  assert.equal(expenseTotals(rows, { year: '2026' }).count, 7);
  assert.equal(expenseTotals(rows, { year: '2025' }).exOre, 100000);
  assert.deepEqual(expenseTotals(rows, { month: '2026-12', category: 'Resor' }),
    { inclOre: 125000 - 12500, vatOre: 25000 - 2500, exOre: 100000 - 10000, count: 2 });
  assert.deepEqual(expenseTotals(rows, { month: '2020-01' }), { inclOre: 0, vatOre: 0, exOre: 0, count: 0 });
  assert.equal(expenseTotals(rows, {}).count, 9 - 1);
  assert.deepEqual(byCategory(rows, { month: '2026-12' }), [
    { category: 'Programvara', exOre: 10000, count: 1 },
    { category: 'Resor', exOre: 90000, count: 2 },
    { category: 'Åtgärder', exOre: 8000, count: 1 },
    { category: 'övrigt', exOre: 8000, count: 1 },
    { category: NO_CATEGORY, exOre: 20000, count: 1 },
  ]);
  assert.equal(inPeriod(rows[0], { month: '2026-12' }), true);
  assert.equal(inPeriod(rows[0], { month: '2026-11' }), false);
  assert.equal(inPeriod(rows[0], { year: '2026', category: 'Resor' }), true);
  assert.equal(inPeriod(rows[0], { category: 'Annat' }), false);
  assert.equal(inPeriod(rows[0], {}), true);
  assert.equal(inPeriod(one('', 'A', 100, 25), { year: '2026' }), false);
});

test('parseDriveId känner igen ark-, mapp- och fillänkar och nakna id', () => {
  assert.equal(parseDriveId('https://docs.google.com/spreadsheets/d/AbC_123-xyzAbC_123-xyz/edit#gid=0'), 'AbC_123-xyzAbC_123-xyz');
  assert.equal(parseDriveId('https://docs.google.com/spreadsheets/u/0/d/AbC_123-xyzAbC_123-xyz/edit'), 'AbC_123-xyzAbC_123-xyz');
  assert.equal(parseDriveId('https://drive.google.com/drive/folders/Fold3r_Id-0123456789?usp=sharing'), 'Fold3r_Id-0123456789');
  assert.equal(parseDriveId('https://drive.google.com/drive/u/0/folders/Fold3r_Id-0123456789'), 'Fold3r_Id-0123456789');
  assert.equal(parseDriveId('https://drive.google.com/file/d/F1le_Id-0123456789/view'), 'F1le_Id-0123456789');
  assert.equal(parseDriveId('https://drive.google.com/open?id=F1le_Id-0123456789'), 'F1le_Id-0123456789');
  assert.equal(parseDriveId('https://drive.google.com/uc?export=view&id=F1le_Id-0123456789'), 'F1le_Id-0123456789');
  assert.equal(parseDriveId('  AbC_123-xyzAbC_123-xyz  '), 'AbC_123-xyzAbC_123-xyz');
  assert.equal(parseDriveId('hej'), null);
  assert.equal(parseDriveId('kvitto.pdf'), null);
  assert.equal(parseDriveId('https://example.com/'), null);
  assert.equal(parseDriveId(''), null);
  assert.equal(parseDriveId(null), null);
  assert.equal(parseDriveId('x'.repeat(201)), null);
});

// ---- Utländska köp ----

const FHEADER = [...HEADER, 'Utländskt köp'];
const foreign = (value, vat = '', amount = 1000, rate = 25) =>
  parseExpenseSheet([FHEADER, ['2026-03-01', 'Programvara Inc', amount, rate, vat, 'Programvara', 'k.pdf', '', value]]).rows[0];

test('utländskt köp inom EU: ingen svensk moms, omvänd moms på beloppet', () => {
  const row = foreign('EU');
  assert.equal(row.foreign, 'eu');
  assert.equal(row.vatOre, 0);
  assert.equal(row.exVatOre, 100000);
  assert.equal(row.amountInclOre, 100000);
  assert.equal(row.reverseVatOre, 25000);
  assert.deepEqual(row.flags, []);
});

test('utländskt köp utanför EU tål blanksteg och skiftläge', () => {
  const row = foreign(' utanför eu ');
  assert.equal(row.foreign, 'non_eu');
  assert.equal(row.reverseVatOre, 25000);
});

test('okänt värde ger invalid_foreign och raden räknas inte', () => {
  const row = foreign('USA');
  assert.ok(row.flags.includes(EXPENSE_FLAG.invalid_foreign));
  assert.equal(FLAG_TEXT.invalid_foreign.severity, 'error');
  assert.equal(FLAG_TEXT.invalid_foreign.message, 'Utländskt köp ska vara EU eller Utanför EU.');
  assert.equal(isCounted(row), false);
  assert.equal(row.foreign, null);
  assert.equal(row.reverseVatOre, 0);
});

test('moms på ett utländskt köp ger varning men räknas som 0', () => {
  const row = foreign('EU', 50);
  assert.ok(row.flags.includes(EXPENSE_FLAG.foreign_has_vat));
  assert.equal(FLAG_TEXT.foreign_has_vat.severity, 'warning');
  assert.equal(FLAG_TEXT.foreign_has_vat.message, 'Utländskt köp ska inte ha svensk moms på kvittot.');
  assert.equal(row.vatOre, 0);
  assert.equal(row.exVatOre, 100000);
  assert.ok(!row.flags.includes(EXPENSE_FLAG.vat_differs));
  assert.ok(!row.flags.includes(EXPENSE_FLAG.vat_too_large));
  assert.ok(isCounted(row));
});

test('utländskt köp: tom moms, 0 och "0" är utan flaggor; text ger invalid_vat', () => {
  for (const vat of ['', 0, '0']) assert.deepEqual(foreign('EU', vat).flags, [], String(vat));
  assert.ok(foreign('EU', 'abc').flags.includes(EXPENSE_FLAG.invalid_vat));
});

test('utländskt köp: momssats 0 ger 0 omvänd moms (och ett fel), återbetalning ger negativ', () => {
  assert.equal(foreign('EU', '', 1000, 0).reverseVatOre, 0);
  const refund = foreign('EU', '', -1000);
  assert.equal(refund.reverseVatOre, -25000);
  assert.equal(refund.exVatOre, -100000);
  assert.equal(foreign('EU', '', '10,01').reverseVatOre, 250);
});

test('utländskt köp kräver momssats', () => {
  assert.ok(foreign('EU', '', 1000, 'x').flags.includes(EXPENSE_FLAG.invalid_vat_rate));
});

test('svensk rad är oförändrad och ark utan kolumnen tolkas som förut', () => {
  const row = one('2026-03-01', 'Leverantör AB', 125, 25, '', 'Programvara', 'k.pdf', '');
  assert.equal(row.foreign, null);
  assert.equal(row.reverseVatOre, 0);
  assert.equal(row.vatOre, 2500);
  assert.equal(row.exVatOre, 10000);
  const withEmpty = parseExpenseSheet([FHEADER, ['2026-03-01', 'Leverantör AB', 125, 25, '', 'P', 'k.pdf', '', '']]).rows[0];
  assert.equal(withEmpty.foreign, null);
  assert.equal(withEmpty.vatOre, 2500);
  assert.ok(!REQUIRED_HEADERS.includes('Utländskt köp'));
});

test('expenseTotals: utländsk rad ger exOre = belopp och vatOre 0', () => {
  const totals = expenseTotals([foreign('EU')], {});
  assert.equal(totals.exOre, 100000);
  assert.equal(totals.vatOre, 0);
  assert.equal(totals.inclOre, 100000);
});

test('värdena constructor och __proto__ är okända utländska köp', () => {
  for (const value of ['constructor', '__proto__', 'toString']) {
    const row = foreign(value);
    assert.ok(row.flags.includes(EXPENSE_FLAG.invalid_foreign), value);
    assert.equal(row.foreign, null, value);
    assert.equal(isCounted(row), false, value);
  }
});

test('utländskt köp med momssats 12, 6 eller 0 är ett fel; 25 går bra', () => {
  for (const rate of [12, 6, 0]) {
    const row = foreign('EU', '', 1000, rate);
    assert.ok(row.flags.includes(EXPENSE_FLAG.foreign_rate), String(rate));
    assert.equal(isCounted(row), false);
  }
  for (const rate of [25]) assert.ok(!foreign('EU', '', 1000, rate).flags.includes(EXPENSE_FLAG.foreign_rate));
  assert.equal(FLAG_TEXT.foreign_rate.severity, 'error');
  assert.equal(FLAG_TEXT.foreign_rate.label, 'Fel momssats');
  assert.equal(FLAG_TEXT.foreign_rate.message,
    'Utländska köp räknas med 25 % moms. Ändra momssatsen eller stäm av med redovisningskonsulten.');
});

test('rubriken Utländskt köp i NFD hittas', () => {
  const nfd = 'Utländskt köp'.normalize('NFD');
  const row = parseExpenseSheet([[...HEADER, nfd], ['2026-03-01', 'X', 1000, 25, '', 'K', 'k.pdf', '', 'EU']]).rows[0];
  assert.equal(row.foreign, 'eu');
});
