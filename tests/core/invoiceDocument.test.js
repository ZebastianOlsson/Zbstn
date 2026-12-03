import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInvoiceDocument } from '../../js/core/invoiceDocument.js';
import { issuedInput, draftInput, creditInput, SETTINGS } from './invoiceFixtures.js';

const headerValue = (doc, label) => doc.header.find(([l]) => l === label)?.[1];
const labels = (pairs) => pairs.map(([label]) => label);
// Beloppen har hårt blanksteg (NBSP) som tusentalsavgränsare.
const nb = (s) => s.replace(/(\d) (?=\d)/g, '$1\u00a0');

test('utfärdad faktura har alla obligatoriska uppgifter', () => {
  const doc = buildInvoiceDocument(issuedInput());
  assert.equal(doc.title, 'Faktura');
  assert.equal(doc.isDraft, false);
  assert.deepEqual(doc.header, [
    ['Fakturanummer', '7'],
    ['Fakturadatum', '2026-12-03'],
    ['Förfallodatum', '2027-01-02'],
    ['Betalningsvillkor', '30 dagar'],
  ]);
  assert.deepEqual(doc.sellerLines, [
    'Exempelbolaget AB',
    'Exempelgatan 1',
    '123 45 Exempelstad',
    'Org.nr: 000000-0000',
    'Säte: Exempelstad',
    'Momsreg.nr: SE000000000001',
    'Godkänd för F-skatt',
    'E-post: info@example.com',
    'Telefon: 000-000 00 00',
  ]);
  assert.deepEqual(doc.buyerLines, [
    'Kund AB',
    'Kundvägen 2',
    '543 21 Kundstad',
    'Org.nr: 000000-0001',
    'Momsreg.nr: SE000000000101',
    'Er referens: Anna Exempel',
  ]);
  assert.equal(doc.periodLine, 'Period: 2026-11-01 – 2026-11-30');
  assert.deepEqual(doc.lines, [
    { description: 'Konsulttjänster november 2026, Kund AB – Löpande', quantity: '7,5 h', unitPrice: nb('1 000,00 kr/h'), amount: nb('7 500,00 kr') },
  ]);
  assert.deepEqual(doc.totals, [
    ['Summa exkl. moms', nb('7 500,00 kr')],
    ['Moms 25 %', nb('1 875,00 kr')],
    ['Att betala', nb('9 375,00 kr')],
  ]);
  assert.deepEqual(doc.paymentLines, [
    'Bank: Exempelbanken',
    'Clearingnummer: 1234, kontonummer: 0000000',
    'Bankgiro: 000-0000',
    'IBAN: SE00 0000 0000 0000 0000 0000, BIC: EXEMSESS',
    'Ange fakturanummer 7 som referens vid betalning.',
  ]);
  assert.equal(doc.note, 'Tack för uppdraget!');
  assert.equal(doc.footer, 'Exempelbolaget AB · Exempelgatan 1 · 123 45 Exempelstad');
  assert.equal(doc.pdfTitle, 'Faktura 7');
  assert.equal(doc.invoiceDate, '2026-12-03');
});

test('beloppen kommer från de sparade heltalen', () => {
  // Medvetet inkonsekventa siffror: dokumentet får aldrig räkna om en utfärdad fakturas summor.
  const input = issuedInput();
  input.invoice = { ...input.invoice, amount_ex_vat_ore: 111, vat_ore: 222, rounding_ore: 0, total_ore: 333 };
  input.lines = [{ ...input.lines[0], amount_ore: 444 }];
  const doc = buildInvoiceDocument(input);
  assert.equal(doc.lines[0].amount, '4,44 kr');
  assert.deepEqual(doc.totals.map(([, v]) => v), ['1,11 kr', '2,22 kr', '3,33 kr']);
});

test('raderna kommer i den ordning de skickas in', () => {
  const input = issuedInput();
  input.lines = [
    { id: 2, project_id: 2, description: 'B-rad', minutes: 60, hourly_rate_ore: 100000, amount_ore: 100000 },
    { id: 1, project_id: 1, description: 'A-rad', minutes: 30, hourly_rate_ore: 100000, amount_ore: 50000 },
  ];
  assert.deepEqual(buildInvoiceDocument(input).lines.map((l) => l.description), ['B-rad', 'A-rad']);
});

