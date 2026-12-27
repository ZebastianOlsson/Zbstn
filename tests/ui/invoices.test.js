import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp, TEST_SESSION } from './harness.js';
import { FAKE_GOOGLE_TOKEN } from './google.js';
import { lineAmount, invoiceTotals } from '../../js/core/invoice.js';
import { dashboardCards } from '../../js/core/dashboard.js';
import { formatKronor } from '../../js/core/format.js';
import { resultByMonth } from '../../js/core/result.js';

const NOW = '2026-12-03T10:00:00Z';
const USER = TEST_SESSION.userId;
const ISSUE_QUESTION = 'Utfärda faktura med fakturadatum 2026-12-03 och förfallodatum 2027-01-02? Numret sätts och fakturan kan inte ändras efteråt.';
const FUTURE_DATE = 'Fakturadatumet kan inte vara senare än idag.';
const PDF_FAILED = 'Fakturan är utfärdad, men PDF:en kunde inte sparas.';

const SETTINGS = {
  name: 'Exempelbolaget AB', org_number: '000000-0000', vat_number: 'SE000000000001',
  address: 'Exempelgatan 1\n123 45 Exempelstad', seat: 'Exempelstad', f_tax_approved: true,
  bank_name: 'Exempelbanken', clearing_number: '1234', account_number: '0000000', bankgiro: '000-0000',
  next_invoice_number: 7,
};
const KUND = {
  id: 1, name: 'Kund AB', hourly_rate_ore: 100000, payment_terms_days: 30, is_active: true,
  address: 'Exempelgatan 1\n123 45 Exempelstad', org_number: '000000-0000', vat_number: null, reference: null,
};
const EXEMPEL = { ...KUND, id: 2, name: 'Exempelbolaget AB', hourly_rate_ore: 120000 };
const LOPANDE = { id: 10, customer_id: 1, name: 'Löpande', hourly_rate_ore: null, is_active: true };
const FORSTUDIE = { id: 11, customer_id: 1, name: 'Förstudie', hourly_rate_ore: 150000, is_active: true };
const EX_LOPANDE = { id: 20, customer_id: 2, name: 'Löpande', hourly_rate_ore: null, is_active: true };

const entry = (id, date, minutes, notes, project_id = 10, invoice_id = null) => ({ id, date, minutes, notes, project_id, invoice_id });

const zb400 = (message) => ({ status: 400, json: { code: 'ZB400', message, details: null, hint: null } });

/**
 * En låtsad databas för fakturorna med samma regler som supabase/02_fakturering.sql i det som sidorna använder:
 * utkastets rader byggs om från tiden (en rad per projekt), utfärdande sätter nummer och fryser specifikationen,
 * kreditering skapar en kreditfaktura med negativa rader och frigör tiden.
 * hooks.rpc[name](req, db) och hooks.upload(req, db) kan ge ett eget svar (eller kasta för nätfel).
 */
