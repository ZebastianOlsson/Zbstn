import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterInvoices, pdfFileName, pdfPath, ensurePdf, documentInput, previewTotals, readinessLinks,
} from '../../js/invoiceData.js';
import { ApiError } from '../../js/api.js';

const TODAY = '2026-12-03';

const row = (id, fields) => ({
  id, customer_id: 1, number: null, status: 'draft', due_date: null, is_credit_note: false, is_credited: false,
  original_paid: false, refunded_date: null, ...fields,
});

const ROWS = [
  row(1, {}),
  row(2, { number: 7, status: 'issued', due_date: '2026-12-31' }),
  row(3, { number: 6, status: 'issued', due_date: '2026-12-02', customer_id: 2 }),
  row(4, { number: 5, status: 'paid', due_date: '2026-11-30' }),
  row(5, { number: 4, status: 'paid', is_credited: true }),
  row(6, { number: 8, status: 'issued', is_credit_note: true, original_paid: true }),
  row(7, { number: 3, status: 'issued', is_credit_note: true }),
  row(8, { number: 2, status: 'issued', is_credit_note: true, original_paid: true, refunded_date: '2026-12-01' }),
];
const ids = (rows) => rows.map((r) => r.id);

test('filterInvoices obetalda tar med förfallna', () => {
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'unpaid' }, TODAY)), [2, 3]);
  // Förfallodagen själv är inte förfallen.
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'unpaid' }, '2026-12-02')), [2, 3]);
});

test('filterInvoices: utkast, betalda, kredit och alla', () => {
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'all' }, TODAY)), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'draft' }, TODAY)), [1]);
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'paid' }, TODAY)), [4]);
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'credit' }, TODAY)), [5, 6, 7, 8]);
});

test('filterInvoices filtrerar på kund, med id som text eller tal', () => {
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'all', customerId: 2 }, TODAY)), [3]);
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'unpaid', customerId: '1' }, TODAY)), [2]);
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'all', customerId: '' }, TODAY)).length, 8);
  assert.deepEqual(ids(filterInvoices(ROWS, { status: 'all', customerId: null }, TODAY)).length, 8);
});

test('filterInvoices revenuePeriod: år och månad, utkast utesluts, kreditfakturor ingår, status och kund ignoreras', () => {
  const rows = [
    row(1, { invoice_date: '2026-11-10' }), // utkast med datum: ingen intäkt
    row(2, { number: 7, status: 'issued', invoice_date: '2026-11-03', due_date: '2026-11-04', customer_id: 2 }), // förfallen
    row(3, { number: 6, status: 'paid', invoice_date: '2026-11-30', is_credited: true }),
    row(4, { number: 8, status: 'issued', invoice_date: '2026-11-15', is_credit_note: true }),
    row(5, { number: 5, status: 'paid', invoice_date: '2026-10-31' }),
    row(6, { number: 4, status: 'paid', invoice_date: '2025-11-20' }),
    row(7, { number: 9, status: 'issued', invoice_date: null }),
  ];
  assert.deepEqual(ids(filterInvoices(rows, { revenuePeriod: '2026-11' }, TODAY)), [2, 3, 4]);
  assert.deepEqual(ids(filterInvoices(rows, { revenuePeriod: '2026' }, TODAY)), [2, 3, 4, 5]);
  // Status och kund gäller inte medan intäktsfiltret är aktivt.
  assert.deepEqual(ids(filterInvoices(rows, { revenuePeriod: '2026-11', status: 'draft', customerId: 2 }, TODAY)), [2, 3, 4]);
  // Tomt eller null: vanligt urval.
  assert.deepEqual(ids(filterInvoices(rows, { revenuePeriod: '', status: 'draft' }, TODAY)), [1]);
  assert.deepEqual(ids(filterInvoices(rows, { revenuePeriod: null, status: 'all' }, TODAY)).length, 7);
});

test('pdfFileName och pdfPath', () => {
  assert.equal(pdfFileName({ id: 11, number: 7, status: 'issued', is_credit_note: false }), 'Faktura-7.pdf');
  assert.equal(pdfFileName({ id: 12, number: 8, status: 'issued', is_credit_note: true }), 'Kreditfaktura-8.pdf');
  assert.equal(pdfFileName({ id: 12, number: null, status: 'draft', is_credit_note: false }), 'Utkast-12.pdf');
  assert.equal(pdfPath('user-1', { id: 11, number: 7, status: 'paid' }), 'user-1/faktura-7.pdf');
  assert.equal(pdfPath('user-1', { id: 12, number: 8, status: 'issued', is_credit_note: true }), 'user-1/faktura-8.pdf');
});