test('öresutjämning bara när den inte är noll', () => {
  const without = buildInvoiceDocument(issuedInput());
  assert.ok(!labels(without.totals).includes('Öresutjämning'));

  const input = issuedInput();
  input.invoice = { ...input.invoice, amount_ex_vat_ore: 10010, vat_ore: 2503, rounding_ore: -13, total_ore: 12500 };
  const withRounding = buildInvoiceDocument(input);
  assert.deepEqual(withRounding.totals, [
    ['Summa exkl. moms', '100,10 kr'],
    ['Moms 25 %', '25,03 kr'],
    ['Öresutjämning', '-0,13 kr'],
    ['Att betala', '125,00 kr'],
  ]);
});

test('utfärdad använder ögonblicksbilden', () => {
  const input = issuedInput();
  input.customer = { ...input.customer, name: 'Nytt Namn AB', address: 'Nya gatan 9\n999 99 Nystad', reference: null };
  const doc = buildInvoiceDocument(input);
  assert.equal(doc.buyerLines[0], 'Kund AB');
  assert.equal(doc.buyerLines[1], 'Kundvägen 2');
  assert.ok(doc.buyerLines.includes('Er referens: Anna Exempel'));
  assert.ok(!doc.buyerLines.some((l) => l.includes('Nytt Namn AB')));
});

test('kreditfaktura: titel, hänvisning, inga betalningsrader, ingen specifikation', () => {
  const doc = buildInvoiceDocument(creditInput());
  assert.equal(doc.title, 'Kreditfaktura');
  assert.equal(doc.isDraft, false);
  assert.deepEqual(doc.header, [
    ['Fakturanummer', '8'],
    ['Fakturadatum', '2026-12-10'],
    ['Krediterar faktura nr', '3'],
  ]);
  assert.equal(headerValue(doc, 'Förfallodatum'), undefined);
  assert.equal(headerValue(doc, 'Betalningsvillkor'), undefined);
  assert.deepEqual(doc.paymentLines, []);
  assert.equal(doc.specification, null);
  assert.deepEqual(doc.lines.map((l) => [l.quantity, l.amount]), [['-7,5 h', nb('-7 500,00 kr')]]);
  assert.deepEqual(doc.totals, [
    ['Summa exkl. moms', nb('-7 500,00 kr')],
    ['Moms 25 %', nb('-1 875,00 kr')],
    ['Att återfå', nb('-9 375,00 kr')],
  ]);
  assert.equal(doc.pdfTitle, 'Kreditfaktura 8');
});

test('kreditfaktura tar originalets nummer från fakturaraden när det inte skickas in', () => {
  const input = creditInput();
  delete input.creditsNumber;
  assert.equal(headerValue(buildInvoiceDocument(input), 'Krediterar faktura nr'), '3');
});

test('utkast: dagens datum, förfallodatum och platshållare för numret', () => {
  const doc = buildInvoiceDocument(draftInput());
  assert.equal(doc.isDraft, true);
  assert.deepEqual(doc.header, [
    ['Fakturanummer', 'Sätts vid utfärdande'],
    ['Fakturadatum', '2026-12-03'],
    ['Förfallodatum', '2027-01-17'],
    ['Betalningsvillkor', '45 dagar'],
  ]);
  assert.equal(doc.paymentLines.at(-1), 'Ange fakturanumret som referens vid betalning.');
  assert.equal(doc.buyerLines[0], 'Kund AB');
  assert.ok(doc.buyerLines.includes('Er referens: Bo Exempel'), 'utkastet visar kundens nuvarande uppgifter');
  assert.equal(doc.pdfTitle, 'Faktura (utkast)');
  assert.equal(doc.invoiceDate, '2026-12-03');
});

test('projekt i specifikationen bara med flera projekt', () => {
  const one = buildInvoiceDocument(issuedInput());
  assert.deepEqual(one.specification, [
    { date: '2026-11-02', project: null, hours: '3 h', notes: [{ level: 0, text: 'Planering av projektet' }] },
    { date: '2026-11-03', project: null, hours: '4,5 h', notes: [
      { level: 0, text: 'Möte med beställaren' },
      { level: 1, text: 'Genomgång av krav' },
    ] },
  ]);

  const input = issuedInput();
  input.specification = [
    { date: '2026-11-04', projectName: 'Löpande', minutes: 60, notes: '- Andra' },
    { date: '2026-11-02', projectName: 'Löpande', minutes: 60, notes: '- Första' },
    { date: '2026-11-04', projectName: 'Utveckling', minutes: 90, notes: '- Tredje' },
  ];
  const several = buildInvoiceDocument(input);
  assert.deepEqual(several.specification.map((r) => [r.date, r.project, r.hours, r.notes[0].text]), [
    ['2026-11-02', 'Löpande', '1 h', 'Första'],
    ['2026-11-04', 'Löpande', '1 h', 'Andra'],
    ['2026-11-04', 'Utveckling', '1,5 h', 'Tredje'],
  ]);
});