function fakeDb({ entries = [], invoices = [], missing = [], hooks = {}, customers = [KUND, EXEMPEL], driveFolder = null, driveTable = true } = {}) {
  const db = {
    driveFiles: [],
    customers: customers.map((c) => ({ ...c })), projects: [LOPANDE, FORSTUDIE, EX_LOPANDE],
    entries: entries.map((e) => ({ ...e })), invoices: [], lines: [], spec: [], storage: new Map(),
    settings: { ...SETTINGS, ...(driveFolder ? { invoices_folder_id: driveFolder } : {}) }, missing, nextId: 100, rpcCalls: [],
  };
  const customer = (id) => db.customers.find((c) => c.id === id);
  const project = (id) => db.projects.find((p) => p.id === id);
  const invoice = (id) => db.invoices.find((i) => i.id === id);

  function rebuild(inv) {
    db.lines = db.lines.filter((l) => l.invoice_id !== inv.id);
    const byProject = new Map();
    for (const e of db.entries.filter((x) => x.invoice_id === inv.id)) byProject.set(e.project_id, (byProject.get(e.project_id) ?? 0) + e.minutes);
    const c = customer(inv.customer_id);
    const period = inv.period_from === '2026-11-01' && inv.period_to === '2026-11-30' ? 'november 2026' : `${inv.period_from} – ${inv.period_to}`;
    const groups = [...byProject].map(([pid, minutes]) => ({ p: project(pid), minutes })).sort((a, b) => a.p.name.localeCompare(b.p.name));
    for (const { p, minutes } of groups) {
      const rate = p.hourly_rate_ore ?? c.hourly_rate_ore;
      db.lines.push({ id: db.nextId++, invoice_id: inv.id, project_id: p.id, description: `Konsulttjänster ${period}, ${c.name} – ${p.name}`,
        minutes, hourly_rate_ore: rate, amount_ore: lineAmount(minutes, rate) });
    }
    setTotals(inv);
  }
  function setTotals(inv) {
    const t = invoiceTotals(db.lines.filter((l) => l.invoice_id === inv.id).map((l) => l.amount_ore));
    Object.assign(inv, { amount_ex_vat_ore: t.exVat, vat_ore: t.vat, rounding_ore: t.rounding, total_ore: t.total });
  }
  function addInvoice(fields) {
    const inv = {
      id: db.nextId++, customer_id: 1, number: null, period_from: '2026-11-01', period_to: '2026-11-30', invoice_date: null,
      due_date: null, status: 'draft', paid_date: null, refunded_date: null, vat_rate_percent: 25, amount_ex_vat_ore: 0,
      vat_ore: 0, rounding_ore: 0, total_ore: 0, credits_invoice_id: null, include_specification: true, note: null,
      pdf_path: null, customer_snapshot: null, ...fields,
    };
    db.invoices.push(inv);
    return inv;
  }
  function issue(inv, invoiceDate, due) {
    db.spec.push(...db.entries.filter((e) => e.invoice_id === inv.id)
      .map((e) => ({ id: db.nextId++, invoice_id: inv.id, time_entry_id: e.id, date: e.date, project_name: project(e.project_id).name, minutes: e.minutes, notes: e.notes })));
    const c = customer(inv.customer_id);
    Object.assign(inv, { status: 'issued', number: db.settings.next_invoice_number++, invoice_date: invoiceDate, due_date: due,
      customer_snapshot: { name: c.name, address: c.address, org_number: c.org_number, vat_number: c.vat_number, reference: c.reference } });
  }
  db.addInvoice = addInvoice;
  db.issue = issue;
  db.rebuild = rebuild;

  // Fakturor som testet vill ha från början: { entries: [id…], status, number, … }.
  for (const { entryIds = [], issued, paid, ...fields } of invoices) {
    const inv = addInvoice(fields);
    for (const e of db.entries) if (entryIds.includes(e.id)) e.invoice_id = inv.id;
    rebuild(inv);
    if (issued) issue(inv, issued.invoice_date, issued.due_date);
    if (paid) Object.assign(inv, { status: 'paid', paid_date: paid });
  }

  const listRow = (i) => {
    const credit = db.invoices.find((x) => x.credits_invoice_id === i.id);
    const original = invoice(i.credits_invoice_id);
    return {
      ...i, owner_id: USER, customer_name: customer(i.customer_id).name, is_credit_note: i.credits_invoice_id != null,
      is_credited: Boolean(credit), credited_by_id: credit?.id ?? null, credited_by_number: credit?.number ?? null,
      credits_number: original?.number ?? null, original_paid: original?.status === 'paid',
    };
  };
  const entryApi = (e) => {
    const p = project(e.project_id);
    const inv = invoice(e.invoice_id);
    return { ...e, projects: { name: p.name, customer_id: p.customer_id, customers: { name: customer(p.customer_id).name } },
      invoices: inv ? { number: inv.number, status: inv.status } : null };
  };
  const params = (path) => [...new URLSearchParams(path.split('?')[1] ?? '')];
  /** Filtren som vyerna använder: eq, gte, lte, in och is.null. */
  function where(rows, path) {
    for (const [key, value] of params(path)) {
      if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
      const dot = value.indexOf('.');
      const [op, arg] = [value.slice(0, dot), value.slice(dot + 1)];
      rows = rows.filter((r) => {
        const v = r[key] == null ? null : String(r[key]);
        if (op === 'eq') return v === arg;
        if (op === 'neq') return v !== arg;
        if (op === 'gte') return v >= arg;
        if (op === 'lte') return v <= arg;
        if (op === 'in') return arg.slice(1, -1).split(',').includes(v);
        if (op === 'is') return arg === 'null' ? v === null : true;
        throw new Error(`okänt filter ${key}=${value}`);
      });
    }
    return rows;
  }
  const byDateId = (a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1);
  const page = (rows, path) => (/offset=([1-9])/.test(path) ? [] : rows);

  const rpcs = {
    create_draft: ({ p_customer_id, p_from, p_to, p_entry_ids }) => {
      if (p_entry_ids.length === 0) return zb400('Välj minst en tidpost.');
      const inv = addInvoice({ customer_id: p_customer_id, period_from: p_from, period_to: p_to });
      for (const e of db.entries) if (p_entry_ids.includes(e.id)) e.invoice_id = inv.id;
      rebuild(inv);
      return { json: inv.id };
    },
    set_draft_entries: ({ p_invoice_id, p_add, p_remove }) => {
      const inv = invoice(p_invoice_id);
      if (inv.status !== 'draft') return zb400('Fakturan är utfärdad och kan inte ändras.');
      for (const e of db.entries) {
        if (p_remove.includes(e.id) && e.invoice_id === inv.id) e.invoice_id = null;
        if (p_add.includes(e.id) && e.invoice_id == null) e.invoice_id = inv.id;
      }
      rebuild(inv);
      return { json: null };
    },
    update_draft: ({ p_invoice_id, p_from, p_to, p_include_specification, p_note }) => {
      const inv = invoice(p_invoice_id);
      Object.assign(inv, { period_from: p_from, period_to: p_to, include_specification: p_include_specification, note: p_note?.trim() || null });
      for (const e of db.entries) if (e.invoice_id === inv.id && (e.date < p_from || e.date > p_to)) e.invoice_id = null;
      rebuild(inv);
      return { json: null };
    },
    delete_draft: ({ p_invoice_id }) => {
      for (const e of db.entries) if (e.invoice_id === p_invoice_id) e.invoice_id = null;
      db.invoices = db.invoices.filter((i) => i.id !== p_invoice_id);
      db.lines = db.lines.filter((l) => l.invoice_id !== p_invoice_id);
      return { json: null };
    },
    invoice_readiness: () => ({ json: db.missing }),
    issue_invoice: ({ p_invoice_id, p_invoice_date, p_due_date }) => {
      const inv = invoice(p_invoice_id);
      if (inv.status !== 'draft') return zb400('Fakturan är redan utfärdad.');
      if (db.missing.length > 0) return zb400(`Fyll i följande innan fakturan kan utfärdas: ${db.missing.join(', ')}.`);
      issue(inv, p_invoice_date, p_due_date);
      return { json: inv.number };
    },
    set_invoice_pdf: ({ p_invoice_id, p_path }) => {
      const inv = invoice(p_invoice_id);
      if (inv.pdf_path && inv.pdf_path !== p_path) return zb400('PDF:en är redan sparad.');
      inv.pdf_path = p_path;
      return { json: null };
    },
    mark_paid: ({ p_invoice_id, p_paid_date }) => {
      Object.assign(invoice(p_invoice_id), { status: 'paid', paid_date: p_paid_date });
      return { json: null };
    },
    unmark_paid: ({ p_invoice_id }) => {
      Object.assign(invoice(p_invoice_id), { status: 'issued', paid_date: null });
      return { json: null };
    },
    credit_invoice: ({ p_invoice_id, p_invoice_date }) => {
      const orig = invoice(p_invoice_id);
      const credit = addInvoice({ customer_id: orig.customer_id, period_from: orig.period_from, period_to: orig.period_to,
        credits_invoice_id: orig.id, include_specification: false, customer_snapshot: orig.customer_snapshot });
      for (const l of db.lines.filter((x) => x.invoice_id === orig.id)) {
        db.lines.push({ ...l, id: db.nextId++, invoice_id: credit.id, minutes: -l.minutes, amount_ore: lineAmount(-l.minutes, l.hourly_rate_ore) });
      }
      setTotals(credit);
      Object.assign(credit, { status: 'issued', number: db.settings.next_invoice_number++, invoice_date: p_invoice_date });
      for (const e of db.entries) if (e.invoice_id === orig.id) e.invoice_id = null;
      return { json: credit.id };
    },
    mark_refunded: ({ p_credit_id, p_date }) => {
      invoice(p_credit_id).refunded_date = p_date;
      return { json: null };
    },
    unmark_refunded: ({ p_credit_id }) => {
      invoice(p_credit_id).refunded_date = null;
      return { json: null };
    },
  };

  const routes = [
    { path: /^\/rest\/v1\/customers\?/, reply: (req) => ({ json: where(db.customers, req.path) }) },
    { path: /^\/rest\/v1\/projects\?/, reply: (req) => ({ json: where(db.projects, req.path) }) },
    { path: /^\/rest\/v1\/company_settings\?/, reply: () => ({ json: [db.settings] }) },
    {
      path: /^\/rest\/v1\/time_entries\?/,
      reply: (req) => {
        const desc = /order=date\.desc/.test(req.path);
        const rows = where(db.entries, req.path).sort(byDateId);
        return { json: page(desc ? rows.reverse() : rows, req.path).map(entryApi) };
      },
    },
    {
      path: /^\/rest\/v1\/invoice_list\?/,
      reply: (req) => {
        const rows = where(db.invoices.map(listRow), req.path);
        // order=number (stigande) används av synken; annars som listan: utkast först, sedan nummer fallande.
        if (/[?&]order=number(\.asc)?(&|$)/.test(req.path)) rows.sort((a, b) => a.number - b.number);
        else rows.sort((a, b) => (b.number == null) - (a.number == null) || (b.number ?? 0) - (a.number ?? 0) || b.id - a.id);
        return { json: page(rows, req.path) };
      },
    },
    {
      path: /^\/rest\/v1\/invoices\?/,
      // Som i databasen: tabellen invoices har ingen kolumn is_credit_note (den finns bara i vyn invoice_list).
      reply: (req) => (/[?&]select=[^&]*is_credit_note/.test(req.path)
        ? { status: 400, json: { code: '42703', message: 'column invoices.is_credit_note does not exist' } }
        : { json: where(db.invoices, req.path).sort((a, b) => a.number - b.number) }),
    },
    {
      path: /^\/rest\/v1\/invoice_drive_files\?/,
      reply: () => (driveTable ? { json: db.driveFiles } : { status: 404, json: { code: '42P01', message: 'relation does not exist' } }),
    },
    {
      method: 'POST', path: /^\/rest\/v1\/invoice_drive_files/,
      reply: (req) => {
        db.driveFiles.push(req.body);
        return { status: 201 };
      },
    },
    { path: /^\/rest\/v1\/invoice_lines\?/, reply: (req) => ({ json: page(where(db.lines, req.path).sort((a, b) => a.id - b.id), req.path) }) },
    { path: /^\/rest\/v1\/invoice_specification\?/, reply: (req) => ({ json: page(where(db.spec, req.path).sort(byDateId), req.path) }) },
    {
      method: 'POST', path: /^\/rest\/v1\/rpc\//,
      reply: async (req) => {
        const name = req.path.split('/').pop();
        db.rpcCalls.push({ name, body: req.body });
        const custom = await hooks.rpc?.[name]?.(req, db);
        if (custom) return custom;
        return rpcs[name](req.body);
      },
    },
    {
      method: 'POST', path: /^\/storage\/v1\/object\/sign\//,
      reply: (req) => ({ json: { signedURL: `${req.path.replace('/storage/v1', '')}?token=signerad` } }),
    },
    {
      method: 'POST', path: /^\/storage\/v1\/object\/fakturor\//,
      reply: async (req) => {
        const custom = await hooks.upload?.(req, db);
        if (custom) return custom;
        const key = decodeURIComponent(req.path.replace('/storage/v1/object/fakturor/', ''));
        if (db.storage.has(key)) return { status: 400, json: { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' } };
        db.storage.set(key, req.bytes);
        return { json: { Key: `fakturor/${key}` } };
      },
    },
    {
      path: /^\/storage\/v1\/object\/sign\/fakturor\//,
      reply: () => ({ json: { pdf: 'innehåll' } }),
    },
  ];
  return { db, routes };
}

async function open(t, { hash, ready, google, ...options } = {}) {
  const fake = fakeDb(options);
  const app = await openApp({ hash, now: NOW, routes: fake.routes, google });
  t.after(app.close);
  if (ready) await app.page.locator(ready).waitFor();
  return { ...app, db: fake.db };
}

const NOVEMBER = [
  entry(1, '2026-11-02', 450, '- Planering av projektet'),
  entry(2, '2026-11-03', 270, '- Möte med beställaren\n  - Genomgång av krav'),
  entry(3, '2026-11-20', 90, '- Förstudie', 11),
  entry(4, '2026-12-01', 60, '- December'),
  entry(5, '2026-11-05', 120, '- Annan kund', 20),
];

const rpcNames = (app) => app.db.rpcCalls.map((c) => c.name);
/** Anropen som ändrar något: invoice_readiness och signerade adresser bara läser. */
const changes = (app) => app.db.rpcCalls.filter((c) => c.name !== 'invoice_readiness');
const writes = (app) => app.requests.filter((r) => r.method !== 'GET' && !/\/object\/sign\/|\/rpc\/invoice_readiness$/.test(r.path));

async function waitUntil(fn, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (fn()) return;
  }
  throw new Error('Väntade förgäves');
}

/** Tabellens rader som text per cell, med blanksteg (även hårda) som vanliga mellanslag. */
function cells(locator) {
  return locator.evaluateAll((rows) => rows.map((r) => [...r.cells].map((c) => c.textContent.replace(/\s+/g, ' ').trim())));
}
const listRows = (page) => cells(page.locator('.zb-invoices__table tbody tr'));

/** Väntar tills summan att betala är amount (skrivet med vanliga mellanslag). */
function totalsShow(page, amount) {
  const pattern = new RegExp(`^${amount.replace(/ /g, '\\s')}$`);
  return page.locator('.zb-invoice__totals tr', { hasText: 'Att betala' }).locator('td').getByText(pattern).waitFor();
}

// ---- Listan ----

test('listan visar fakturorna med status, belopp och förfallna markerade', async (t) => {
  const app = await open(t, {
    hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]', entries: NOVEMBER,
    invoices: [
      { entryIds: [1], issued: { invoice_date: '2026-11-01', due_date: '2026-12-01' } },
      { entryIds: [2], issued: { invoice_date: '2026-11-15', due_date: '2026-12-15' } },
      { entryIds: [3] },
    ],
  });
  const { page } = app;
  assert.deepEqual(await page.locator('.zb-invoices__table thead th').allTextContents(),
    ['Nr', 'Kund', 'Period', 'Fakturadatum', 'Förfallodatum', 'Belopp inkl. moms', 'Status']);
  assert.deepEqual(await listRows(page), [
    ['Utkast', 'Kund AB', 'november 2026', '', '', '2 813,00 kr', 'Utkast'],
    ['8', 'Kund AB', 'november 2026', '2026-11-15', '2026-12-15', '5 625,00 kr', 'Utfärdad'],
    ['7', 'Kund AB', 'november 2026', '2026-11-01', '2026-12-01', '9 375,00 kr', 'Förfallen'],
  ]);
  assert.equal(await page.locator('.zb-invoices__status--overdue').count(), 1);
  assert.equal(await page.getByRole('link', { name: '7', exact: true }).getAttribute('href'), `#/fakturor/${app.db.invoices[0].id}`);
  assert.equal(await page.getByRole('link', { name: 'Ny faktura' }).getAttribute('href'), '#/fakturor/ny');
  const nav = page.getByRole('navigation');
  assert.deepEqual(await nav.locator('.zb-nav__link').allTextContents(), ['Översikt', 'Tidslinje', 'Tid', 'Import', 'Fakturor', 'Kostnader', 'Moms', 'Underlag', 'Kunder', 'Inställningar']);
  assert.equal(await nav.getByRole('link', { name: 'Fakturor' }).getAttribute('aria-current'), 'page');
  assert.deepEqual(app.errors, []);
});