test('previewTotals räknar som databasen: en rad per projekt, avrundad efter summan', () => {
  // 1 minut à 1 000 kr/h är 16,666… kr. Två poster i samma projekt blir 33,33 kr, inte 2 × 16,67 kr.
  const entries = [
    { projectId: 10, minutes: 1, rateOre: 100000 },
    { projectId: 10, minutes: 1, rateOre: 100000 },
    { projectId: 11, minutes: 450, rateOre: 120000 },
  ];
  assert.deepEqual(previewTotals(entries), { exVat: 903333, vat: 225833, rounding: 34, total: 1129200 });
  assert.deepEqual(previewTotals([]), { exVat: 0, vat: 0, rounding: 0, total: 0 });
});

test('readinessLinks: bolagets uppgifter länkar till Inställningar och kundens till Kunder', () => {
  assert.deepEqual(readinessLinks(['bolagets namn', 'F-skatt', 'kundens adress']), [
    { text: 'bolagets namn', href: '#/installningar', link: 'Inställningar' },
    { text: 'F-skatt', href: '#/installningar', link: 'Inställningar' },
    { text: 'kundens adress', href: '#/kunder', link: 'Kunder' },
  ]);
});

// ---- Låtsad api för dokumentet och PDF:en ----

const SETTINGS = { name: 'Exempelbolaget AB', address: 'Exempelgatan 1\n123 45 Exempelstad', f_tax_approved: true };
const SNAPSHOT = { name: 'Kund AB', address: 'Exempelgatan 1\n123 45 Exempelstad' };
const ISSUED = {
  id: 11, customer_id: 1, number: 7, status: 'issued', period_from: '2026-11-01', period_to: '2026-11-30',
  invoice_date: '2026-12-03', due_date: '2027-01-02', vat_rate_percent: 25, amount_ex_vat_ore: 750000,
  vat_ore: 187500, rounding_ore: 0, total_ore: 937500, include_specification: true, note: null, pdf_path: null,
  customer_snapshot: SNAPSHOT, customer_name: 'Kund AB', is_credit_note: false, is_credited: false, credits_number: null,
};
const LINES = [{ id: 21, description: 'Konsulttjänster november 2026, Kund AB – Löpande', minutes: 450, hourly_rate_ore: 100000, amount_ore: 750000 }];
const SPEC = [{ id: 31, date: '2026-11-02', project_name: 'Löpande', minutes: 450, notes: '- Planering' }];

function fakeApi({ invoice = ISSUED, upload = { alreadyExists: false }, failUpload = false } = {}) {
  const calls = [];
  const tables = {
    invoice_list: [invoice],
    invoice_lines: LINES,
    invoice_specification: SPEC,
    company_settings: [SETTINGS],
    customers: [{ id: 1, name: 'Kund AB', address: 'Exempelgatan 1', payment_terms_days: 30 }],
    time_entries: [{ id: 41, date: '2026-11-04', minutes: 60, notes: '- Möte', project_id: 10, projects: { name: 'Löpande' } }],
  };
  const read = (table, query) => {
    calls.push(['select', table, query]);
    return Promise.resolve(structuredClone(tables[table] ?? []));
  };
  return {
    calls,
    session: () => ({ userId: 'user-1' }),
    select: read,
    selectAll: read,
    upload: async (...args) => {
      calls.push(['upload', ...args]);
      if (failUpload) throw new ApiError('Något gick fel. Försök igen.');
      return upload;
    },
    rpc: async (...args) => {
      calls.push(['rpc', ...args]);
      return null;
    },
  };
}

