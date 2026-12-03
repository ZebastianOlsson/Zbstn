import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A, USER_B } from './helpers.js';

// Testernas "idag": alla fasta faktura- och betaldatum nedan ligger på eller före den dagen.
const TODAY = '2026-12-31';

let db;
before(async () => { db = await freshDb({ today: TODAY }); });
after(async () => { await db?.drop(); });
beforeEach(async () => {
  await db.admin.query(`truncate invoice_specification, invoice_lines, invoices, time_entries, import_batches,
    projects, customers, company_settings restart identity cascade`);
  await db.admin.query("delete from storage.objects where bucket_id = 'fakturor'");
});

const A = () => db.as(USER_A);
const B = () => db.as(USER_B);

const zb = (message) => ({ code: 'ZB400', message });
const denied = { code: '42501' };
const notFound = zb('Fakturan finns inte.');
const frozen = zb('Fakturan är utfärdad och kan inte ändras.');
const ALL_MISSING = ['bolagets namn', 'organisationsnummer', 'momsregistreringsnummer', 'bolagets adress', 'säte',
  'F-skatt', 'betalningsuppgifter', 'kundens namn', 'kundens adress'];
const missing = (list) => zb(`Fyll i följande innan fakturan kan utfärdas: ${list.join(', ')}.`);

// Bolagsuppgifter som räcker för att utfärda, med påhittade värden.
const COMPANY = {
  name: 'Exempelbolaget AB',
  org_number: '000000-0000',
  vat_number: 'SE000000000001',
  address: 'Exempelgatan 1\n123 45 Exempelstad',
  seat: 'Exempelstad',
  f_tax_approved: true,
  bank_name: 'Exempelbanken',
  clearing_number: '1234',
  account_number: '0000000',
};