test('specifikationen är avslagen', () => {
  const input = issuedInput();
  input.invoice = { ...input.invoice, include_specification: false };
  assert.equal(buildInvoiceDocument(input).specification, null);
});

test('bara ifyllda betalsätt', () => {
  const input = issuedInput();
  input.invoice.seller_snapshot = {
    ...SETTINGS, bank_name: null, clearing_number: '1234', account_number: '', iban: 'SE00 0000', bic: null,
  };
  assert.deepEqual(buildInvoiceDocument(input).paymentLines, [
    'Bankgiro: 000-0000',
    'Ange fakturanummer 7 som referens vid betalning.',
  ]);
});

test('tomma uppgifter tas inte med', () => {
  const input = draftInput();
  input.settings = {
    ...SETTINGS, email: '  ', phone: null, f_tax_approved: false, invoice_footer: '', vat_number: null,
  };
  input.customer = { ...input.customer, org_number: null, vat_number: '', reference: null, address: 'Kundvägen 2\n\n543 21 Kundstad\n' };
  input.invoice = { ...input.invoice, note: '   ' };
  const doc = buildInvoiceDocument(input);
  assert.deepEqual(doc.sellerLines, [
    'Exempelbolaget AB', 'Exempelgatan 1', '123 45 Exempelstad', 'Org.nr: 000000-0000', 'Säte: Exempelstad',
  ]);
  assert.deepEqual(doc.buyerLines, ['Kund AB', 'Kundvägen 2', '543 21 Kundstad']);
  assert.equal(doc.note, null);
  assert.equal(doc.footer, null);
});

// Bolagets uppgifter efter att fakturan utfärdats: nytt namn, ingen F-skatt, inget bankgiro och ny sidfot.
const CHANGED_SETTINGS = {
  ...SETTINGS, name: 'Nytt namn AB', f_tax_approved: false, bankgiro: null, invoice_footer: 'Ny sidfot', phone: null,
};

test('utfärdad faktura visar bolagets uppgifter från fakturan, inte de nuvarande', () => {
  const input = issuedInput();
  input.settings = structuredClone(CHANGED_SETTINGS);
  const doc = buildInvoiceDocument(input);
  const expected = buildInvoiceDocument(issuedInput());
  assert.deepEqual(doc.sellerLines, expected.sellerLines);
  assert.ok(doc.sellerLines.includes('Godkänd för F-skatt'));
  assert.deepEqual(doc.paymentLines, expected.paymentLines);
  assert.ok(doc.paymentLines.includes('Bankgiro: 000-0000'));
  assert.equal(doc.footer, SETTINGS.invoice_footer);
});

test('kreditfaktura visar bolagets uppgifter från kreditfakturan', () => {
  const input = creditInput();
  input.invoice.seller_snapshot = { ...SETTINGS, name: 'Exempelbolaget AB (då)' };
  input.settings = structuredClone(CHANGED_SETTINGS);
  const doc = buildInvoiceDocument(input);
  assert.equal(doc.sellerLines[0], 'Exempelbolaget AB (då)');
  assert.ok(doc.sellerLines.includes('Godkänd för F-skatt'));
  assert.equal(doc.footer, SETTINGS.invoice_footer);
});

test('utkast visar bolagets nuvarande uppgifter', () => {
  const input = draftInput();
  input.invoice.seller_snapshot = structuredClone(SETTINGS); // finns aldrig på ett utkast, men används inte
  input.settings = structuredClone(CHANGED_SETTINGS);
  const doc = buildInvoiceDocument(input);
  assert.equal(doc.sellerLines[0], 'Nytt namn AB');
  assert.ok(!doc.sellerLines.includes('Godkänd för F-skatt'));
  assert.ok(!doc.paymentLines.some((line) => line.startsWith('Bankgiro')));
  assert.equal(doc.footer, 'Ny sidfot');
});

test('utfärdad faktura utan sparade bolagsuppgifter visar de nuvarande', () => {
  // Fakturor som utfärdades innan uppgifterna sparades på fakturan.
  const input = issuedInput();
  input.invoice.seller_snapshot = null;
  input.settings = structuredClone(CHANGED_SETTINGS);
  const doc = buildInvoiceDocument(input);
  assert.equal(doc.sellerLines[0], 'Nytt namn AB');
  assert.equal(doc.footer, 'Ny sidfot');
});