test('documentInput läser raderna i id-ordning och specifikationen på datum och id', async () => {
  const api = fakeApi();
  const input = await documentInput(api, 11, TODAY);
  const queries = api.calls.map(([, table, query]) => `${table}?${query}`);
  assert.ok(queries.includes('invoice_list?select=*&id=eq.11'), queries.join('\n'));
  assert.ok(queries.includes('invoice_lines?select=*&invoice_id=eq.11&order=id.asc'), queries.join('\n'));
  assert.ok(queries.includes('invoice_specification?select=*&invoice_id=eq.11&order=date.asc,id.asc'), queries.join('\n'));
  assert.equal(input.invoice.number, 7);
  assert.deepEqual(input.lines, LINES);
  assert.deepEqual(input.specification, [{ id: 31, date: '2026-11-02', projectName: 'Löpande', minutes: 450, notes: '- Planering' }]);
  assert.deepEqual(input.settings, SETTINGS);
  assert.deepEqual(input.customer, SNAPSHOT);
});

test('documentInput för ett utkast läser tidposterna och kunden', async () => {
  const api = fakeApi({ invoice: { ...ISSUED, id: 12, number: null, status: 'draft', customer_snapshot: null } });
  const input = await documentInput(api, 12, TODAY);
  const queries = api.calls.map(([, table, query]) => `${table}?${query}`);
  assert.ok(queries.includes('time_entries?select=id,date,minutes,notes,project_id,projects(name)&invoice_id=eq.12&order=date.asc,id.asc'),
    queries.join('\n'));
  assert.ok(queries.includes('customers?select=*&id=eq.1'), queries.join('\n'));
  assert.deepEqual(input.specification, [{ id: 41, date: '2026-11-04', projectName: 'Löpande', minutes: 60, notes: '- Möte', projectId: 10 }]);
  assert.equal(input.customer.payment_terms_days, 30);
  assert.equal(input.today, TODAY);
});

test('documentInput: fakturan som inte finns ger ett svenskt fel', async () => {
  const api = fakeApi();
  api.select = async () => [];
  await assert.rejects(documentInput(api, 99, TODAY), { message: 'Fakturan finns inte.' });
});

test('ensurePdf kopplar filen även när den redan finns', async () => {
  const api = fakeApi({ upload: { alreadyExists: true } });
  const bytes = new Uint8Array([37, 80, 68, 70]);
  const docs = [];
  // Den inskickade raden är gammal: ensurePdf läser allt på nytt.
  const path = await ensurePdf(api, { id: 11, number: 7, status: 'issued', note: 'gammal' }, async (doc) => {
    docs.push(doc);
    return bytes;
  });
  assert.equal(path, 'user-1/faktura-7.pdf');
  assert.equal(docs.length, 1);
  assert.equal(docs[0].pdfTitle, 'Faktura 7');
  assert.equal(docs[0].note, null);
  assert.equal(docs[0].lines[0].amount, '7\u00a0500,00 kr');
  const writes = api.calls.filter(([kind]) => kind !== 'select');
  assert.deepEqual(writes, [
    ['upload', 'fakturor', 'user-1/faktura-7.pdf', bytes, 'application/pdf'],
    ['rpc', 'set_invoice_pdf', { p_invoice_id: 11, p_path: 'user-1/faktura-7.pdf' }],
  ]);
});

test('ensurePdf: misslyckad uppladdning kopplar ingenting', async () => {
  const api = fakeApi({ failUpload: true });
  await assert.rejects(ensurePdf(api, { id: 11 }, async () => new Uint8Array([1])), { message: 'Något gick fel. Försök igen.' });
  assert.deepEqual(api.calls.filter(([kind]) => kind === 'rpc'), []);
});

test('ensurePdf: fakturan har redan en PDF, så inget skapas', async () => {
  const api = fakeApi({ invoice: { ...ISSUED, pdf_path: 'user-1/faktura-7.pdf' } });
  let rendered = false;
  const path = await ensurePdf(api, { id: 11 }, async () => { rendered = true; return new Uint8Array([1]); });
  assert.equal(path, 'user-1/faktura-7.pdf');
  assert.equal(rendered, false);
  assert.deepEqual(api.calls.filter(([kind]) => kind !== 'select'), []);
});

test('ensurePdf vägrar ett utkast', async () => {
  const api = fakeApi({ invoice: { ...ISSUED, number: null, status: 'draft' } });
  await assert.rejects(ensurePdf(api, { id: 11 }, async () => new Uint8Array([1])));
  assert.deepEqual(api.calls.filter(([kind]) => kind !== 'select'), []);
});