async function company(s = A(), values = COMPANY) {
  const keys = Object.keys(values);
  await s.q(
    `insert into company_settings (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
    keys.map((k) => values[k]),
  );
}

// Kund AB (100 000 öre/h, med adress) med projekten Löpande (kundens pris) och Utveckling
// (125 000 öre/h), och tre tidposter i november: 240 + 210 min på Löpande och 60 min på Utveckling.
async function setup(s = A(), { address = 'Kundvägen 2\n123 45 Exempelstad' } = {}) {
  const [c] = await s.q(
    `insert into customers (name, hourly_rate_ore, address, org_number, reference)
     values ('Kund AB', 100000, $1, '000000-0000', 'Kund Kundsson') returning id`, [address]);
  const [lop] = await s.q('select id from projects where customer_id = $1', [c.id]);
  const [dev] = await s.q(
    "insert into projects (customer_id, name, hourly_rate_ore) values ($1, 'Utveckling', 125000) returning id", [c.id]);
  const entry = async (date, projectId, minutes, notes = '- Planering') => {
    const [e] = await s.q(
      'insert into time_entries (date, project_id, minutes, notes) values ($1, $2, $3, $4) returning id',
      [date, projectId, minutes, notes],
    );
    return Number(e.id);
  };
  const entries = [
    await entry('2026-11-03', lop.id, 240, '- Möte\n- Planering'),
    await entry('2026-11-04', lop.id, 210),
    await entry('2026-11-05', dev.id, 60, '- Kodgranskning'),
  ];
  return { customerId: Number(c.id), lopId: Number(lop.id), devId: Number(dev.id), entries, entry };
}

async function createDraft(s, customerId, ids, from = '2026-11-01', to = '2026-11-30') {
  const [r] = await s.q(
    'select public.create_draft(p_customer_id => $1, p_from => $2::date, p_to => $3::date, p_entry_ids => $4::bigint[]) as id',
    [customerId, from, to, ids],
  );
  return Number(r.id);
}

async function issue(s, id, date = '2026-12-05', due = '2027-01-04') {
  const [r] = await s.q(
    'select public.issue_invoice(p_invoice_id => $1, p_invoice_date => $2::date, p_due_date => $3::date) as n',
    [id, date, due],
  );
  return Number(r.n);
}

async function credit(s, id, date = '2026-12-05') {
  const [r] = await s.q('select public.credit_invoice(p_invoice_id => $1, p_invoice_date => $2::date) as id', [id, date]);
  return Number(r.id);
}

const readiness = async (s, id) => (await s.q('select public.invoice_readiness(p_invoice_id => $1) as r', [id]))[0].r;
const markPaid = (s, id, date) => s.q('select public.mark_paid(p_invoice_id => $1, p_paid_date => $2::date)', [id, date]);
const unmarkPaid = (s, id) => s.q('select public.unmark_paid(p_invoice_id => $1)', [id]);
const markRefunded = (s, id, date) => s.q('select public.mark_refunded(p_credit_id => $1, p_date => $2::date)', [id, date]);
const unmarkRefunded = (s, id) => s.q('select public.unmark_refunded(p_credit_id => $1)', [id]);
const setPdf = (s, id, path) => s.q('select public.set_invoice_pdf(p_invoice_id => $1, p_path => $2)', [id, path]);
const setNext = (s, n) => s.q('select public.set_next_invoice_number(p_number => $1)', [n]);

async function invoice(id) {
  const { rows: [inv] } = await db.admin.query(
    `select number, status, invoice_date::text, due_date::text, paid_date::text, refunded_date::text,
            period_from::text, period_to::text, issued_at, credits_invoice_id, include_specification, note,
            pdf_path, customer_snapshot, seller_snapshot, vat_rate_percent, amount_ex_vat_ore, vat_ore, rounding_ore, total_ore
     from invoices where id = $1`, [id]);
  const { rows: lines } = await db.admin.query(
    'select project_id, description, minutes, hourly_rate_ore, amount_ore from invoice_lines where invoice_id = $1 order by id',
    [id],
  );
  const { rows: spec } = await db.admin.query(
    'select time_entry_id, date::text, project_name, minutes, notes from invoice_specification where invoice_id = $1 order by id',
    [id],
  );
  const { rows: entries } = await db.admin.query('select id from time_entries where invoice_id = $1 order by id', [id]);
  return {
    ...inv,
    number: inv.number === null ? null : Number(inv.number),
    credits_invoice_id: inv.credits_invoice_id === null ? null : Number(inv.credits_invoice_id),
    totals: [inv.amount_ex_vat_ore, inv.vat_ore, inv.rounding_ore, inv.total_ore].map(Number),
    lines: lines.map((l) => ({
      projectId: Number(l.project_id),
      description: l.description,
      minutes: l.minutes,
      rate: Number(l.hourly_rate_ore),
      amount: Number(l.amount_ore),
    })),
    spec: spec.map((r) => ({ ...r, time_entry_id: Number(r.time_entry_id) })),
    entries: entries.map((e) => Number(e.id)),
  };
}

const rawInvoice = async (id) => (await db.admin.query('select * from invoices where id = $1', [id])).rows[0];
const nextNumber = async (owner = USER_A) => Number(
  (await db.admin.query('select next_invoice_number from company_settings where owner_id = $1', [owner])).rows[0].next_invoice_number);
// Appen kan inte spara ett tomt kundnamn (customers_check), så namnet töms förbi triggrarna.
async function blankCustomerName(customerId) {
  await db.admin.query('begin');
  await db.admin.query('set local session_replication_role = replica');
  await db.admin.query("update customers set name = ' ' where id = $1", [customerId]);
  await db.admin.query('commit');
}

const entryInvoice = async (id) => {
  const { rows: [e] } = await db.admin.query('select invoice_id from time_entries where id = $1', [id]);
  return e.invoice_id === null ? null : Number(e.invoice_id);
};

test('utfärda ger nummer, låser och fryser', async () => {
  await company();
  const { customerId, lopId, devId, entries, entry } = await setup();
  // En tidpost med tidigare datum som skapas sist: specifikationen sorteras på datum och id.
  const early = await entry('2026-11-02', devId, 30, '- Uppstart');
  const id = await createDraft(A(), customerId, [...entries, early]);
  // Summorna räknas om från raderna vid utfärdandet.
  await db.admin.query('update invoices set total_ore = 1, vat_ore = 1 where id = $1', [id]);

  assert.deepEqual(await readiness(A(), id), []);
  assert.equal(await issue(A(), id, '2026-12-05', '2027-01-04'), 1);
  assert.equal(await nextNumber(), 2);

  const inv = await invoice(id);
  assert.equal(inv.number, 1);
  assert.equal(inv.status, 'issued');
  assert.deepEqual([inv.invoice_date, inv.due_date, inv.paid_date], ['2026-12-05', '2027-01-04', null]);
  assert.ok(inv.issued_at instanceof Date);
  assert.deepEqual(inv.customer_snapshot, {
    name: 'Kund AB',
    address: 'Kundvägen 2\n123 45 Exempelstad',
    org_number: '000000-0000',
    vat_number: null,
    reference: 'Kund Kundsson',
  });
  assert.deepEqual(inv.lines, [
    { projectId: lopId, description: 'Konsulttjänster november 2026, Kund AB – Löpande', minutes: 450, rate: 100000, amount: 750000 },
    { projectId: devId, description: 'Konsulttjänster november 2026, Kund AB – Utveckling', minutes: 90, rate: 125000, amount: 187500 },
  ]);
  assert.deepEqual(inv.totals, [937500, 234375, 25, 1171900]);
  assert.deepEqual(inv.spec, [
    { time_entry_id: early, date: '2026-11-02', project_name: 'Utveckling', minutes: 30, notes: '- Uppstart' },
    { time_entry_id: entries[0], date: '2026-11-03', project_name: 'Löpande', minutes: 240, notes: '- Möte\n- Planering' },
    { time_entry_id: entries[1], date: '2026-11-04', project_name: 'Löpande', minutes: 210, notes: '- Planering' },
    { time_entry_id: entries[2], date: '2026-11-05', project_name: 'Utveckling', minutes: 60, notes: '- Kodgranskning' },
  ]);
  assert.deepEqual(inv.entries, [entries[0], entries[1], entries[2], early]);

  // Låst: utkastets RPC:er vägrar och fakturan kan inte utfärdas igen.
  await assert.rejects(
    A().q("select public.update_draft($1, '2026-11-01'::date, '2026-11-30'::date, true, null)", [id]), frozen);
  await assert.rejects(issue(A(), id), zb('Fakturan är redan utfärdad.'));
  assert.equal(await nextNumber(), 2);
  assert.deepEqual(await invoice(id), inv);
});

test('två samtidiga utfärdanden ger ett nummer och ett fel', async () => {
  await company();
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  const c1 = await db.connection();
  const c2 = await db.connection();
  // Varje uppkoppling kör en hel transaktion och håller den öppen en stund efter anropet, så att
  // den andra hinner vänta på låset.
  const attempt = async (c) => {
    await c.query('begin');
    try {
      await c.query('set local role authenticated');
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [USER_A]);
      const { rows: [r] } = await c.query("select public.issue_invoice($1, '2026-12-05'::date, '2027-01-04'::date) as n", [id]);
      await c.query('select pg_sleep(0.3)');
      await c.query('commit');
      return { number: Number(r.n) };
    } catch (err) {
      await c.query('rollback');
      return { error: err };
    }
  };
  // Under tiden ses efter att någon av dem står och väntar på ett lås.
  let running = true;
  const watch = (async () => {
    let waited = false;
    while (running) {
      const { rows: [r] } = await db.admin.query(
        "select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      if (Number(r.n) > 0) waited = true;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return waited;
  })();
  let results;
  try {
    results = await Promise.all([attempt(c1), attempt(c2)]);
  } finally {
    running = false;
    await c1.end();
    await c2.end();
  }
  assert.equal(await watch, true, 'den ena transaktionen väntade aldrig på låset');
  const ok = results.filter((r) => 'number' in r);
  const failed = results.filter((r) => 'error' in r);
  assert.deepEqual(ok, [{ number: 1 }]);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].error.code, 'ZB400');
  assert.equal(failed[0].error.message, 'Fakturan är redan utfärdad.');
  assert.equal(await nextNumber(), 2);
  assert.deepEqual((await db.admin.query('select number from invoices')).rows, [{ number: '1' }]);
});

test('saknade uppgifter listas i ordning', async () => {
  const { customerId, entries } = await setup(A(), { address: ' \n ' });
  const id = await createDraft(A(), customerId, entries);
  await blankCustomerName(customerId);

  // Ingen inställningsrad alls räknas som att allt saknas.
  assert.deepEqual(await readiness(A(), id), ALL_MISSING);
  await assert.rejects(issue(A(), id), missing(ALL_MISSING));

  // Tom text och bara blanksteg räknas som saknat.
  await company(A(), {
    name: '', org_number: '  ', vat_number: null, address: ' \n ', seat: '\t', f_tax_approved: false,
    clearing_number: '1234', account_number: ' ', bankgiro: '', iban: 'SE00 0000', bic: '  ',
  });
  assert.deepEqual(await readiness(A(), id), ALL_MISSING);
  await assert.rejects(issue(A(), id), missing(ALL_MISSING));

  await A().q("update company_settings set org_number = '000000-0000', f_tax_approved = true, account_number = '0000000'");
  await A().q("update customers set name = 'Kund AB', address = 'Kundvägen 2' where id = $1", [customerId]);
  const rest = ['bolagets namn', 'momsregistreringsnummer', 'bolagets adress', 'säte'];
  assert.deepEqual(await readiness(A(), id), rest);
  await assert.rejects(issue(A(), id), missing(rest));

  // Inget nummer förbrukades och fakturan är fortfarande ett utkast.
  assert.equal(await nextNumber(), 1);
  assert.equal((await invoice(id)).status, 'draft');
  await assert.rejects(readiness(A(), 999999), notFound);
});

test('bankgiro räcker som betalningsuppgift', async () => {
  const { clearing_number: _c, account_number: _a, ...withoutBank } = COMPANY;
  await company(A(), { ...withoutBank, bankgiro: '000-0000' });
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  assert.deepEqual(await readiness(A(), id), []);

  const payment = async (values) => {
    await A().q(
      'update company_settings set clearing_number = $1, account_number = $2, bankgiro = $3, iban = $4, bic = $5',
      [values.clearing ?? null, values.account ?? null, values.bankgiro ?? null, values.iban ?? null, values.bic ?? null],
    );
    return readiness(A(), id);
  };
  assert.deepEqual(await payment({}), ['betalningsuppgifter']);
  assert.deepEqual(await payment({ clearing: '1234' }), ['betalningsuppgifter']);
  assert.deepEqual(await payment({ account: '0000000' }), ['betalningsuppgifter']);
  assert.deepEqual(await payment({ clearing: '1234', account: '0000000' }), []);
  assert.deepEqual(await payment({ iban: 'SE0000000000000000000000' }), ['betalningsuppgifter']);
  assert.deepEqual(await payment({ bic: 'EXEMSESS' }), ['betalningsuppgifter']);
  assert.deepEqual(await payment({ iban: 'SE0000000000000000000000', bic: 'EXEMSESS' }), []);
  assert.deepEqual(await payment({ bankgiro: '000-0000' }), []);
  assert.equal(await issue(A(), id), 1);
});

test('e-post krävs inte men F-skatt krävs', async () => {
  await company(A(), { ...COMPANY, f_tax_approved: false });
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  assert.deepEqual(await readiness(A(), id), ['F-skatt']);
  await assert.rejects(issue(A(), id), missing(['F-skatt']));

  await A().q('update company_settings set f_tax_approved = true, email = null');
  await A().q('update customers set email = null where id = $1', [customerId]);
  assert.deepEqual(await readiness(A(), id), []);
  assert.equal(await issue(A(), id), 1);
});

test('fakturadatum före senaste fakturan vägras, även efter kreditfaktura', async () => {
  await company();
  const { customerId, entries } = await setup();
  const first = await createDraft(A(), customerId, [entries[0]]);
  assert.equal(await issue(A(), first, '2026-12-01', '2026-12-31'), 1);

  const second = await createDraft(A(), customerId, [entries[1]]);
  await assert.rejects(issue(A(), second, '2026-11-30', '2026-12-31'),
    zb('Fakturadatumet kan inte vara före 2026-12-01, som är datumet på den senaste fakturan.'));
  await assert.rejects(issue(A(), second, '2026-12-03', '2026-12-02'), zb('Förfallodatumet kan inte vara före fakturadatumet.'));
  await assert.rejects(issue(A(), second, null, '2026-12-31'), zb('Ange fakturadatum.'));
  await assert.rejects(issue(A(), second, '2026-12-03', null), zb('Ange förfallodatum.'));
  // Samma dag som den senaste fakturan går bra, och förfallodatum samma dag som fakturadatum.
  assert.equal(await issue(A(), second, '2026-12-01', '2026-12-01'), 2);

  // Kreditfakturan följer samma regel, och dess datum räknas för nästa faktura.
  await assert.rejects(credit(A(), first, '2026-11-30'),
    zb('Fakturadatumet kan inte vara före 2026-12-01, som är datumet på den senaste fakturan.'));
  await assert.rejects(credit(A(), first, null), zb('Ange fakturadatum.'));
  await credit(A(), first, '2026-12-05');
  const third = await createDraft(A(), customerId, [entries[0], entries[2]]);
  await assert.rejects(issue(A(), third, '2026-12-04', '2026-12-31'),
    zb('Fakturadatumet kan inte vara före 2026-12-05, som är datumet på den senaste fakturan.'));
  assert.equal(await issue(A(), third, '2026-12-05', '2027-01-04'), 4);
  assert.equal(await nextNumber(), 5);

  // Ett utkast i sig räknas inte, och en annan ägares fakturor räknas inte.
  await company(B());
  const mine = await setup(B());
  const own = await createDraft(B(), mine.customerId, mine.entries);
  assert.equal(await issue(B(), own, '2026-11-01', '2026-11-30'), 1);
});

test('utfärda: felen kommer i stegens ordning', async () => {
  const { customerId, entries } = await setup(A(), { address: null });
  const id = await createDraft(A(), customerId, [entries[0]]);
  await blankCustomerName(customerId);
  await A().q('select public.set_draft_entries($1, null, $2::bigint[])', [id, [entries[0]]]);
  // Ingen tid går före saknade uppgifter.
  await assert.rejects(issue(A(), id), zb('Fakturan har ingen tid.'));
  await A().q('select public.set_draft_entries($1, $2::bigint[], null)', [id, [entries[0]]]);
  // Saknade uppgifter går före datumreglerna.
  await assert.rejects(issue(A(), id, null, null), missing(ALL_MISSING));
  await assert.rejects(issue(A(), 999999), notFound);
  assert.equal((await invoice(id)).status, 'draft');
});

test('tid som hamnat utanför perioden följer inte med när fakturan utfärdas', async () => {
  await company();
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  // Som efter en kapplöpning mellan update_draft och ett ändrat datum: tidposten ligger kvar på
  // utkastet trots att datumet är utanför perioden.
  await db.admin.query('begin');
  await db.admin.query('set local session_replication_role = replica');
  await db.admin.query("update time_entries set date = '2026-12-01' where id = $1", [entries[0]]);
  await db.admin.query('commit');
  assert.equal(await entryInvoice(entries[0]), id);

  assert.equal(await issue(A(), id), 1);
  const inv = await invoice(id);
  assert.deepEqual(inv.entries, [entries[1], entries[2]]);
  assert.deepEqual(inv.spec.map((r) => r.time_entry_id), [entries[1], entries[2]]);
  assert.deepEqual(inv.lines.map((l) => l.minutes), [210, 60]);
  assert.deepEqual(inv.totals, [475000, 118750, 50, 593800]);
  assert.equal(await entryInvoice(entries[0]), null);

  // Ligger all tid utanför perioden finns ingen tid kvar att fakturera.
  const other = await createDraft(A(), customerId, [entries[0]], '2026-12-01', '2026-12-31');
  await db.admin.query('begin');
  await db.admin.query('set local session_replication_role = replica');
  await db.admin.query("update time_entries set date = '2027-01-01' where id = $1", [entries[0]]);
  await db.admin.query('commit');
  await assert.rejects(issue(A(), other), zb('Fakturan har ingen tid.'));
  assert.equal(await nextNumber(), 2);
});

test('utfärdad faktura och dess tid kan inte ändras', async () => {
  await company();
  const { customerId, lopId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await issue(A(), id);
  const before = await invoice(id);
  const locked = zb('Tidposten ligger på faktura 1 och kan inte ändras.');

  await assert.rejects(A().q('update time_entries set minutes = 300 where id = $1', [entries[0]]), locked);
  await assert.rejects(A().q("update time_entries set date = '2026-12-01' where id = $1", [entries[1]]), locked);
  await assert.rejects(A().q("update time_entries set notes = 'Ny text' where id = $1", [entries[2]]), locked);
  await assert.rejects(A().q('delete from time_entries where id = $1', [entries[0]]), locked);
  // Inte ens databasens ägare kan ändra tiden eller frigöra den utan kreditfaktura.
  await assert.rejects(db.admin.query('update time_entries set invoice_id = null where id = $1', [entries[0]]), locked);
  await assert.rejects(db.admin.query('delete from time_entries where id = $1', [entries[0]]), locked);
  // Fri tid kan inte läggas på den utfärdade fakturan.
  const [free] = await A().q("insert into time_entries (date, project_id, minutes) values ('2026-11-10', $1, 60) returning id", [lopId]);
  await assert.rejects(db.admin.query('update time_entries set invoice_id = $1 where id = $2', [id, free.id]), frozen);

  // Klienten får inte skriva fakturan alls.
  await assert.rejects(A().q('update invoices set note = $1 where id = $2', ['Ändrad', id]), denied);
  await assert.rejects(A().q('delete from invoices where id = $1', [id]), denied);

  // Fakturan, raderna och specifikationen är frysta även för databasens ägare.
  for (const sql of [
    'update invoices set total_ore = 1 where id = $1',
    'update invoices set note = \'Ändrad\' where id = $1',
    'update invoices set number = 9 where id = $1',
    'update invoices set invoice_date = \'2026-12-06\' where id = $1',
    'update invoices set customer_snapshot = \'{}\' where id = $1',
    'update invoices set status = \'draft\' where id = $1',
    'update invoices set status = \'paid\' where id = $1',
    'update invoices set paid_date = \'2026-12-10\' where id = $1',
    'update invoices set refunded_date = \'2026-12-10\' where id = $1',
    'delete from invoices where id = $1',
    'update invoice_lines set hourly_rate_ore = 1 where invoice_id = $1',
    'delete from invoice_lines where invoice_id = $1',
    'update invoice_specification set notes = \'Ändrad\' where invoice_id = $1',
    'delete from invoice_specification where invoice_id = $1',
    'insert into invoice_specification (owner_id, invoice_id, date, project_name, minutes, notes) select owner_id, id, \'2026-11-10\', \'Löpande\', 60, \'\' from invoices where id = $1',
  ]) {
    await assert.rejects(db.admin.query(sql, [id]), frozen, sql);
  }
  await assert.rejects(db.admin.query(
    "insert into invoice_lines (owner_id, invoice_id, project_id, description, minutes, hourly_rate_ore) values ($1, $2, $3, 'Rad', 60, 1)",
    [USER_A, id, lopId]), frozen);

  // PDF:en kopplas en gång och byts sedan inte ut.
  await db.admin.query("update invoices set pdf_path = 'a.pdf' where id = $1", [id]);
  await assert.rejects(db.admin.query("update invoices set pdf_path = 'b.pdf' where id = $1", [id]), frozen);
  await assert.rejects(db.admin.query('update invoices set pdf_path = null where id = $1', [id]), frozen);
  // Betald och ångra betald går, men bara med betaldatum.
  await db.admin.query("update invoices set status = 'paid', paid_date = '2026-12-10' where id = $1", [id]);
  await assert.rejects(db.admin.query('update invoices set paid_date = null where id = $1', [id]), frozen);
  await db.admin.query("update invoices set status = 'issued', paid_date = null where id = $1", [id]);

  assert.deepEqual({ ...(await invoice(id)), pdf_path: null }, before);
});

test('kreditfaktura: eget nummer, negativa belopp, frigjord tid, originalet oförändrat', async () => {
  await company();
  const { customerId, lopId, devId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await A().q("select public.update_draft($1, '2026-11-01'::date, '2026-11-30'::date, true, 'Enligt avtal.')", [id]);
  await issue(A(), id);
  const original = await rawInvoice(id);
  const originalDoc = await invoice(id);

  const creditId = await credit(A(), id, '2026-12-06');
  assert.notEqual(creditId, id);
  const c = await invoice(creditId);
  assert.deepEqual(
    [c.number, c.status, c.invoice_date, c.due_date, c.paid_date, c.credits_invoice_id, c.include_specification, c.note],
    [2, 'issued', '2026-12-06', null, null, id, false, null],
  );
  assert.ok(c.issued_at instanceof Date);
  assert.deepEqual([c.period_from, c.period_to, c.vat_rate_percent], ['2026-11-01', '2026-11-30', 25]);
  assert.deepEqual(c.customer_snapshot, originalDoc.customer_snapshot);
  assert.deepEqual(c.lines, [
    { projectId: lopId, description: 'Konsulttjänster november 2026, Kund AB – Löpande', minutes: -450, rate: 100000, amount: -750000 },
    { projectId: devId, description: 'Konsulttjänster november 2026, Kund AB – Utveckling', minutes: -60, rate: 125000, amount: -125000 },
  ]);
  assert.deepEqual(c.totals, [-875000, -218750, -50, -1093800]);
  assert.deepEqual(originalDoc.totals, [875000, 218750, 50, 1093800]);
  assert.deepEqual(c.spec, []);
  assert.deepEqual(c.entries, []);
  assert.equal(await nextNumber(), 3);

  // Tiden är frigjord; originalet och dess specifikation är oförändrade.
  for (const e of entries) assert.equal(await entryInvoice(e), null);
  assert.deepEqual(await rawInvoice(id), original);
  assert.deepEqual({ ...(await invoice(id)), entries: originalDoc.entries }, originalDoc);
  assert.deepEqual((await invoice(id)).entries, []);

  await assert.rejects(credit(A(), id, '2026-12-06'), zb('Fakturan är redan krediterad.'));
  await assert.rejects(credit(A(), creditId, '2026-12-06'), zb('En kreditfaktura kan inte krediteras.'));
  const draftId = await createDraft(A(), customerId, entries);
  await assert.rejects(credit(A(), draftId, '2026-12-06'), zb('Fakturan är inte utfärdad.'));
  await assert.rejects(credit(A(), 999999, '2026-12-06'), notFound);
  assert.equal(await nextNumber(), 3);

  // Den frigjorda tiden kan faktureras igen och ändras när den ligger på ett utkast.
  await A().q('update time_entries set minutes = 300 where id = $1', [entries[0]]);
  assert.equal(await issue(A(), draftId, '2026-12-06', '2027-01-05'), 3);

  // Kreditfakturan kontrolleras bara mot bolagets uppgifter.
  await A().q('update customers set address = null where id = $1', [customerId]);
  assert.deepEqual(await readiness(A(), draftId), ['kundens adress']);
  assert.deepEqual(await readiness(A(), creditId), []);
  await A().q("update company_settings set seat = ' '");
  assert.deepEqual(await readiness(A(), creditId), ['säte']);
  await assert.rejects(credit(A(), draftId, '2026-12-06'), missing(['säte']));
  assert.equal(await nextNumber(), 4);
  await A().q("update company_settings set seat = 'Exempelstad'");
  await credit(A(), draftId, '2026-12-06');
  assert.equal(await nextNumber(), 5);
});

test('krediterad faktura kan inte markeras betald', async () => {
  await company();
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await assert.rejects(markPaid(A(), id, '2026-12-10'), zb('Fakturan är inte utfärdad.'));
  await issue(A(), id);
  const creditId = await credit(A(), id, '2026-12-06');

  await assert.rejects(markPaid(A(), id, '2026-12-10'), zb('Fakturan är krediterad.'));
  await assert.rejects(unmarkPaid(A(), id), zb('Fakturan är krediterad.'));
  await assert.rejects(markPaid(A(), creditId, '2026-12-10'), zb('En kreditfaktura kan inte markeras betald.'));
  await assert.rejects(markRefunded(A(), creditId, '2026-12-10'), zb('Det finns inget att återbetala.'));
  await assert.rejects(unmarkRefunded(A(), creditId), zb('Det finns inget att återbetala.'));
  assert.deepEqual([(await invoice(id)).status, (await invoice(id)).paid_date], ['issued', null]);

  // Databasen vägrar också direkt.
  await assert.rejects(
    db.admin.query("update invoices set status = 'paid', paid_date = '2026-12-10' where id = $1", [id]), frozen);
  await assert.rejects(
    db.admin.query("update invoices set status = 'paid', paid_date = '2026-12-10' where id = $1", [creditId]), frozen);
});

test('betald faktura kan krediteras och återbetalas', async () => {
  await company();
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await issue(A(), id);
  await assert.rejects(unmarkPaid(A(), id), zb('Fakturan är inte betald.'));
  await assert.rejects(markPaid(A(), id, null), zb('Ange betaldatum.'));

  await markPaid(A(), id, '2026-12-10');
  assert.deepEqual([(await invoice(id)).status, (await invoice(id)).paid_date], ['paid', '2026-12-10']);
  await assert.rejects(markPaid(A(), id, '2026-12-11'), zb('Fakturan är redan betald.'));
  await unmarkPaid(A(), id);
  assert.deepEqual([(await invoice(id)).status, (await invoice(id)).paid_date], ['issued', null]);
  await markPaid(A(), id, '2026-12-12');

  await assert.rejects(markRefunded(A(), id, '2026-12-20'), zb('Det finns inget att återbetala.'));
  const creditId = await credit(A(), id, '2026-12-15');
  assert.deepEqual([(await invoice(id)).status, (await invoice(id)).paid_date], ['paid', '2026-12-12']);
  await assert.rejects(unmarkPaid(A(), id), zb('Fakturan är krediterad.'));

  const listed = async () => (await A().q(
    'select original_paid, refunded_date::text from invoice_list where id = $1', [creditId]))[0];
  assert.deepEqual(await listed(), { original_paid: true, refunded_date: null });
  await assert.rejects(unmarkRefunded(A(), creditId), zb('Kreditfakturan är inte återbetald.'));
  await assert.rejects(markRefunded(A(), creditId, null), zb('Ange återbetalningsdatum.'));
  await markRefunded(A(), creditId, '2026-12-20');
  assert.deepEqual(await listed(), { original_paid: true, refunded_date: '2026-12-20' });
  await assert.rejects(markRefunded(A(), creditId, '2026-12-21'), zb('Kreditfakturan är redan återbetald.'));
  await unmarkRefunded(A(), creditId);
  assert.deepEqual(await listed(), { original_paid: true, refunded_date: null });
  await markRefunded(A(), creditId, '2026-12-21');
  assert.deepEqual(await listed(), { original_paid: true, refunded_date: '2026-12-21' });
  await assert.rejects(markRefunded(A(), 999999, '2026-12-21'), notFound);
  assert.equal(await nextNumber(), 3);
});

test('kundens nya namn ändrar inte utfärdad faktura', async () => {
  await company();
  const { customerId, lopId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await issue(A(), id);
  const before = await invoice(id);

  await A().q(
    "update customers set name = 'Exempelbolaget AB', address = 'Ny väg 3', reference = 'Någon annan', hourly_rate_ore = 150000 where id = $1",
    [customerId],
  );
  await A().q("update projects set name = 'Förvaltning', hourly_rate_ore = 90000 where id = $1", [lopId]);
  assert.deepEqual(await invoice(id), before);
  assert.equal(before.customer_snapshot.name, 'Kund AB');
});

test('set_invoice_pdf en gång', async () => {
  await company();
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  const path = `${USER_A}/faktura-1.pdf`;
  await assert.rejects(setPdf(A(), id, path), zb('Fakturan är inte utfärdad.'));
  await issue(A(), id);

  await setPdf(A(), id, path);
  const saved = await rawInvoice(id);
  assert.equal(saved.pdf_path, path);
  // Samma sökväg igen (ett nytt försök) gör ingenting.
  await setPdf(A(), id, path);
  assert.deepEqual(await rawInvoice(id), saved);
  await assert.rejects(setPdf(A(), id, `${USER_A}/faktura-2.pdf`), zb('PDF:en är redan sparad.'));
  await assert.rejects(setPdf(A(), id, null), zb('PDF:en är redan sparad.'));
  await assert.rejects(setPdf(A(), 999999, path), notFound);
  assert.equal((await rawInvoice(id)).pdf_path, path);

  // Kreditfakturan får också sin PDF; en tom sökväg vägras.
  const creditId = await credit(A(), id, '2026-12-06');
  await assert.rejects(setPdf(A(), creditId, '  '), zb('Ange sökvägen till PDF:en.'));
  await setPdf(A(), creditId, `${USER_A}/faktura-2.pdf`);
  assert.equal((await rawInvoice(creditId)).pdf_path, `${USER_A}/faktura-2.pdf`);
});

test('fakturadatum efter idag vägras, för faktura och kreditfaktura', async () => {
  await company();
  const { customerId, entries } = await setup();
  const first = await createDraft(A(), customerId, [entries[0]]);
  const future = zb('Fakturadatumet kan inte vara senare än idag.');

  await assert.rejects(issue(A(), first, '2027-01-01', '2027-01-31'), future);
  await assert.rejects(issue(A(), first, '2062-11-30', '2062-12-30'), future);
  assert.equal((await invoice(first)).status, 'draft');
  assert.equal(await nextNumber(), 1);
  // Idag går bra, och förfallodatumet får ligga efter idag.
  assert.equal(await issue(A(), first, TODAY, '2027-01-30'), 1);

  await assert.rejects(credit(A(), first, '2027-01-01'), future);
  assert.equal(await nextNumber(), 2);
  assert.equal((await A().q('select id from invoices where credits_invoice_id = $1', [first])).length, 0);
  await credit(A(), first, TODAY);
  assert.equal(await nextNumber(), 3);

  // Numreringen fortsätter med dagens datum.
  const second = await createDraft(A(), customerId, [entries[1]]);
  assert.equal(await issue(A(), second, TODAY, '2027-01-30'), 3);
});

test('säljarens uppgifter fryses på fakturan och kreditfakturan', async () => {
  await company(A(), {
    ...COMPANY,
    email: 'kund@example.com',
    phone: '000-000 00 00',
    bankgiro: '000-0000',
    iban: 'SE00 0000 0000 0000 0000 0000',
    bic: 'EXEMPEL1',
    invoice_footer: 'Tack för uppdraget.',
  });
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  assert.equal((await invoice(id)).seller_snapshot, null);
  await issue(A(), id);

  const seller = {
    name: 'Exempelbolaget AB',
    address: 'Exempelgatan 1\n123 45 Exempelstad',
    org_number: '000000-0000',
    vat_number: 'SE000000000001',
    seat: 'Exempelstad',
    f_tax_approved: true,
    email: 'kund@example.com',
    phone: '000-000 00 00',
    bank_name: 'Exempelbanken',
    clearing_number: '1234',
    account_number: '0000000',
    bankgiro: '000-0000',
    iban: 'SE00 0000 0000 0000 0000 0000',
    bic: 'EXEMPEL1',
    invoice_footer: 'Tack för uppdraget.',
  };
  assert.deepEqual((await invoice(id)).seller_snapshot, seller);
  const [listed] = await A().q('select seller_snapshot from invoice_list where id = $1', [id]);
  assert.deepEqual(listed.seller_snapshot, seller);

  // Nya bolagsuppgifter ändrar inte den utfärdade fakturan, men kreditfakturan får dem som gäller då.
  await A().q("update company_settings set name = 'Exempelbolaget AB (nytt)', bankgiro = null, invoice_footer = null");
  assert.deepEqual((await invoice(id)).seller_snapshot, seller);
  const creditId = await credit(A(), id, '2026-12-06');
  assert.deepEqual((await invoice(creditId)).seller_snapshot,
    { ...seller, name: 'Exempelbolaget AB (nytt)', bankgiro: null, invoice_footer: null });

  // Ingen, inte ens databasens ägare, kan ändra den frysta kopian.
  for (const target of [id, creditId]) {
    await assert.rejects(
      db.admin.query(`update invoices set seller_snapshot = '{"name": "Annat AB"}' where id = $1`, [target]), frozen);
    await assert.rejects(db.admin.query('update invoices set seller_snapshot = null where id = $1', [target]), frozen);
  }
  await assert.rejects(A().q("update invoices set seller_snapshot = '{}'"), denied);
  assert.deepEqual((await invoice(id)).seller_snapshot, seller);
});

test('set_invoice_pdf kräver fakturans egen sökväg', async () => {
  await company();
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await issue(A(), id);
  const wrong = zb('Sökvägen till PDF:en stämmer inte med fakturan.');
  for (const path of [
    `${USER_A}/faktura-2.pdf`,
    `${USER_B}/faktura-1.pdf`,
    'faktura-1.pdf',
    `${USER_A}/Faktura-1.pdf`,
    `${USER_A}/faktura-1.pdf.pdf`,
    `${USER_A}/annat/faktura-1.pdf`,
    ` ${USER_A}/faktura-1.pdf`,
  ]) {
    await assert.rejects(setPdf(A(), id, path), wrong, path);
  }
  assert.equal((await rawInvoice(id)).pdf_path, null);
  await setPdf(A(), id, `${USER_A}/faktura-1.pdf`);

  // Kreditfakturan har nummer i samma serie och samma slags namn.
  const creditId = await credit(A(), id, '2026-12-06');
  await assert.rejects(setPdf(A(), creditId, `${USER_A}/faktura-1.pdf`), wrong);
  await setPdf(A(), creditId, `${USER_A}/faktura-2.pdf`);
  assert.equal((await rawInvoice(creditId)).pdf_path, `${USER_A}/faktura-2.pdf`);
});

test('fakturalistan visar kundnamnet från fakturan, och utkast kundens nuvarande namn', async () => {
  await company();
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, [entries[0]]);
  await issue(A(), id);
  const creditId = await credit(A(), id, '2026-12-06');
  const draftId = await createDraft(A(), customerId, [entries[1]]);

  await A().q("update customers set name = 'Exempelbolaget AB' where id = $1", [customerId]);
  const rows = await A().q('select id, customer_name from invoice_list order by id');
  assert.deepEqual(rows.map((r) => [Number(r.id), r.customer_name]), [
    [id, 'Kund AB'],
    [creditId, 'Kund AB'],
    [draftId, 'Exempelbolaget AB'],
  ]);
});

test('B kan inte utfärda A:s utkast', async () => {
  await company();
  await company(B());
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);

  await assert.rejects(issue(B(), id), notFound);
  await assert.rejects(readiness(B(), id), notFound);
  assert.equal((await invoice(id)).status, 'draft');
  assert.equal(await nextNumber(USER_B), 1);

  await issue(A(), id);
  await assert.rejects(issue(B(), id), notFound);
  await assert.rejects(markPaid(B(), id, '2026-12-10'), notFound);
  await assert.rejects(unmarkPaid(B(), id), notFound);
  await assert.rejects(credit(B(), id, '2026-12-06'), notFound);
  await assert.rejects(setPdf(B(), id, `${USER_B}/faktura-1.pdf`), notFound);
  await assert.rejects(readiness(B(), id), notFound);
  await markPaid(A(), id, '2026-12-10');
  const creditId = await credit(A(), id, '2026-12-06');
  await assert.rejects(markRefunded(B(), creditId, '2026-12-20'), notFound);
  await assert.rejects(unmarkRefunded(B(), creditId), notFound);
  assert.equal(await nextNumber(USER_B), 1);
  assert.equal(await nextNumber(), 3);
  assert.deepEqual(await B().q('select id from invoices'), []);

  // B:s nummerserie är egen.
  const mine = await setup(B());
  const own = await createDraft(B(), mine.customerId, mine.entries);
  assert.equal(await issue(B(), own, '2026-11-15', '2026-12-15'), 1);
});

test('anon och utan inloggning vägrar, och klienten når inte de interna funktionerna', async () => {
  await company();
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  const notLoggedIn = { code: '42501', message: 'Inte inloggad.' };
  const anon = db.as(null);
  const nobody = db.as('');
  for (const [s, expected] of [[anon, denied], [nobody, notLoggedIn]]) {
    await assert.rejects(readiness(s, id), expected);
    await assert.rejects(issue(s, id), expected);
    await assert.rejects(credit(s, id), expected);
    await assert.rejects(markPaid(s, id, '2026-12-10'), expected);
    await assert.rejects(unmarkPaid(s, id), expected);
    await assert.rejects(markRefunded(s, id, '2026-12-10'), expected);
    await assert.rejects(unmarkRefunded(s, id), expected);
    await assert.rejects(setPdf(s, id, 'x.pdf'), expected);
    await assert.rejects(setNext(s, 5), expected);
  }
  for (const fn of [
    "zb_blank('x')",
    `zb_readiness('${USER_A}', ${customerId})`,
    `zb_require_ready('${USER_A}', ${customerId})`,
    `zb_check_invoice_date('${USER_A}', '2026-12-05')`,
    'zb_today()',
    `zb_seller_snapshot((select s from company_settings s where owner_id = '${USER_A}'))`,
  ]) {
    await assert.rejects(A().q(`select public.${fn}`), denied, fn);
  }
  assert.equal((await invoice(id)).status, 'draft');
});

test('lagringsregler: A kan bara läsa och skriva under sin egen mapp', async () => {
  const { rows: buckets } = await db.admin.query('select id, name, public, file_size_limit, allowed_mime_types from storage.buckets');
  assert.deepEqual(buckets, [
    { id: 'fakturor', name: 'fakturor', public: false, file_size_limit: '5242880', allowed_mime_types: ['application/pdf'] },
  ]);

  const put = (s, name, bucket = 'fakturor') => s.q(
    'insert into storage.objects (bucket_id, name) values ($1, $2) returning name', [bucket, name]);
  const names = async (s) => (await s.q('select name from storage.objects order by name')).map((r) => r.name);

  await put(A(), `${USER_A}/faktura-1.pdf`);
  await put(B(), `${USER_B}/faktura-1.pdf`);
  assert.deepEqual(await names(A()), [`${USER_A}/faktura-1.pdf`]);
  assert.deepEqual(await names(B()), [`${USER_B}/faktura-1.pdf`]);

  await assert.rejects(put(A(), `${USER_B}/faktura-2.pdf`), denied);
  await assert.rejects(put(A(), 'faktura-2.pdf'), denied);
  await assert.rejects(put(A(), `${USER_A}/faktura-2.pdf`, 'kvitton'), denied);
  await assert.rejects(put(db.as(null), `${USER_A}/faktura-2.pdf`), denied);
  assert.deepEqual(await names(db.as(null)), []);

  // Ingen regel för att ändra eller ta bort: inget händer.
  assert.deepEqual(await A().q(
    "update storage.objects set name = $1 where name = $2 returning name", [`${USER_A}/faktura-9.pdf`, `${USER_A}/faktura-1.pdf`]), []);
  assert.deepEqual(await A().q('delete from storage.objects returning name'), []);
  const { rows } = await db.admin.query('select name from storage.objects order by name');
  assert.deepEqual(rows.map((r) => r.name), [`${USER_A}/faktura-1.pdf`, `${USER_B}/faktura-1.pdf`].sort());
});

// En uppkoppling som den inloggade A, i en öppen transaktion.
async function beginAsA() {
  const c = await db.connection();
  await c.query('begin');
  await c.query('set local role authenticated');
  await c.query("select set_config('request.jwt.claim.sub', $1, true)", [USER_A]);
  return c;
}

// Väntar tills uppkopplingen (pid) står och väntar på ett lås.
async function waitForLock(pid) {
  for (let i = 0; ; i++) {
    const { rows: [r] } = await db.admin.query('select wait_event_type from pg_stat_activity where pid = $1', [pid]);
    if (r?.wait_event_type === 'Lock') return;
    if (i > 300) throw new Error('transaktionen väntade aldrig på låset');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const backendPid = async (c) => (await c.query('select pg_backend_pid() as pid')).rows[0].pid;

test('nästa fakturanummer låst efter första fakturan', async () => {
  await company();
  const { customerId, entries } = await setup();
  // Före första fakturan går numret att ändra, och utfärdandet använder det.
  await setNext(A(), 100);
  assert.equal(await nextNumber(), 100);
  await setNext(A(), 42);
  assert.equal(await nextNumber(), 42);
  const id = await createDraft(A(), customerId, entries);
  assert.equal(await issue(A(), id), 42);
  assert.equal(await nextNumber(), 43);

  const locked = zb('Nästa fakturanummer kan inte ändras efter att den första fakturan har utfärdats.');
  await assert.rejects(setNext(A(), 200), locked);
  await assert.rejects(setNext(A(), 43), locked);
  assert.equal(await nextNumber(), 43);

  // Kreditfakturor räknas också: numret förblir låst.
  await credit(A(), id, '2026-12-06');
  await assert.rejects(setNext(A(), 1), locked);
  assert.equal(await nextNumber(), 44);
});

test('nästa fakturanummer under 1 vägras', async () => {
  await company();
  await setNext(A(), 7);
  for (const bad of [0, -5, null]) {
    await assert.rejects(setNext(A(), bad), zb('Fakturanumret måste vara 1 eller högre.'), String(bad));
  }
  assert.equal(await nextNumber(), 7);
  await setNext(A(), 1);
  assert.equal(await nextNumber(), 1);
});

test('nästa fakturanummer: B påverkar inte A', async () => {
  await company();
  const { customerId, entries } = await setup();
  // B har ingen inställningsrad än: den skapas med numret.
  await setNext(B(), 50);
  assert.equal(await nextNumber(USER_B), 50);
  assert.equal(await nextNumber(), 1);

  const id = await createDraft(A(), customerId, entries);
  assert.equal(await issue(A(), id), 1);
  // A:s faktura låser inte B:s nummer, och B:s ändring rör inte A:s.
  await setNext(B(), 60);
  assert.equal(await nextNumber(USER_B), 60);
  assert.equal(await nextNumber(), 2);
  await assert.rejects(setNext(A(), 10),
    zb('Nästa fakturanummer kan inte ändras efter att den första fakturan har utfärdats.'));
});

test('samtidig utfärdning och kreditering numreras i tur och ordning', async () => {
  await company();
  const { customerId, entries } = await setup();
  const first = await createDraft(A(), customerId, [entries[0]]);
  assert.equal(await issue(A(), first), 1);
  const second = await createDraft(A(), customerId, [entries[1]]);

  const c1 = await beginAsA();
  const c2 = await beginAsA();
  try {
    const pid2 = await backendPid(c2); // före anropet: uppkopplingen kör en fråga i taget
    const { rows: [issued] } = await c1.query(
      "select public.issue_invoice($1, '2026-12-05'::date, '2027-01-04'::date) as n", [second]);
    const crediting = c2.query("select public.credit_invoice($1, '2026-12-06'::date) as id", [first]);
    // Krediteringen väntar på låset på inställningsraden tills utfärdandet är klart.
    await waitForLock(pid2);
    await c1.query('commit');
    const { rows: [credited] } = await crediting;
    await c2.query('commit');
    assert.equal(Number(issued.n), 2);
    assert.equal((await invoice(Number(credited.id))).number, 3);
  } finally {
    await c1.end();
    await c2.end();
  }
  const { rows } = await db.admin.query('select number from invoices where number is not null order by number');
  assert.deepEqual(rows.map((r) => Number(r.number)), [1, 2, 3]);
  assert.equal(await nextNumber(), 4);
});

test('offentlig lagringsficka fakturor stoppar körningen', async () => {
  await db.admin.query("update storage.buckets set public = true where id = 'fakturor'");
  try {
    await assert.rejects(db.apply('02_fakturering.sql'), {
      message: 'Lagringsfickan fakturor är offentlig. Gör den privat i Supabase (Storage → fakturor → Edit bucket → stäng av Public bucket) och kör sedan filen igen.',
    });
  } finally {
    await db.admin.query("update storage.buckets set public = false where id = 'fakturor'");
  }
  await db.apply('02_fakturering.sql');
});