test('listan filtrerar på status och kund i adressen', async (t) => {
  const app = await open(t, {
    hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]', entries: NOVEMBER,
    invoices: [
      { entryIds: [1], issued: { invoice_date: '2026-11-01', due_date: '2026-12-01' } },
      { entryIds: [2], issued: { invoice_date: '2026-11-15', due_date: '2026-12-15' }, paid: '2026-11-20' },
      { entryIds: [5], customer_id: 2 },
    ],
  });
  const { page } = app;
  // Varje val ritar om sidan; data-filter visar vilket urval den nya sidan ritades för.
  const shown = (filter) => page.locator(`.zb-invoices[data-state="ready"][data-filter="${filter}"]`).waitFor();
  await page.getByLabel('Status').selectOption('unpaid');
  await shown('unpaid|');
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor?status=unpaid');
  assert.deepEqual((await listRows(page)).map((r) => r[0]), ['7']);
  await page.getByLabel('Status').selectOption('all');
  await shown('all|');
  await page.getByLabel('Kund').selectOption('2');
  await shown('all|2');
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor?kund=2');
  assert.deepEqual((await listRows(page)).map((r) => r[1]), ['Exempelbolaget AB']);
  await page.getByLabel('Status').selectOption('paid');
  await shown('paid|2');
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor?status=paid&kund=2');
  await page.getByText('Inga fakturor med det urvalet.').waitFor();
  assert.deepEqual(app.errors, []);
});

test('listan får plats i 1280 px med lång kund och hela statusen synlig', async (t) => {
  const LONG = { ...KUND, name: 'Exempelbolaget Konsult och Rådgivning i Exempelstad AB' };
  const september = [entry(30, '2026-09-10', 450, '- September'), entry(31, '2026-09-20', 450, '- September')];
  const app = await open(t, {
    hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]', entries: [...september, ...NOVEMBER],
    customers: [LONG, EXEMPEL],
    invoices: [
      { entryIds: [30], period_from: '2026-09-01', period_to: '2026-09-30', issued: { invoice_date: '2026-10-01', due_date: '2026-10-31' } },
      { entryIds: [31], period_from: '2026-09-01', period_to: '2026-09-30', issued: { invoice_date: '2026-11-15', due_date: '2026-12-15' } },
      { entryIds: [1] },
    ],
  });
  const { page } = app;
  assert.deepEqual(page.viewportSize(), { width: 1280, height: 800 });
  const wrap = page.locator('.zb-invoices__tablewrap');
  const size = await wrap.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, right: el.getBoundingClientRect().right }));
  assert.ok(size.scroll <= size.client, `tabellen är ${size.scroll} px i en ruta på ${size.client} px`);
  // Statuskolumnen: rubriken och varje etikett ryms helt inom rutan och i sin egen bredd.
  const status = await page.locator('.zb-invoices__table').evaluate((table, right) => [...table.rows].map((row) => {
    const cell = row.cells[6];
    const inner = cell.querySelector('span') ?? cell;
    return { text: inner.textContent, fits: inner.scrollWidth <= inner.clientWidth + 1 && cell.getBoundingClientRect().right <= right + 1 };
  }), size.right);
  assert.deepEqual(status, [
    { text: 'Status', fits: true },
    { text: 'Utkast', fits: true },
    { text: 'Utfärdad', fits: true },
    { text: 'Förfallen', fits: true },
  ]);
  // Datum och belopp bryts inte (texten ligger på en rad), medan den långa kunden bryts.
  const lines = await page.locator('.zb-invoices__table tbody tr').nth(2).evaluate((row) => [1, 3, 4, 5].map((i) => {
    const range = document.createRange();
    range.selectNodeContents(row.cells[i]);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  }));
  assert.equal(lines[0] > 1, true);
  assert.deepEqual(lines.slice(1), [1, 1, 1]);
  assert.deepEqual((await listRows(page))[2].slice(1, 3), [LONG.name, 'september 2026']);
  assert.deepEqual(app.errors, []);
});

const WIDE_INVOICE = {
  hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]',
  entries: [entry(40, '2026-09-20', 6000, '- Uppdrag')],
  invoices: [{ entryIds: [40], period_from: '2026-09-13', period_to: '2026-10-06',
    issued: { invoice_date: '2026-12-10', due_date: '2027-01-09' } }],
};

/**
 * Testerna går inte ut på nätet, så Work Sans från Google Fonts saknas och ersätts av ett smalare typsnitt.
 * Samma typsnitt finns i fonts/ (för PDF:en); med det mäts tabellen som hos ägaren.
 */
async function useWorkSans(page) {
  await page.addStyleTag({ content: `
    @font-face { font-family: 'Work Sans'; font-weight: 400; src: url('fonts/WorkSans-Regular.ttf'); }
    @font-face { font-family: 'Work Sans'; font-weight: 600; src: url('fonts/WorkSans-SemiBold.ttf'); }` });
  await page.evaluate(async () => {
    await Promise.all(['400 16px "Work Sans"', '600 16px "Work Sans"'].map((f) => document.fonts.load(f)));
  });
  assert.equal(await page.evaluate(() => document.fonts.check('600 16px "Work Sans"')), true);
}

/**
 * Ägarens fönster är 1280 px med 125 % zoom, alltså cirka 1020 px för sidan. Tabellen ska rymmas
 * i 1000 px, och dess minsta bredd lämna marginal (vikt 500 från Google Fonts ritas lite bredare).
 */
async function assertFitsZoomed(page) {
  await page.setViewportSize({ width: 1000, height: 800 });
  const size = await page.locator('.zb-invoices__tablewrap').evaluate((el) => {
    const table = el.querySelector('table');
    table.style.width = 'min-content';
    const smallest = Math.round(table.getBoundingClientRect().width);
    table.style.width = '';
    return { smallest, scroll: el.scrollWidth, client: el.clientWidth };
  });
  assert.ok(size.scroll <= size.client, `tabellen är ${size.scroll} px i en ruta på ${size.client} px`);
  assert.ok(size.smallest <= size.client - 30, `tabellen behöver minst ${size.smallest} px av ${size.client} px`);
}

test('listan får plats med marginal: fritt valt datumintervall och stort belopp', async (t) => {
  const app = await open(t, WIDE_INVOICE);
  const { page } = app;
  await useWorkSans(page);
  assert.deepEqual((await listRows(page))[0],
    ['7', 'Kund AB', '2026-09-13 – 2026-10-06', '2026-12-10', '2027-01-09', '125 000,00 kr', 'Utfärdad']);
  assert.deepEqual(await page.locator('.zb-invoices__table thead th').allTextContents(),
    ['Nr', 'Kund', 'Period', 'Fakturadatum', 'Förfallodatum', 'Belopp inkl. moms', 'Status']);
  await assertFitsZoomed(page);
  // Perioden bryts bara mellan datumen: varje rad är ett helt datum.
  const periodLines = await page.locator('.zb-invoices__period').first().evaluate((cell) => {
    const lines = new Map();
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (let i = 0; i < node.length; i += 1) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const top = Math.round(range.getBoundingClientRect().top);
        if (range.getClientRects().length > 0) lines.set(top, (lines.get(top) ?? '') + node.data[i]);
      }
    }
    return [...lines.values()].map((l) => l.trim());
  });
  assert.ok(periodLines.every((l) => /^\d{4}-\d{2}-\d{2}( –)?$/.test(l)) || periodLines.length === 1,
    `perioden bryts så här: ${JSON.stringify(periodLines)}`);
  assert.deepEqual(app.errors, []);
});

test('intäktsvyn (fakturamanad) får också plats med marginal', async (t) => {
  const app = await open(t, { ...WIDE_INVOICE, hash: '#/fakturor?fakturamanad=2026-12',
    ready: '.zb-invoices[data-state="ready"][data-revenue="2026-12"]' });
  const { page } = app;
  await useWorkSans(page);
  assert.equal((await listRows(page)).length, 1);
  await assertFitsZoomed(page);
  assert.deepEqual(app.errors, []);
});

test('listan utan årsrad eller intäktsrad visar ingen text "null"', async (t) => {
  const app = await open(t, {
    hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]', entries: NOVEMBER,
    invoices: [{ entryIds: [1], issued: { invoice_date: '2026-11-01', due_date: '2026-12-01' } }],
  });
  const text = await app.page.locator('.zb-invoices').textContent();
  assert.doesNotMatch(text, /null/);
  assert.deepEqual(app.errors, []);
});

test('tom lista', async (t) => {
  const app = await open(t, { hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]' });
  await app.page.getByText('Inga fakturor ännu.').waitFor();
});

// ---- Ny faktura ----

test('ny faktura: förvald period och summa', async (t) => {
  const app = await open(t, { hash: '#/fakturor/ny', ready: 'form[aria-label="Ny faktura"]', entries: NOVEMBER });
  const { page } = app;
  const form = page.getByRole('form', { name: 'Ny faktura' });
  assert.equal(await form.getByLabel('Från').inputValue(), '2026-11-01');
  assert.equal(await form.getByLabel('Till').inputValue(), '2026-11-30');
  await form.getByLabel('Kund').selectOption('1');
  await page.locator('.zb-invoice-new__entries[data-state="ready"]').waitFor();
  // Bara Kund AB:s ofakturerade tid i november, förkryssad, i datumordning.
  const rows = await page.locator('.zb-invoice-new__table tbody tr').evaluateAll((trs) => trs.map((tr) =>
    [tr.querySelector('input').checked, ...[...tr.cells].slice(1).map((c) => c.textContent.replace(/\s+/g, ' ').trim())]));
  assert.deepEqual(rows, [
    [true, '2026-11-02', 'Löpande', '7,5 h', 'Planering av projektet', '7 500,00 kr'],
    [true, '2026-11-03', 'Löpande', '4,5 h', 'Möte med beställaren', '4 500,00 kr'],
    [true, '2026-11-20', 'Förstudie', '1,5 h', 'Förstudie', '2 250,00 kr'],
  ]);
  // Radernas belopp är ungefärliga: summan räknas per projekt, som på fakturan.
  assert.deepEqual(await page.locator('.zb-invoice-new__table thead th').allTextContents(),
    ['Med', 'Datum', 'Projekt', 'Timmar', 'Anteckningar', 'Belopp (ca)']);
  await page.locator('.zb-invoice-new__entries').getByText('Summan räknas per projekt och kan skilja några öre från raderna.').waitFor();
  const totals = page.locator('.zb-invoice-new .zb-invoice__totals');
  assert.deepEqual(await cells(totals.locator('tr')), [
    ['Summa exkl. moms', '14 250,00 kr'], ['Moms 25 %', '3 562,50 kr'], ['Öresutjämning', '0,50 kr'], ['Att betala', '17 813,00 kr'],
  ]);
  await page.getByRole('checkbox', { name: 'Ta med 2026-11-20' }).uncheck();
  await totals.getByText(/^15\s000,00 kr$/).waitFor();
  assert.equal(await totals.locator('tr').count(), 3);

  await page.getByRole('button', { name: 'Skapa utkast' }).click();
  await page.getByRole('heading', { name: 'Utkast', exact: true }).waitFor();
  const created = app.db.invoices[0];
  assert.equal(await page.evaluate(() => location.hash), `#/fakturor/${created.id}`);
  assert.deepEqual(app.db.rpcCalls.find((c) => c.name === 'create_draft').body,
    { p_customer_id: 1, p_from: '2026-11-01', p_to: '2026-11-30', p_entry_ids: [1, 2] });
  await totalsShow(page, '15 000,00 kr');
  assert.deepEqual(app.errors, []);
});

test('ny faktura: ändrad period hämtar tiden på nytt och fel visas', async (t) => {
  const app = await open(t, {
    hash: '#/fakturor/ny', ready: 'form[aria-label="Ny faktura"]', entries: NOVEMBER,
    hooks: { rpc: { create_draft: () => zb400('Tidposten 2026-12-01 kan inte läggas på fakturan.') } },
  });
  const { page } = app;
  const form = page.getByRole('form', { name: 'Ny faktura' });
  await form.getByLabel('Kund').selectOption('1');
  await page.locator('.zb-invoice-new__entries[data-state="ready"]').waitFor();
  await form.getByLabel('Till').fill('2026-12-31');
  await form.getByLabel('Till').press('Tab');
  await page.getByRole('checkbox', { name: 'Ta med 2026-12-01' }).waitFor();
  await page.getByRole('button', { name: 'Skapa utkast' }).click();
  await form.getByText('Tidposten 2026-12-01 kan inte läggas på fakturan.').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor/ny');
  assert.equal(await form.getByLabel('Till').inputValue(), '2026-12-31');
  assert.equal(await page.getByRole('button', { name: 'Skapa utkast' }).isEnabled(), true);
  assert.deepEqual(app.errors, []);
});

test('ny faktura: osparat val frågar innan sidan lämnas', async (t) => {
  const app = await open(t, { hash: '#/fakturor/ny', ready: 'form[aria-label="Ny faktura"]', entries: NOVEMBER });
  const { page } = app;
  await page.getByRole('form', { name: 'Ny faktura' }).getByLabel('Kund').selectOption('1');
  await page.locator('.zb-invoice-new__entries[data-state="ready"]').waitFor();
  await page.getByRole('navigation').getByRole('link', { name: 'Kunder' }).click();
  await page.getByRole('dialog').getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
  await page.getByRole('button', { name: 'Stanna' }).click();
  await page.waitForFunction(() => location.hash === '#/fakturor/ny' && !document.querySelector('dialog'));
  assert.equal(await page.getByRole('form', { name: 'Ny faktura' }).getByLabel('Kund').inputValue(), '1');
  assert.equal(await page.getByRole('heading', { name: 'Kunder' }).count(), 0);
});

// ---- Utkastet ----

const DRAFT = { entries: NOVEMBER, invoices: [{ entryIds: [1, 2] }] };
const draftHash = (app) => `#/fakturor/${app.db.invoices[0].id}`;

async function openDraft(t, options = {}) {
  const app = await open(t, { ...DRAFT, ...options, hash: '#/fakturor/100' });
  await app.page.locator('.zb-invoice[data-state="ready"]').waitFor();
  return app;
}

test('utkastet visar rader, summor och specifikationen per dag', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor/100');
  await page.getByRole('heading', { name: 'Utkast', exact: true }).waitFor();
  assert.deepEqual(await cells(page.locator('.zb-invoice__lines tbody tr')),
    [['Konsulttjänster november 2026, Kund AB – Löpande', '12 h', '1 000,00 kr/h', '12 000,00 kr']]);
  assert.deepEqual(await cells(page.locator('.zb-invoice__totals tr')),
    [['Summa exkl. moms', '12 000,00 kr'], ['Moms 25 %', '3 000,00 kr'], ['Att betala', '15 000,00 kr']]);
  const spec = (await cells(page.locator('.zb-invoice__spec tbody tr'))).map((r) => r.slice(0, 3));
  assert.deepEqual(spec, [['2026-11-02', '7,5 h', 'Planering av projektet'], ['2026-11-03', '4,5 h', 'Möte med beställarenGenomgång av krav']]);
  // Utfärda-rutan: förvalt fakturadatum idag och förfallodatum efter kundens 30 dagar.
  const issueBox = page.getByRole('region', { name: 'Utfärda' });
  assert.equal(await issueBox.getByLabel('Fakturadatum').inputValue(), '2026-12-03');
  assert.equal(await issueBox.getByLabel('Förfallodatum').inputValue(), '2027-01-02');
  await issueBox.getByLabel('Fakturadatum').fill('2026-12-10');
  assert.equal(await issueBox.getByLabel('Förfallodatum').inputValue(), '2027-01-09');
  assert.deepEqual(app.errors, []);
});

test('utkast: lägg till och ta bort tid', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  const add = page.getByRole('region', { name: 'Lägg till tid' });
  assert.deepEqual(await add.locator('tbody tr td:nth-child(2)').allTextContents(), ['2026-11-20']);
  await add.getByRole('checkbox', { name: 'Ta med 2026-11-20' }).check();
  await add.getByRole('button', { name: 'Lägg till tid' }).click();
  await totalsShow(page, '17 813,00 kr');
  assert.deepEqual(changes(app).at(-1), { name: 'set_draft_entries', body: { p_invoice_id: 100, p_add: [3], p_remove: [] } });
  await add.getByText('Ingen annan ofakturerad tid i perioden.').waitFor();
  assert.equal(await add.locator('button', { hasText: 'Lägg till tid' }).isVisible(), false);

  await page.getByRole('button', { name: 'Ta bort 2026-11-02' }).click();
  await totalsShow(page, '8 438,00 kr');
  assert.deepEqual(changes(app).at(-1), { name: 'set_draft_entries', body: { p_invoice_id: 100, p_add: [], p_remove: [1] } });
  assert.deepEqual(await add.locator('tbody tr td:nth-child(2)').allTextContents(), ['2026-11-02']);
  assert.deepEqual(app.errors, []);
});

test('utkast: anteckning och period sparas, och osparad text ligger kvar när tid läggs till', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  const form = page.getByRole('form', { name: 'Utkastet' });
  await form.getByLabel('Anteckning').fill('Tack för uppdraget!');
  await form.getByLabel('Ta med specifikation').uncheck();
  // Tid läggs till medan anteckningen inte är sparad: texten ligger kvar.
  const add = page.getByRole('region', { name: 'Lägg till tid' });
  await add.getByRole('checkbox', { name: 'Ta med 2026-11-20' }).check();
  await add.getByRole('button', { name: 'Lägg till tid' }).click();
  await totalsShow(page, '17 813,00 kr');
  assert.equal(await form.getByLabel('Anteckning').inputValue(), 'Tack för uppdraget!');
  assert.equal(await form.getByLabel('Ta med specifikation').isChecked(), false);

  // Utfärda med osparade ändringar skickas inte.
  await page.getByRole('button', { name: 'Utfärda faktura' }).click();
  await page.getByText('Spara ändringarna i utkastet först.').waitFor();
  assert.equal(rpcNames(app).includes('issue_invoice'), false);

  await form.getByLabel('Till').fill('2026-11-15');
  await form.getByRole('button', { name: 'Spara utkast' }).click();
  await totalsShow(page, '15 000,00 kr');
  assert.deepEqual(changes(app).at(-1), { name: 'update_draft', body: {
    p_invoice_id: 100, p_from: '2026-11-01', p_to: '2026-11-15', p_include_specification: false, p_note: 'Tack för uppdraget!',
  } });
  await page.getByText('Specifikationen tas inte med i PDF:en.').waitFor();
  // Sparat: sidan kan lämnas utan fråga.
  await page.getByRole('navigation').getByRole('link', { name: 'Kunder' }).click();
  await page.getByRole('heading', { name: 'Kunder' }).waitFor();
  assert.deepEqual(app.errors, []);
});

test('utkast: osparad anteckning frågar innan sidan lämnas', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  await page.getByRole('form', { name: 'Utkastet' }).getByLabel('Anteckning').fill('Ej sparad');
  await page.getByRole('navigation').getByRole('link', { name: 'Fakturor' }).click();
  await page.getByRole('dialog').getByText('Du har osparade ändringar. Lämna sidan ändå?').waitFor();
  await page.getByRole('button', { name: 'Stanna' }).click();
  await page.waitForFunction((hash) => location.hash === hash && !document.querySelector('dialog'), draftHash(app));
  assert.equal(await page.getByRole('form', { name: 'Utkastet' }).getByLabel('Anteckning').inputValue(), 'Ej sparad');
});

test('utkast: Ta bort utkast frågar först', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  await page.getByRole('button', { name: 'Ta bort utkast' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Ta bort utkastet? Tiden på det blir ofakturerad igen.').waitFor();
  await dialog.getByRole('button', { name: 'Avbryt' }).click();
  assert.equal(rpcNames(app).includes('delete_draft'), false);
  await page.getByRole('button', { name: 'Ta bort utkast' }).click();
  await dialog.getByRole('button', { name: 'Ta bort' }).click();
  await page.locator('.zb-invoices[data-state="ready"]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor');
  assert.deepEqual(changes(app).at(-1), { name: 'delete_draft', body: { p_invoice_id: 100 } });
  assert.deepEqual(app.errors, []);
});

test('utkast: Förhandsgranska PDF öppnar utkastets PDF i en ny flik utan att spara', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  // Headless Chromium visar inte PDF:er, så fliken fångas: adressen som sätts i den sparas.
  await page.evaluate(() => {
    window.open = (url, target) => {
      window.previewTab = { opened: [url, target], url: null, closed: false };
      return { location: { set href(value) { window.previewTab.url = value; } }, close() { window.previewTab.closed = true; } };
    };
  });
  await page.getByRole('button', { name: 'Förhandsgranska PDF' }).click();
  await page.waitForFunction(() => window.previewTab?.url);
  const tab = await page.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch(window.previewTab.url)).arrayBuffer());
    return { ...window.previewTab, head: String.fromCharCode(...bytes.slice(0, 5)) };
  });
  assert.deepEqual(tab.opened, ['', '_blank']);
  assert.match(tab.url, /^blob:/);
  assert.equal(tab.head, '%PDF-');
  assert.equal(tab.closed, false);
  assert.deepEqual(writes(app), []);
  assert.equal(await page.getByRole('button', { name: 'Förhandsgranska PDF' }).isEnabled(), true);
  assert.deepEqual(app.errors, []);
});

// ---- Utfärda ----

test('utfärda: frågar, anropar issue_invoice och sedan PDF', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  await page.getByRole('button', { name: 'Utfärda faktura' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText(ISSUE_QUESTION).waitFor();
  assert.deepEqual(writes(app), []);
  await dialog.getByRole('button', { name: 'Utfärda' }).click();
  await page.getByRole('heading', { name: 'Faktura 7', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Ladda ned PDF' }).waitFor();

  const [issue, upload, link, ...rest] = writes(app);
  assert.deepEqual(rest, []);
  assert.match(issue.path, /\/rpc\/issue_invoice$/);
  assert.deepEqual(issue.body, { p_invoice_id: 100, p_invoice_date: '2026-12-03', p_due_date: '2027-01-02' });
  assert.equal(upload.path, `/storage/v1/object/fakturor/${USER}/faktura-7.pdf`);
  assert.equal(upload.headers['content-type'], 'application/pdf');
  assert.equal(upload.headers['x-upsert'], 'false');
  assert.equal(upload.bytes.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.match(link.path, /\/rpc\/set_invoice_pdf$/);
  assert.deepEqual(link.body, { p_invoice_id: 100, p_path: `${USER}/faktura-7.pdf` });
  // Sidan visar den frysta fakturan.
  await page.locator('.zb-invoice__status', { hasText: 'Utfärdad' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Utfärda faktura' }).count(), 0);
  assert.deepEqual(app.errors, []);
});

test('utfärda: frågan visar de datum som ägaren skrivit', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  const box = page.getByRole('region', { name: 'Utfärda' });
  await box.getByLabel('Fakturadatum').fill('2026-11-30');
  await box.getByLabel('Förfallodatum').fill('2027-01-15');
  await box.getByRole('button', { name: 'Utfärda faktura' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Utfärda faktura med fakturadatum 2026-11-30 och förfallodatum 2027-01-15? Numret sätts och fakturan kan inte ändras efteråt.').waitFor();
  await dialog.getByRole('button', { name: 'Avbryt' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(writes(app), []);
  assert.deepEqual(app.errors, []);
});

test('utfärda: fakturadatum efter idag vägras innan något skickas', async (t) => {
  const app = await openDraft(t);
  const { page } = app;
  const box = page.getByRole('region', { name: 'Utfärda' });
  await box.getByLabel('Fakturadatum').fill('2026-12-04');
  await box.getByRole('button', { name: 'Utfärda faktura' }).click();
  await box.getByRole('alert').filter({ hasText: FUTURE_DATE }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.deepEqual(writes(app), []);
  assert.equal(await box.getByLabel('Fakturadatum').inputValue(), '2026-12-04');
  // Idag går bra.
  await box.getByLabel('Fakturadatum').fill('2026-12-03');
  await box.getByRole('button', { name: 'Utfärda faktura' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Utfärda' }).click();
  await page.getByRole('heading', { name: 'Faktura 7', exact: true }).waitFor();
  assert.deepEqual(app.errors, []);
});

test('utfärda: ändrat fakturadatum räknar om förfallodatumet bara om det inte har skrivits för hand', async (t) => {
  const app = await openDraft(t);
  const box = app.page.getByRole('region', { name: 'Utfärda' });
  const invoiceDate = box.getByLabel('Fakturadatum');
  const due = box.getByLabel('Förfallodatum');
  assert.equal(await due.inputValue(), '2027-01-02');
  await invoiceDate.fill('2026-12-01');
  assert.equal(await due.inputValue(), '2026-12-31');
  await due.fill('2027-02-15');
  await invoiceDate.fill('2026-11-30');
  assert.equal(await due.inputValue(), '2027-02-15');
  await invoiceDate.fill('2026-12-02');
  assert.equal(await due.inputValue(), '2027-02-15');
  assert.deepEqual(app.errors, []);
});

test('utfärda med saknade uppgifter visar listan och länkar', async (t) => {
  const app = await openDraft(t, { missing: ['bolagets adress', 'F-skatt', 'kundens adress'] });
  const { page } = app;
  const box = page.getByRole('region', { name: 'Utfärda' });
  await box.getByText('Fyll i följande innan fakturan kan utfärdas:').waitFor();
  const items = await box.locator('.zb-invoice__missing li').allTextContents();
  assert.deepEqual(items, ['bolagets adress (Inställningar)', 'F-skatt (Inställningar)', 'kundens adress (Kunder)']);
  assert.equal(await box.getByRole('link', { name: 'Inställningar' }).first().getAttribute('href'), '#/installningar');
  assert.equal(await box.getByRole('link', { name: 'Kunder' }).getAttribute('href'), '#/kunder');
  assert.equal(await box.getByRole('button', { name: 'Utfärda faktura' }).isDisabled(), true);
  assert.deepEqual(app.db.rpcCalls.find((c) => c.name === 'invoice_readiness').body, { p_invoice_id: 100 });
  assert.deepEqual(app.errors, []);
});

test('dubbelklick på Utfärda anropar en gång', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const app = await openDraft(t, { hooks: { rpc: { issue_invoice: async () => { await gate; } } } });
  const { page } = app;
  await page.getByRole('button', { name: 'Utfärda faktura' }).dblclick();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Utfärda' }).dblclick();
  await waitUntil(() => rpcNames(app).includes('issue_invoice'));
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByRole('button', { name: 'Utfärdar…' }).click({ force: true }).catch(() => {});
  release();
  await page.getByRole('heading', { name: 'Faktura 7', exact: true }).waitFor();
  assert.equal(rpcNames(app).filter((n) => n === 'issue_invoice').length, 1);
  assert.equal(rpcNames(app).filter((n) => n === 'set_invoice_pdf').length, 1);
  assert.deepEqual(app.errors, []);
});

test('redan utfärdad laddar om sidan', async (t) => {
  const app = await openDraft(t, {
    hooks: {
      rpc: {
        // En annan flik hann först.
        issue_invoice: (req, db) => {
          const inv = db.invoices[0];
          if (inv.status === 'draft') db.issue(inv, '2026-12-02', '2027-01-01');
          return zb400('Fakturan är redan utfärdad.');
        },
      },
    },
  });
  const { page } = app;
  await page.getByRole('button', { name: 'Utfärda faktura' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Utfärda' }).click();
  await page.getByRole('heading', { name: 'Faktura 7', exact: true }).waitFor();
  await page.locator('.zb-invoice__facts').getByText('2026-12-02').waitFor();
  assert.equal(rpcNames(app).includes('set_invoice_pdf'), false);
  await page.getByRole('button', { name: 'Skapa PDF' }).waitFor();
  assert.deepEqual(app.errors, []);
});

test('PDF misslyckas: meddelande och Skapa PDF', async (t) => {
  let failUpload = true;
  const app = await openDraft(t, {
    hooks: { upload: () => (failUpload ? { status: 500, json: { message: 'internal' } } : null) },
  });
  const { page } = app;
  await page.getByRole('button', { name: 'Utfärda faktura' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Utfärda' }).click();
  await page.getByRole('heading', { name: 'Faktura 7', exact: true }).waitFor();
  await page.getByText(PDF_FAILED).waitFor();
  assert.equal(rpcNames(app).includes('set_invoice_pdf'), false);
  failUpload = false;
  await page.getByRole('button', { name: 'Skapa PDF' }).click();
  await page.getByRole('button', { name: 'Ladda ned PDF' }).waitFor();
  assert.equal(await page.getByText(PDF_FAILED).count(), 0);
  assert.deepEqual(changes(app).at(-1), { name: 'set_invoice_pdf', body: { p_invoice_id: 100, p_path: `${USER}/faktura-7.pdf` } });
  assert.deepEqual(app.errors, []);
});

test('Skapa PDF när filen redan finns kopplar den ändå', async (t) => {
  const app = await open(t, { entries: NOVEMBER, invoices: [{ entryIds: [1], issued: { invoice_date: '2026-12-01', due_date: '2026-12-31' } }],
    hash: '#/fakturor/100', ready: '.zb-invoice[data-state="ready"]' });
  const { page } = app;
  app.db.storage.set(`${USER}/faktura-7.pdf`, Buffer.from('%PDF-'));
  await page.getByRole('button', { name: 'Skapa PDF' }).click();
  await page.getByRole('button', { name: 'Ladda ned PDF' }).waitFor();
  assert.deepEqual(changes(app).at(-1), { name: 'set_invoice_pdf', body: { p_invoice_id: 100, p_path: `${USER}/faktura-7.pdf` } });
  assert.deepEqual(app.errors, []);
});

// ---- Utfärdad faktura ----

const ISSUED = { entries: NOVEMBER, invoices: [{ entryIds: [1, 2], issued: { invoice_date: '2026-12-01', due_date: '2026-12-31' }, pdf_path: `${USER}/faktura-7.pdf` }] };

test('utfärdad faktura: frysta rader, Ladda ned PDF och betald', async (t) => {
  const app = await open(t, { ...ISSUED, hash: '#/fakturor/100', ready: '.zb-invoice[data-state="ready"]' });
  const { page } = app;
  // Tiden ändras efter utfärdandet: sidan visar ändå den frysta specifikationen.
  app.db.entries[0].notes = '- Ändrad';
  await page.reload();
  await page.locator('.zb-invoice[data-state="ready"]').waitFor();
  assert.deepEqual(await page.locator('.zb-invoice__spec tbody tr td:nth-child(3)').allTextContents(),
    ['Planering av projektet', 'Möte med beställarenGenomgång av krav']);
  assert.equal(await page.getByRole('button', { name: 'Förhandsgranska PDF' }).count(), 0);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Ladda ned PDF' }).click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), 'Faktura-7.pdf');
  const sign = app.requests.find((r) => r.method === 'POST' && /\/object\/sign\//.test(r.path));
  assert.equal(sign.path, `/storage/v1/object/sign/fakturor/${USER}/faktura-7.pdf`);

  const paid = page.getByRole('region', { name: 'Betalning', exact: true });
  assert.equal(await paid.getByLabel('Betaldatum').inputValue(), '2026-12-03');
  await paid.getByLabel('Betaldatum').fill('2026-12-02');
  await paid.getByRole('button', { name: 'Markera betald' }).click();
  await page.locator('.zb-invoice__status', { hasText: 'Betald' }).waitFor();
  assert.deepEqual(changes(app).at(-1), { name: 'mark_paid', body: { p_invoice_id: 100, p_paid_date: '2026-12-02' } });
  await paid.getByText('Betald 2026-12-02').waitFor();
  await page.getByRole('button', { name: 'Ångra betald' }).click();
  await page.locator('.zb-invoice__status', { hasText: 'Utfärdad' }).waitFor();
  assert.deepEqual(changes(app).at(-1), { name: 'unmark_paid', body: { p_invoice_id: 100 } });
  assert.deepEqual(app.errors, []);
});

test('kreditera betald faktura visar Att återbetala', async (t) => {
  const app = await open(t, {
    entries: NOVEMBER, hash: '#/fakturor/100', ready: '.zb-invoice[data-state="ready"]',
    invoices: [{ entryIds: [1, 2], issued: { invoice_date: '2026-12-01', due_date: '2026-12-31' }, paid: '2026-12-02', pdf_path: `${USER}/faktura-7.pdf` }],
  });
  const { page } = app;
  const box = page.getByRole('region', { name: 'Kreditera' });
  assert.equal(await box.getByLabel('Kreditfakturans datum').inputValue(), '2026-12-03');
  await box.getByRole('button', { name: 'Kreditera' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Kreditera faktura 7 med fakturadatum 2026-12-03? En kreditfaktura på hela beloppet utfärdas och tiden blir ofakturerad igen.').waitFor();
  await dialog.getByRole('button', { name: 'Kreditera' }).click();

  await page.getByRole('heading', { name: 'Kreditfaktura 8', exact: true }).waitFor();
  const credit = app.db.invoices.find((i) => i.credits_invoice_id === 100);
  assert.equal(await page.evaluate(() => location.hash), `#/fakturor/${credit.id}`);
  assert.deepEqual(app.db.rpcCalls.find((c) => c.name === 'credit_invoice').body, { p_invoice_id: 100, p_invoice_date: '2026-12-03' });
  await page.locator('.zb-invoice__status', { hasText: 'Att återbetala' }).waitFor();
  assert.deepEqual(await cells(page.locator('.zb-invoice__totals tr')),
    [['Summa exkl. moms', '-12 000,00 kr'], ['Moms 25 %', '-3 000,00 kr'], ['Att återfå', '-15 000,00 kr']]);
  assert.equal(await page.getByRole('link', { name: 'faktura 7' }).getAttribute('href'), '#/fakturor/100');
  // Kreditfakturans PDF skapas direkt.
  await page.getByRole('button', { name: 'Ladda ned PDF' }).waitFor();
  assert.deepEqual(changes(app).at(-1), { name: 'set_invoice_pdf', body: { p_invoice_id: credit.id, p_path: `${USER}/faktura-8.pdf` } });

  const refund = page.getByRole('region', { name: 'Återbetalning' });
  await refund.getByLabel('Återbetalningsdatum').fill('2026-12-04');
  await refund.getByRole('button', { name: 'Markera återbetald' }).click();
  await page.locator('.zb-invoice__status', { hasText: 'Återbetald' }).waitFor();
  assert.deepEqual(changes(app).at(-1), { name: 'mark_refunded', body: { p_credit_id: credit.id, p_date: '2026-12-04' } });
  await page.getByRole('button', { name: 'Ångra återbetald' }).click();
  await page.locator('.zb-invoice__status', { hasText: 'Att återbetala' }).waitFor();
  assert.deepEqual(changes(app).at(-1), { name: 'unmark_refunded', body: { p_credit_id: credit.id } });

  // Originalet länkar till kreditfakturan och kan inte längre betalas eller krediteras.
  await page.getByRole('link', { name: 'faktura 7' }).click();
  await page.getByRole('heading', { name: 'Faktura 7', exact: true }).waitFor();
  await page.locator('.zb-invoice__status', { hasText: 'Krediterad' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'kreditfaktura 8' }).getAttribute('href'), `#/fakturor/${credit.id}`);
  assert.equal(await page.getByRole('button', { name: 'Kreditera' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Ångra betald' }).count(), 0);
  assert.deepEqual(app.errors, []);
});

test('fel från databasen visas ordagrant och datumet ligger kvar', async (t) => {
  const app = await open(t, {
    ...ISSUED, hash: '#/fakturor/100', ready: '.zb-invoice[data-state="ready"]',
    hooks: { rpc: { credit_invoice: () => zb400('Fakturadatumet kan inte vara före 2026-12-03, som är datumet på den senaste fakturan.') } },
  });
  const { page } = app;
  const box = page.getByRole('region', { name: 'Kreditera' });
  await box.getByLabel('Kreditfakturans datum').fill('2026-12-02');
  await box.getByRole('button', { name: 'Kreditera' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Kreditera' }).click();
  await box.getByText('Fakturadatumet kan inte vara före 2026-12-03, som är datumet på den senaste fakturan.').waitFor();
  assert.equal(await box.getByLabel('Kreditfakturans datum').inputValue(), '2026-12-02');
  assert.equal(await box.getByRole('button', { name: 'Kreditera' }).isEnabled(), true);
  assert.deepEqual(app.errors, []);
});

test('kreditera: datum efter idag vägras innan något skickas', async (t) => {
  const app = await open(t, { ...ISSUED, hash: '#/fakturor/100', ready: '.zb-invoice[data-state="ready"]' });
  const { page } = app;
  const box = page.getByRole('region', { name: 'Kreditera' });
  await box.getByLabel('Kreditfakturans datum').fill('2026-12-24');
  await box.getByRole('button', { name: 'Kreditera' }).click();
  await box.getByRole('alert').filter({ hasText: FUTURE_DATE }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.deepEqual(writes(app), []);
  assert.equal(await box.getByLabel('Kreditfakturans datum').inputValue(), '2026-12-24');
  assert.deepEqual(app.errors, []);
});

test('kreditera när fakturan redan är krediterad laddar om sidan', async (t) => {
  const app = await open(t, {
    ...ISSUED, hash: '#/fakturor/100', ready: '.zb-invoice[data-state="ready"]',
    hooks: {
      rpc: {
        // Ett tidigare försök krediterade fakturan, men svaret kom aldrig fram.
        credit_invoice: (req, db) => {
          const orig = db.invoices[0];
          if (!db.invoices.some((i) => i.credits_invoice_id === orig.id)) {
            db.addInvoice({ customer_id: 1, credits_invoice_id: orig.id, include_specification: false,
              customer_snapshot: orig.customer_snapshot, status: 'issued', number: db.settings.next_invoice_number++,
              invoice_date: '2026-12-03' });
          }
          return zb400('Fakturan är redan krediterad.');
        },
      },
    },
  });
  const { page } = app;
  const box = page.getByRole('region', { name: 'Kreditera' });
  await box.getByRole('button', { name: 'Kreditera' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Kreditera' }).click();
  await page.getByRole('link', { name: 'kreditfaktura 8' }).waitFor();
  await page.locator('.zb-invoice__status', { hasText: 'Krediterad' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Kreditera' }).count(), 0);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor/100');
  assert.deepEqual(app.errors, []);
});

test('faktura som inte finns', async (t) => {
  const app = await open(t, { hash: '#/fakturor/999' });
  await app.page.getByText('Fakturan finns inte.').waitFor();
  assert.deepEqual(app.errors, []);
});

// ---- Filter i adressen: Ny faktura med m ----

test('ny faktura: m=2026-10 förväljer 2026-10-01–2026-10-31', async (t) => {
  const app = await open(t, { hash: '#/fakturor/ny?kund=1&m=2026-10', ready: '.zb-invoice-new__entries[data-state="ready"]', entries: [
    entry(1, '2026-10-05', 60, '- oktober'), entry(2, '2026-10-31', 30, '- sista dagen'), entry(3, '2026-11-01', 90, '- november'),
  ] });
  const { page } = app;
  const form = page.getByRole('form', { name: 'Ny faktura' });
  assert.equal(await form.getByLabel('Kund').inputValue(), '1');
  assert.equal(await form.getByLabel('Från').inputValue(), '2026-10-01');
  assert.equal(await form.getByLabel('Till').inputValue(), '2026-10-31');
  assert.deepEqual(await page.locator('.zb-invoice-new__table tbody tr td:nth-child(2)').allTextContents(), ['2026-10-05', '2026-10-31']);
  // Förvalet räknas inte som en ändring.
  await page.getByRole('navigation').getByRole('link', { name: 'Kunder' }).click();
  await page.getByRole('heading', { name: 'Kunder' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
});

test('ny faktura: ogiltigt m ignoreras', async (t) => {
  for (const m of ['2026-13', 'garbage', '2026-1', '0000-05']) {
    const app = await open(t, { hash: `#/fakturor/ny?kund=1&m=${m}`, ready: '.zb-invoice-new__entries[data-state="ready"]', entries: NOVEMBER });
    const form = app.page.getByRole('form', { name: 'Ny faktura' });
    assert.equal(await form.getByLabel('Från').inputValue(), '2026-11-01', m);
    assert.equal(await form.getByLabel('Till').inputValue(), '2026-11-30', m);
  }
});

// ---- Filter i adressen: betald=ÅÅÅÅ ----

test('fakturor: betald=2026 visar de rader och den summa som Betalt i år bygger på', async (t) => {
  const app = await open(t, {
    hash: '#/kunder', entries: NOVEMBER,
    invoices: [
      { entryIds: [1], issued: { invoice_date: '2026-10-01', due_date: '2026-10-31' }, paid: '2026-11-20' }, // betald i år
      { entryIds: [2], issued: { invoice_date: '2026-10-02', due_date: '2026-11-01' }, paid: '2026-11-05' }, // betald, sedan krediterad
      { entryIds: [3], issued: { invoice_date: '2025-10-01', due_date: '2025-10-31' }, paid: '2025-11-15' }, // betald förra året
      { entryIds: [5], customer_id: 2, issued: { invoice_date: '2026-11-01', due_date: '2026-12-31' } }, // obetald
    ],
  });
  const { page, db } = app;
  const [paid, credited, lastYear] = db.invoices;
  // Kreditfakturan på den betalda fakturan: återbetald i år. En andra kredit är inte återbetald.
  const credit = db.addInvoice({
    customer_id: 1, credits_invoice_id: credited.id, status: 'issued', number: 20, refunded_date: '2026-12-02',
    invoice_date: '2026-12-01', due_date: '2026-12-01', total_ore: -credited.total_ore,
  });
  db.addInvoice({ customer_id: 1, credits_invoice_id: lastYear.id, status: 'issued', number: 21, invoice_date: '2026-12-01', total_ore: -lastYear.total_ore });
  assert.equal(credit.total_ore < 0, true);

  await page.evaluate(() => { location.hash = '#/fakturor?betald=2026'; });
  await page.locator('.zb-invoices[data-state="ready"]').waitFor();
  const numbers = (await listRows(page)).map((r) => [r[0], r[6]]);
  // Den betalda, den betalda som senare krediterats (visas som Krediterad) och den återbetalda kreditfakturan.
  assert.deepEqual(numbers, [['20', 'Återbetald'], ['8', 'Krediterad'], ['7', 'Betald']]);

  const expected = dashboardCards([], db.invoices.map((i) => ({ ...i, is_credit_note: i.credits_invoice_id != null })), '2026-12-03').paidThisYearOre;
  assert.equal(expected, paid.total_ore);
  const line = await page.locator('.zb-invoices__paidline').innerText();
  assert.equal(line.replace(/\s/g, ' '), `Betalt och återbetalt 2026: ${formatKronor(expected).replace(/\s/g, ' ')}`);
  assert.equal(await page.getByRole('link', { name: 'Visa alla fakturor' }).getAttribute('href'), '#/fakturor');

  // Utan filtret syns alla, och ett ogiltigt värde ignoreras.
  await page.getByRole('link', { name: 'Visa alla fakturor' }).click();
  await page.waitForFunction(() => location.hash === '#/fakturor' && document.querySelectorAll('.zb-invoices__table tbody tr').length === 6);
  assert.equal(await page.locator('.zb-invoices__paidline').count(), 0);
  await page.evaluate(() => { location.hash = '#/fakturor?betald=nu'; });
  await page.waitForFunction(() => document.querySelectorAll('.zb-invoices__table tbody tr').length === 6);
  assert.equal(await page.locator('.zb-invoices__paidline').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('fakturor: betald går före status och kund i adressen, och byte av Status eller Kund lämnar betald', async (t) => {
  const app = await open(t, {
    hash: '#/kunder', entries: NOVEMBER,
    invoices: [
      { entryIds: [1], issued: { invoice_date: '2026-10-01', due_date: '2026-10-31' }, paid: '2026-11-20' }, // betald, Kund AB
      { entryIds: [5], customer_id: 2, issued: { invoice_date: '2026-11-01', due_date: '2026-12-31' } }, // obetald, Exempelbolaget AB
    ],
  });
  const { page, db } = app;
  const paidSum = `Betalt och återbetalt 2026: ${formatKronor(db.invoices[0].total_ore).replace(/\s/g, ' ')}`;
  const paidLine = async () => (await page.locator('.zb-invoices__paidline').innerText()).replace(/\s/g, ' ');

  // status=unpaid och kund=2 skulle ge den obetalda fakturan; med betald gäller bara betald.
  await page.evaluate(() => { location.hash = '#/fakturor?betald=2026&status=unpaid&kund=2'; });
  await page.locator('.zb-invoices[data-state="ready"][data-paid="2026"]').waitFor();
  assert.deepEqual((await listRows(page)).map((r) => [r[0], r[1]]), [['7', 'Kund AB']]);
  assert.equal(await paidLine(), paidSum);
  assert.equal(await page.getByLabel('Status').inputValue(), 'all');
  assert.equal(await page.getByLabel('Kund').inputValue(), '');

  await page.getByLabel('Status').selectOption('unpaid');
  await page.locator('.zb-invoices[data-state="ready"][data-filter="unpaid|"]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor?status=unpaid');
  assert.equal(await page.locator('.zb-invoices__paidline').count(), 0);
  assert.deepEqual((await listRows(page)).map((r) => r[0]), ['8']);

  await page.evaluate(() => { location.hash = '#/fakturor?betald=2026'; });
  await page.locator('.zb-invoices[data-state="ready"][data-paid="2026"]').waitFor();
  await page.getByLabel('Kund').selectOption('2');
  await page.locator('.zb-invoices[data-state="ready"][data-filter="all|2"]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor?kund=2');
  assert.equal(await page.locator('.zb-invoices__paidline').count(), 0);
  assert.deepEqual(app.errors, []);
});

// ---- Filter i adressen: fakturaar=ÅÅÅÅ och fakturamanad=ÅÅÅÅ-MM ----

/** A och B i november, C i oktober, D ett utkast, och en kreditfaktura på A i november. */
async function openRevenue(t) {
  const app = await open(t, {
    hash: '#/kunder', entries: NOVEMBER,
    invoices: [
      { entryIds: [1], issued: { invoice_date: '2026-11-03', due_date: '2026-12-03' } }, // 7, Kund AB
      { entryIds: [5], customer_id: 2, issued: { invoice_date: '2026-11-20', due_date: '2026-12-20' }, paid: '2026-11-28' }, // 8
      { entryIds: [3], issued: { invoice_date: '2026-10-15', due_date: '2026-11-14' } }, // 9, oktober
      { entryIds: [2] }, // utkast
    ],
  });
  const [a] = app.db.invoices;
  app.db.addInvoice({
    customer_id: 1, credits_invoice_id: a.id, status: 'issued', number: 20, invoice_date: '2026-11-25', due_date: '2026-11-25',
    amount_ex_vat_ore: -a.amount_ex_vat_ore, vat_ore: -a.vat_ore, total_ore: -a.total_ore,
  });
  return app;
}

const plain = (s) => s.replace(/\s/g, ' ');

test('fakturor: fakturamanad=2026-11 visar intäktens rader och summan exkl. moms', async (t) => {
  const app = await openRevenue(t);
  const { page, db } = app;
  const [a, b, c] = db.invoices;
  await page.evaluate(() => { location.hash = '#/fakturor?fakturamanad=2026-11'; });
  await page.locator('.zb-invoices[data-state="ready"][data-revenue="2026-11"]').waitFor();
  // Kreditfakturan och de två utfärdade i november; utkastet och oktober syns inte.
  assert.deepEqual((await listRows(page)).map((r) => [r[0], r[5]]), [
    ['20', plain(formatKronor(-a.amount_ex_vat_ore))], ['8', plain(formatKronor(b.amount_ex_vat_ore))], ['7', plain(formatKronor(a.amount_ex_vat_ore))],
  ]);
  assert.deepEqual(await cells(page.locator('.zb-invoices__table thead tr')),
    [['Nr', 'Kund', 'Period', 'Fakturadatum', 'Förfallodatum', 'Belopp exkl. moms', 'Status']]);
  const sum = b.amount_ex_vat_ore;
  assert.equal(plain(await page.locator('.zb-invoices__revenueline').innerText()), `Intäkt exkl. moms november 2026: ${plain(formatKronor(sum))}`);
  // Samma summa som Översikt räknar för månaden.
  const listed = db.invoices.map((i) => ({ ...i, is_credit_note: i.credits_invoice_id != null }));
  assert.equal(resultByMonth(listed, [], '2026-12-03')[10].revenueOre, sum);

  // Hela året, och månaden vinner över året.
  await page.evaluate(() => { location.hash = '#/fakturor?fakturaar=2026'; });
  await page.locator('.zb-invoices[data-state="ready"][data-revenue="2026"]').waitFor();
  assert.deepEqual((await listRows(page)).map((r) => r[0]), ['20', '9', '8', '7']);
  assert.equal(plain(await page.locator('.zb-invoices__revenueline').innerText()),
    `Intäkt exkl. moms 2026: ${plain(formatKronor(b.amount_ex_vat_ore + c.amount_ex_vat_ore))}`);
  await page.evaluate(() => { location.hash = '#/fakturor?fakturaar=2026&fakturamanad=2026-10'; });
  await page.locator('.zb-invoices[data-state="ready"][data-revenue="2026-10"]').waitFor();
  assert.deepEqual((await listRows(page)).map((r) => r[0]), ['9']);

  // Visa alla fakturor tar bort filtret; ogiltiga värden ignoreras.
  await page.getByRole('link', { name: 'Visa alla fakturor' }).click();
  await page.waitForFunction(() => location.hash === '#/fakturor' && document.querySelectorAll('.zb-invoices__table tbody tr').length === 5);
  assert.equal(await page.locator('.zb-invoices__revenueline').count(), 0);
  assert.equal(await page.locator('.zb-invoices__table thead th').count(), 7);
  for (const hash of ['#/fakturor?fakturamanad=2026-13', '#/fakturor?fakturaar=26']) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await page.waitForFunction((h) => location.hash === h, hash);
    await page.locator('.zb-invoices[data-state="ready"]:not([data-revenue])').waitFor();
    assert.equal(await page.locator('.zb-invoices__table tbody tr').count(), 5, hash);
  }
  assert.deepEqual(app.errors, []);
});

test('fakturor: ändrad status släpper intäktsfiltret', async (t) => {
  const app = await openRevenue(t);
  const { page } = app;
  // status=draft och kund=2 skulle ge ingenting; med fakturamanad gäller bara intäkten.
  await page.evaluate(() => { location.hash = '#/fakturor?fakturamanad=2026-11&status=draft&kund=2'; });
  await page.locator('.zb-invoices[data-state="ready"][data-revenue="2026-11"]').waitFor();
  assert.deepEqual((await listRows(page)).map((r) => r[0]), ['20', '8', '7']);
  assert.equal(await page.getByLabel('Status').inputValue(), 'all');
  assert.equal(await page.getByLabel('Kund').inputValue(), '');

  await page.getByLabel('Status').selectOption('draft');
  await page.locator('.zb-invoices[data-state="ready"][data-filter="draft|"]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor?status=draft');
  assert.equal(await page.locator('.zb-invoices__revenueline').count(), 0);
  assert.deepEqual((await listRows(page)).map((r) => r[0]), ['Utkast']);

  await page.evaluate(() => { location.hash = '#/fakturor?fakturaar=2026'; });
  await page.locator('.zb-invoices[data-state="ready"][data-revenue="2026"]').waitFor();
  await page.getByLabel('Kund').selectOption('2');
  await page.locator('.zb-invoices[data-state="ready"][data-filter="all|2"]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/fakturor?kund=2');
  assert.equal(await page.locator('.zb-invoices__revenueline').count(), 0);
  assert.deepEqual(app.errors, []);
});

// ---- Spara i Drive ----

const DRIVE_MESSAGE = 'Fakturan är utfärdad, men den kunde inte sparas i Drive. Använd Synka till Drive på Fakturor.';
const CREDIT_DRIVE_MESSAGE = 'Kreditfakturan är utfärdad, men den kunde inte sparas i Drive. Använd Synka till Drive på Fakturor.';
const FOLDER = 'Fold3r_Id-0123456789';
const ISSUED_NOV = { issued: { invoice_date: '2026-11-30', due_date: '2026-12-30' } };
const uploads = (app) => app.google.requests.filter((r) => r.path.startsWith('/upload/drive/v3/files'));
const driveWrites = (app) => app.requests.filter((r) => r.method === 'POST' && /\/invoice_drive_files/.test(r.path));

/** Lägger in en Drive-token med ett startskript och laddar om sidan, som i inställningarnas tester. */
async function connectDrive(app, ready) {
  await app.page.context().addInitScript(([token, expiresAt]) => {
    if (sessionStorage.getItem('zb.seeded')) return;
    sessionStorage.setItem('zb.seeded', '1');
    sessionStorage.setItem('zb.google', JSON.stringify({ accessToken: token, expiresAt }));
  }, [FAKE_GOOGLE_TOKEN, new Date(NOW).getTime() + 3600_000]);
  await app.page.reload();
  await app.page.locator(ready).waitFor();
  app.requests.length = 0;
}

async function issueDraft(app) {
  const { page } = app;
  await page.getByRole('button', { name: 'Utfärda faktura' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Utfärda' }).click();
  await page.getByRole('heading', { name: 'Faktura 7', exact: true }).waitFor();
}

test('utfärda: sparas i Drive när mappen är vald', async (t) => {
  const app = await openDraft(t, { driveFolder: FOLDER });
  await connectDrive(app, '.zb-invoice[data-state="ready"]');
  await issueDraft(app);
  await app.page.getByRole('button', { name: 'Ladda ned PDF' }).waitFor();
  await waitUntil(() => driveWrites(app).length === 1);
  const [upload, ...rest] = uploads(app);
  assert.deepEqual(rest, []);
  assert.match(upload.bytes.toString('latin1'), /"name":"Faktura-7\.pdf"/);
  assert.equal(driveWrites(app)[0].body.invoice_id, 100);
  assert.equal(driveWrites(app)[0].body.folder_id, FOLDER);
  assert.equal(await app.page.locator('.zb-error').count(), 0);
  assert.deepEqual(app.errors, []);
});

test('utfärda: Drive-fel stoppar inte utfärdandet', async (t) => {
  const app = await openDraft(t, {
    driveFolder: FOLDER, google: { upload: () => ({ status: 403, json: { error: { errors: [{ reason: 'insufficientPermissions' }] } } }) },
  });
  await connectDrive(app, '.zb-invoice[data-state="ready"]');
  await issueDraft(app);
  await app.page.locator('.zb-invoice__status', { hasText: 'Utfärdad' }).waitFor();
  await app.page.getByText(DRIVE_MESSAGE).waitFor();
  assert.equal(app.db.invoices[0].status, 'issued');
  assert.deepEqual(driveWrites(app), []);
});

test('utfärda: utan Drive-anslutning görs inget försök', async (t) => {
  const app = await openDraft(t, { driveFolder: FOLDER });
  await issueDraft(app);
  await app.page.getByRole('button', { name: 'Ladda ned PDF' }).waitFor();
  assert.deepEqual(uploads(app), []);
  assert.deepEqual(driveWrites(app), []);
  assert.equal(await app.page.locator('.zb-error').count(), 0);
});

test('utfärda: när PDF:en misslyckas görs inget försök mot Drive', async (t) => {
  const app = await openDraft(t, {
    driveFolder: FOLDER, hooks: { upload: () => ({ status: 500, json: { message: 'fel' } }) },
  });
  await connectDrive(app, '.zb-invoice[data-state="ready"]');
  await issueDraft(app);
  await app.page.getByText(PDF_FAILED).waitFor();
  assert.deepEqual(uploads(app), []);
});

test('kreditera: kreditfakturan sparas i Drive, fel visas utan att stoppa krediteringen', async (t) => {
  const ok = await open(t, { hash: '#/fakturor/100', ready: '.zb-invoice[data-state="ready"]', entries: NOVEMBER,
    invoices: [{ entryIds: [1, 2], ...ISSUED_NOV }], driveFolder: FOLDER });
  await connectDrive(ok, '.zb-invoice[data-state="ready"]');
  await ok.page.getByRole('button', { name: 'Kreditera', exact: true }).click();
  await ok.page.getByRole('dialog').getByRole('button', { name: 'Kreditera' }).click();
  await ok.page.getByRole('heading', { name: 'Kreditfaktura 8' }).waitFor();
  await waitUntil(() => driveWrites(ok).length === 1);
  assert.match(uploads(ok)[0].bytes.toString('latin1'), /"name":"Kreditfaktura-8\.pdf"/);
  assert.equal(await ok.page.locator('.zb-error').count(), 0);

  const bad = await open(t, { hash: '#/fakturor/100', ready: '.zb-invoice[data-state="ready"]', entries: NOVEMBER,
    invoices: [{ entryIds: [1, 2], ...ISSUED_NOV }], driveFolder: FOLDER,
    google: { upload: () => ({ status: 403, json: { error: { errors: [{ reason: 'insufficientPermissions' }] } } }) } });
  await connectDrive(bad, '.zb-invoice[data-state="ready"]');
  await bad.page.getByRole('button', { name: 'Kreditera', exact: true }).click();
  await bad.page.getByRole('dialog').getByRole('button', { name: 'Kreditera' }).click();
  await bad.page.getByText(CREDIT_DRIVE_MESSAGE).waitFor();
});

const TWO_ISSUED = { entries: NOVEMBER, driveFolder: FOLDER, invoices: [{ entryIds: [1], ...ISSUED_NOV }, { entryIds: [3], ...ISSUED_NOV }] };
const driveLine = (page) => page.locator('.zb-invoices__drive');

test('fakturor: synkraden visar antal och synkar', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const app = await open(t, { ...TWO_ISSUED, hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]',
    google: { upload: async () => { await gate; return { json: { id: 'F1le_Id-0123456789' } }; } } });
  await connectDrive(app, '.zb-invoices[data-state="ready"]');
  const { page } = app;
  await driveLine(page).getByText('2 fakturor finns inte i Drive').waitFor();
  const button = driveLine(page).getByRole('button', { name: 'Synka till Drive' });
  await button.click();
  await page.getByRole('button', { name: 'Synkar…' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Synkar…' }).isDisabled(), true);
  release();
  await driveLine(page).getByRole('status').getByText('Alla fakturor finns i Drive.').waitFor();
  assert.equal(uploads(app).length, 2);
  assert.equal(driveWrites(app).length, 2);
  assert.deepEqual(app.errors, []);
});

test('fakturor: en saknad faktura skrivs i singular', async (t) => {
  const app = await open(t, { ...TWO_ISSUED, hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]' });
  app.db.driveFiles.push({ invoice_id: 100 });
  await app.page.reload();
  await driveLine(app.page).getByText('1 faktura finns inte i Drive').waitFor();
});

test('fakturor: synk som stoppar halvvägs', async (t) => {
  let calls = 0;
  const app = await open(t, { ...TWO_ISSUED, hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]',
    google: { upload: () => (++calls === 1 ? { json: { id: 'F1le_Id-0123456789' } } : { status: 404, json: { error: { message: 'File not found' } } }) } });
  await connectDrive(app, '.zb-invoices[data-state="ready"]');
  const { page } = app;
  await driveLine(page).getByRole('button', { name: 'Synka till Drive' }).click();
  await page.locator('.zb-invoices__drive .zb-error')
    .getByText('Faktura 8 kunde inte sparas i Drive: Mappen hittades inte i Drive. Välj mappen igen i Inställningar.').waitFor();
  await driveLine(page).getByText('1 faktura finns inte i Drive').waitFor();
  assert.equal(driveWrites(app).length, 1);
});

test('fakturor: ett tillfälligt fel när mapparna läses ger ingen synkrad och ritar listan', async (t) => {
  const app = await open(t, { ...TWO_ISSUED, hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]' });
  await app.page.route('**/rest/v1/company_settings?select=invoices_folder_id*', (route) => route.abort('failed'));
  await app.page.reload();
  await app.page.locator('.zb-invoices__table').waitFor();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await app.page.locator('.zb-invoices__drive').count(), 0);
});

test('utfärda: ett tillfälligt fel när mapparna läses stoppar inte utfärdandet och visar Drive-meddelandet', async (t) => {
  const app = await openDraft(t, { driveFolder: FOLDER });
  await connectDrive(app, '.zb-invoice[data-state="ready"]');
  await app.page.route('**/rest/v1/company_settings?select=invoices_folder_id*', (route) => route.abort('failed'));
  await issueDraft(app);
  await app.page.getByText(DRIVE_MESSAGE).waitFor();
  assert.deepEqual(uploads(app), []);
});

test('fakturor: utan 04 ritas listan som vanligt', async (t) => {
  const app = await open(t, { ...TWO_ISSUED, driveTable: false, hash: '#/fakturor', ready: '.zb-invoices[data-state="ready"]' });
  await app.page.locator('.zb-invoices__table').waitFor();
  assert.equal((await listRows(app.page)).length, 2);
  await waitUntil(() => app.requests.some((r) => /invoice_drive_files/.test(r.path)));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(await app.page.locator('.zb-invoices__drive').count(), 0);
});
