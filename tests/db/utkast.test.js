import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A, USER_B } from './helpers.js';

let db;
before(async () => { db = await freshDb(); });
after(async () => { await db?.drop(); });
beforeEach(async () => {
  await db.admin.query(`truncate invoice_specification, invoice_lines, invoices, time_entries, import_batches,
    projects, customers, company_settings restart identity cascade`);
});

const A = () => db.as(USER_A);
const B = () => db.as(USER_B);

const zb = (message) => ({ code: 'ZB400', message });
const denied = { code: '42501' };
const notFound = zb('Fakturan finns inte.');
const issuedError = zb('Fakturan är utfärdad och kan inte ändras.');

// RPC:erna med uttryckliga typer, eftersom helpers rpc() skickar listor som JSON.
async function createDraft(s, customerId, ids, from = '2026-11-01', to = '2026-11-30') {
  const [r] = await s.q(
    'select public.create_draft(p_customer_id => $1, p_from => $2::date, p_to => $3::date, p_entry_ids => $4::bigint[]) as id',
    [customerId, from, to, ids],
  );
  return Number(r.id);
}
const setEntries = (s, invoiceId, add = [], remove = []) => s.q(
  'select public.set_draft_entries(p_invoice_id => $1, p_add => $2::bigint[], p_remove => $3::bigint[])',
  [invoiceId, add, remove],
);
const updateDraft = (s, invoiceId, from, to, includeSpecification = true, note = null) => s.q(
  `select public.update_draft(p_invoice_id => $1, p_from => $2::date, p_to => $3::date,
     p_include_specification => $4, p_note => $5)`,
  [invoiceId, from, to, includeSpecification, note],
);
const deleteDraft = (s, invoiceId) => s.q('select public.delete_draft(p_invoice_id => $1)', [invoiceId]);

// Kund AB (100 000 öre/h) med projekten Löpande (kundens pris) och Utveckling (125 000 öre/h),
// och tre tidposter i november: 240 + 210 min på Löpande och 60 min på Utveckling.
async function setup(s = A(), name = 'Kund AB') {
  const [c] = await s.q('insert into customers (name, hourly_rate_ore) values ($1, 100000) returning id', [name]);
  const [lop] = await s.q('select id from projects where customer_id = $1', [c.id]);
  const [dev] = await s.q(
    "insert into projects (customer_id, name, hourly_rate_ore) values ($1, 'Utveckling', 125000) returning id", [c.id]);
  const entry = async (date, projectId, minutes) => {
    const [e] = await s.q(
      "insert into time_entries (date, project_id, minutes, notes) values ($1, $2, $3, '- Planering') returning id",
      [date, projectId, minutes],
    );
    return Number(e.id);
  };
  const entries = [await entry('2026-11-03', lop.id, 240), await entry('2026-11-04', lop.id, 210), await entry('2026-11-05', dev.id, 60)];
  return { customerId: Number(c.id), lopId: Number(lop.id), devId: Number(dev.id), entries, entry };
}

async function draft(invoiceId) {
  const { rows: [inv] } = await db.admin.query(
    `select status, period_from::text, period_to::text, include_specification, note,
            amount_ex_vat_ore, vat_ore, rounding_ore, total_ore
     from invoices where id = $1`, [invoiceId]);
  const { rows: lines } = await db.admin.query(
    'select project_id, description, minutes, hourly_rate_ore, amount_ore, owner_id from invoice_lines where invoice_id = $1 order by id',
    [invoiceId],
  );
  const { rows: entries } = await db.admin.query('select id from time_entries where invoice_id = $1 order by id', [invoiceId]);
  return {
    ...inv,
    totals: [inv.amount_ex_vat_ore, inv.vat_ore, inv.rounding_ore, inv.total_ore].map(Number),
    lines: lines.map((l) => ({
      projectId: Number(l.project_id),
      description: l.description,
      minutes: l.minutes,
      rate: Number(l.hourly_rate_ore),
      amount: Number(l.amount_ore),
      owner: l.owner_id,
    })),
    entries: entries.map((e) => Number(e.id)),
  };
}

const entryInvoice = async (id) => {
  const { rows: [e] } = await db.admin.query('select invoice_id from time_entries where id = $1', [id]);
  return e.invoice_id === null ? null : Number(e.invoice_id);
};

const markIssued = (invoiceId) => db.admin.query("update invoices set status = 'issued', number = 1 where id = $1", [invoiceId]);

test('utkast grupperar per projekt och pris och sparar summor', async () => {
  const { customerId, lopId, devId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  const d = await draft(id);
  assert.equal(d.status, 'draft');
  assert.deepEqual([d.period_from, d.period_to], ['2026-11-01', '2026-11-30']);
  assert.deepEqual(d.lines, [
    { projectId: lopId, description: 'Konsulttjänster november 2026, Kund AB – Löpande', minutes: 450, rate: 100000, amount: 750000, owner: USER_A },
    { projectId: devId, description: 'Konsulttjänster november 2026, Kund AB – Utveckling', minutes: 60, rate: 125000, amount: 125000, owner: USER_A },
  ]);
  assert.deepEqual(d.totals, [875000, 218750, 50, 1093800]);
  assert.deepEqual(d.entries, entries);
  const [inv] = await A().q('select owner_id, customer_snapshot from invoices where id = $1', [id]);
  assert.deepEqual(inv, { owner_id: USER_A, customer_snapshot: null });
  assert.equal(Number((await db.admin.query('select count(*) as n from invoice_specification')).rows[0].n), 0);
});

test('priset på projektet ändras → utkastet räknas om', async () => {
  const { customerId, lopId, devId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);

  await A().q('update projects set hourly_rate_ore = 150000 where id = $1', [lopId]);
  let d = await draft(id);
  assert.deepEqual(d.lines.map((l) => [l.rate, l.amount]), [[150000, 1125000], [125000, 125000]]);
  assert.deepEqual(d.totals, [1250000, 312500, 0, 1562500]);

  // Utan eget pris gäller kundens.
  await A().q('update projects set hourly_rate_ore = null where id = $1', [lopId]);
  await A().q('update customers set hourly_rate_ore = 120000 where id = $1', [customerId]);
  d = await draft(id);
  assert.deepEqual(d.lines.map((l) => [l.rate, l.amount]), [[120000, 900000], [125000, 125000]]);
  assert.deepEqual(d.totals, [1025000, 256250, 50, 1281300]);

  // Namnen står i radtexten.
  await A().q("update customers set name = 'Exempelbolaget AB' where id = $1", [customerId]);
  await A().q("update projects set name = 'Arkitektur' where id = $1", [devId]);
  d = await draft(id);
  assert.deepEqual(d.lines.map((l) => l.description), [
    'Konsulttjänster november 2026, Exempelbolaget AB – Arkitektur',
    'Konsulttjänster november 2026, Exempelbolaget AB – Löpande',
  ]);
});

test('tidpost flyttas utanför perioden → tas bort från utkastet', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);

  await A().q("update time_entries set date = '2026-11-30' where id = $1", [entries[0]]);
  assert.equal(await entryInvoice(entries[0]), id);

  await A().q("update time_entries set date = '2026-12-01' where id = $1", [entries[0]]);
  assert.equal(await entryInvoice(entries[0]), null);
  const d = await draft(id);
  assert.deepEqual(d.entries, [entries[1], entries[2]]);
  assert.deepEqual(d.lines.map((l) => l.minutes), [210, 60]);
  assert.deepEqual(d.totals, [475000, 118750, 50, 593800]);
});

test('tidpost byter till en annan kunds projekt → tas bort från utkastet', async () => {
  const { customerId, entries } = await setup();
  const [other] = await A().q("insert into customers (name, hourly_rate_ore) values ('Exempelbolaget AB', 90000) returning id");
  const [otherProject] = await A().q('select id from projects where customer_id = $1', [other.id]);
  const id = await createDraft(A(), customerId, entries);

  await A().q('update time_entries set project_id = $1 where id = $2', [otherProject.id, entries[2]]);
  assert.equal(await entryInvoice(entries[2]), null);
  const d = await draft(id);
  assert.deepEqual(d.lines.map((l) => l.minutes), [450]);
  assert.deepEqual(d.totals, [750000, 187500, 0, 937500]);
});

test('tidpost byter projekt hos samma kund → raderna räknas om', async () => {
  const { customerId, lopId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await A().q('update time_entries set project_id = $1 where id = $2', [lopId, entries[2]]);
  assert.equal(await entryInvoice(entries[2]), id);
  const d = await draft(id);
  assert.deepEqual(d.lines.map((l) => [l.minutes, l.rate]), [[510, 100000]]);
});

test('projekt flyttas till en annan kund → dess tid lämnar utkastet', async () => {
  const { customerId, devId, entries } = await setup();
  const [other] = await A().q("insert into customers (name, hourly_rate_ore) values ('Exempelbolaget AB', 90000) returning id");
  const id = await createDraft(A(), customerId, entries);
  await A().q('update projects set customer_id = $1 where id = $2', [other.id, devId]);
  assert.equal(await entryInvoice(entries[2]), null);
  assert.deepEqual((await draft(id)).lines.map((l) => l.minutes), [450]);
});

test('tidpost på utkast byter timmar → raden räknas om', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await A().q('update time_entries set minutes = 300 where id = $1', [entries[0]]);
  const d = await draft(id);
  assert.deepEqual(d.lines.map((l) => [l.minutes, l.amount]), [[510, 850000], [60, 125000]]);
  assert.deepEqual(d.totals, [975000, 243750, 50, 1218800]);
});

test('tidpost på utkast tas bort → raden räknas om', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await A().q('delete from time_entries where id = $1', [entries[2]]);
  const d = await draft(id);
  assert.deepEqual(d.lines.map((l) => l.minutes), [450]);
  assert.deepEqual(d.totals, [750000, 187500, 0, 937500]);
});

test('tidpost redan på utkast kan inte läggas på ett annat', async () => {
  const { customerId, entries } = await setup();
  const first = await createDraft(A(), customerId, [entries[0]]);
  await assert.rejects(createDraft(A(), customerId, entries), zb('Tidposten 2026-11-03 kan inte läggas på fakturan.'));
  const second = await createDraft(A(), customerId, [entries[1]]);
  await assert.rejects(setEntries(A(), second, [entries[0]]), zb('Tidposten 2026-11-03 kan inte läggas på fakturan.'));
  assert.equal(await entryInvoice(entries[0]), first);
  assert.equal(Number((await db.admin.query('select count(*) as n from invoices')).rows[0].n), 2);
});

test('två samtidiga utkast kan inte ta samma tidpost', async () => {
  const { customerId, entries } = await setup();
  const c1 = await db.connection();
  const c2 = await db.connection();
  try {
    const begin = async (c) => {
      await c.query('begin');
      await c.query('set local role authenticated');
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [USER_A]);
    };
    const call = 'select public.create_draft($1, $2::date, $3::date, $4::bigint[]) as id';
    await begin(c1);
    await c1.query(call, [customerId, '2026-11-01', '2026-11-30', [entries[0], entries[1]]]);
    await begin(c2);
    const second = c2.query(call, [customerId, '2026-11-01', '2026-11-30', [entries[1], entries[2]]]).then(
      () => null,
      (err) => err,
    );
    // Vänta tills den andra transaktionen står och väntar på låset.
    for (let i = 0; ; i++) {
      const { rows: [r] } = await db.admin.query(
        "select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      if (Number(r.n) === 1) break;
      if (i > 200) throw new Error('den andra transaktionen väntade aldrig på låset');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await c1.query('commit');
    const err = await second;
    await c2.query('rollback');
    assert.equal(err?.code, 'ZB400');
    assert.equal(err?.message, 'Tidposten 2026-11-04 kan inte läggas på fakturan.');
  } finally {
    await c1.end();
    await c2.end();
  }
  assert.equal(Number((await db.admin.query('select count(*) as n from invoices')).rows[0].n), 1);
  assert.equal(await entryInvoice(entries[2]), null);
});

test('två samtidiga ändringar av tid på samma utkast ger inget dödläge', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  const c1 = await db.connection();
  const c2 = await db.connection();
  const begin = async (c) => {
    await c.query('begin');
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [USER_A]);
  };
  const pid = async (c) => (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
  const waitForLock = async (p) => {
    for (let i = 0; ; i++) {
      const { rows: [r] } = await db.admin.query('select wait_event_type from pg_stat_activity where pid = $1', [p]);
      if (r?.wait_event_type === 'Lock') return;
      if (i > 300) throw new Error('transaktionen väntade aldrig på låset');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  // Ett rådgivande lås (från en tredje uppkoppling) håller den första ändringen kvar mellan
  // radtriggern, som läser fakturan, och ombyggnaden i slutet av satsen. Så hinner den andra
  // ändringen börja under tiden, som när två ändringar råkar köras samtidigt.
  const holder = await db.connection();
  try {
    await holder.query('begin');
    await holder.query('select pg_advisory_xact_lock(1414)');
    await begin(c1);
    await begin(c2);
    const [pid1, pid2] = [await pid(c1), await pid(c2)];
    const first = c1.query(
      `with u as (update time_entries set minutes = 300 where id = $1 returning id)
       select pg_advisory_xact_lock(1414) from u`, [entries[0]]).then(() => null, (err) => err);
    await waitForLock(pid1);
    const second = c2.query('update time_entries set minutes = 90 where id = $1', [entries[2]]).then(() => null, (err) => err);
    await waitForLock(pid2);
    await holder.query('commit');
    const firstError = await first;
    await c1.query(firstError ? 'rollback' : 'commit');
    const secondError = await second;
    await c2.query(secondError ? 'rollback' : 'commit');
    assert.equal(firstError, null, firstError?.message);
    assert.equal(secondError, null, secondError?.message);
  } finally {
    await holder.end();
    await c1.end();
    await c2.end();
  }
  const d = await draft(id);
  assert.deepEqual(d.lines.map((l) => l.minutes), [510, 90]);
  assert.deepEqual(d.entries, entries);
});

test('create_draft: alla fel', async () => {
  const { customerId, lopId, entries, entry } = await setup();
  const [other] = await A().q("insert into customers (name, hourly_rate_ore) values ('Exempelbolaget AB', 90000) returning id");
  const [otherProject] = await A().q('select id from projects where customer_id = $1', [other.id]);
  const otherEntry = await entry('2026-11-06', otherProject.id, 60);
  const lateEntry = await entry('2026-12-01', lopId, 60);

  await assert.rejects(createDraft(A(), 999999, entries), zb('Kunden finns inte.'));
  await assert.rejects(createDraft(A(), customerId, entries, '2026-11-30', '2026-11-01'), zb('Perioden måste börja före den slutar.'));
  await assert.rejects(createDraft(A(), customerId, entries, null, '2026-11-01'), zb('Perioden måste börja före den slutar.'));
  await assert.rejects(createDraft(A(), customerId, []), zb('Välj minst en tidpost.'));
  await assert.rejects(createDraft(A(), customerId, null), zb('Välj minst en tidpost.'));
  await assert.rejects(createDraft(A(), customerId, [entries[0], otherEntry]), zb('Tidposten 2026-11-06 kan inte läggas på fakturan.'));
  await assert.rejects(createDraft(A(), customerId, [entries[0], lateEntry]), zb('Tidposten 2026-12-01 kan inte läggas på fakturan.'));
  await assert.rejects(createDraft(A(), customerId, entries, '2026-11-04', '2026-11-30'), zb('Tidposten 2026-11-03 kan inte läggas på fakturan.'));
  await assert.rejects(createDraft(A(), customerId, [entries[0], 999999]), zb('Tidposten finns inte.'));
  assert.equal(Number((await db.admin.query('select count(*) as n from invoices')).rows[0].n), 0);

  // En dag räcker som period.
  const id = await createDraft(A(), customerId, [entries[0]], '2026-11-03', '2026-11-03');
  assert.deepEqual((await draft(id)).lines.map((l) => l.description), ['Konsulttjänster 2026-11-03 – 2026-11-03, Kund AB – Löpande']);
});

test('set_draft_entries lägger till och tar bort tid', async () => {
  const { customerId, entries, entry, lopId } = await setup();
  const id = await createDraft(A(), customerId, [entries[0]]);
  await setEntries(A(), id, [entries[1], entries[2]]);
  assert.deepEqual((await draft(id)).totals, [875000, 218750, 50, 1093800]);

  await setEntries(A(), id, [], [entries[2]]);
  let d = await draft(id);
  assert.deepEqual(d.entries, [entries[0], entries[1]]);
  assert.deepEqual(d.lines.map((l) => l.minutes), [450]);
  assert.equal(await entryInvoice(entries[2]), null);

  // Samma anrop igen (t.ex. efter ett nätfel) ger samma resultat.
  await setEntries(A(), id, [entries[1]], [entries[2]]);
  assert.deepEqual((await draft(id)).entries, [entries[0], entries[1]]);

  // Allt kan tas bort; utkastet finns kvar utan rader.
  await setEntries(A(), id, null, [entries[0], entries[1]]);
  d = await draft(id);
  assert.deepEqual([d.entries, d.lines, d.totals], [[], [], [0, 0, 0, 0]]);

  const late = await entry('2026-12-01', lopId, 60);
  await assert.rejects(setEntries(A(), id, [late]), zb('Tidposten 2026-12-01 kan inte läggas på fakturan.'));
  await assert.rejects(setEntries(A(), id, [999999]), zb('Tidposten finns inte.'));
  await assert.rejects(setEntries(A(), 999999, [entries[0]]), notFound);
});

test('update_draft ändrar period, anteckning och specifikation', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await updateDraft(A(), id, '2026-11-04', '2026-11-20', false, '  Enligt avtal.  ');
  const d = await draft(id);
  assert.deepEqual([d.period_from, d.period_to, d.include_specification, d.note], ['2026-11-04', '2026-11-20', false, 'Enligt avtal.']);
  assert.deepEqual(d.entries, [entries[1], entries[2]]);
  assert.equal(await entryInvoice(entries[0]), null);
  assert.deepEqual(d.lines.map((l) => l.description), [
    'Konsulttjänster 2026-11-04 – 2026-11-20, Kund AB – Löpande',
    'Konsulttjänster 2026-11-04 – 2026-11-20, Kund AB – Utveckling',
  ]);

  await updateDraft(A(), id, '2026-11-01', '2026-11-30', true, '   ');
  const again = await draft(id);
  assert.deepEqual([again.include_specification, again.note], [true, null]);
  assert.equal(again.lines[0].description, 'Konsulttjänster november 2026, Kund AB – Löpande');

  await assert.rejects(updateDraft(A(), id, '2026-11-30', '2026-11-01'), zb('Perioden måste börja före den slutar.'));
  await assert.rejects(updateDraft(A(), 999999, '2026-11-01', '2026-11-30'), notFound);
});

test('delete_draft frigör tiden', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await deleteDraft(A(), id);
  for (const e of entries) assert.equal(await entryInvoice(e), null);
  for (const t of ['invoices', 'invoice_lines']) {
    assert.equal(Number((await db.admin.query(`select count(*) as n from ${t}`)).rows[0].n), 0, t);
  }
  // Tiden kan läggas på ett nytt utkast.
  await createDraft(A(), customerId, entries);
  await assert.rejects(deleteDraft(A(), 999999), notFound);
});

test('utfärdad faktura: RPC:erna vägrar och tid och priser ändrar den inte', async () => {
  const { customerId, lopId, entries, entry } = await setup();
  const id = await createDraft(A(), customerId, entries);
  await markIssued(id);
  const before = await draft(id);
  const free = await entry('2026-11-10', lopId, 60);

  await assert.rejects(setEntries(A(), id, [free]), issuedError);
  await assert.rejects(setEntries(A(), id, [], [entries[0]]), issuedError);
  await assert.rejects(updateDraft(A(), id, '2026-11-01', '2026-11-30'), issuedError);
  await assert.rejects(deleteDraft(A(), id), issuedError);
  await db.admin.query("update invoices set status = 'paid', paid_date = '2026-12-01' where id = $1", [id]);
  await assert.rejects(deleteDraft(A(), id), issuedError);

  // Triggrarna rör bara utkast, och tiden på en utfärdad faktura är låst.
  await A().q('update projects set hourly_rate_ore = 150000 where id = $1', [lopId]);
  await A().q("update customers set name = 'Exempelbolaget AB' where id = $1", [customerId]);
  const locked = zb('Tidposten ligger på faktura 1 och kan inte ändras.');
  await assert.rejects(A().q('update time_entries set minutes = 300 where id = $1', [entries[0]]), locked);
  await assert.rejects(A().q("update time_entries set date = '2026-12-01' where id = $1", [entries[1]]), locked);
  const after = await draft(id);
  assert.deepEqual([after.lines, after.totals, after.entries], [before.lines, before.totals, before.entries]);
});

test('B kan inte se eller ändra A:s utkast', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, entries);
  const mine = await setup(B());

  for (const t of ['invoices', 'invoice_lines', 'invoice_specification', 'invoice_list']) {
    assert.deepEqual(await B().q(`select * from ${t}`), [], t);
  }
  await assert.rejects(setEntries(B(), id, [mine.entries[0]]), notFound);
  await assert.rejects(setEntries(B(), id, [], [entries[0]]), notFound);
  await assert.rejects(updateDraft(B(), id, '2026-11-01', '2026-11-30'), notFound);
  await assert.rejects(deleteDraft(B(), id), notFound);
  await assert.rejects(createDraft(B(), customerId, mine.entries), zb('Kunden finns inte.'));
  await assert.rejects(createDraft(B(), mine.customerId, [entries[0]]), zb('Tidposten finns inte.'));

  const d = await draft(id);
  assert.deepEqual(d.entries, entries);
  assert.equal(d.lines.length, 2);
  // B:s eget utkast får B som ägare på fakturan och raderna.
  const own = await createDraft(B(), mine.customerId, mine.entries);
  assert.deepEqual([...new Set((await draft(own)).lines.map((l) => l.owner))], [USER_B]);
  assert.equal((await A().q('select id from invoices')).length, 1);
});

test('klienten kan inte skriva fakturatabeller eller invoice_id direkt', async () => {
  const { customerId, lopId, entries } = await setup();
  const id = await createDraft(A(), customerId, [entries[0]]);
  const a = A();
  await assert.rejects(a.q("insert into invoices (customer_id, period_from, period_to) values ($1, '2026-11-01', '2026-11-30')", [customerId]), denied);
  await assert.rejects(a.q('update invoices set total_ore = 1 where id = $1', [id]), denied);
  await assert.rejects(a.q("update invoices set status = 'paid' where id = $1", [id]), denied);
  await assert.rejects(a.q('delete from invoices where id = $1', [id]), denied);
  await assert.rejects(
    a.q("insert into invoice_lines (invoice_id, project_id, description, minutes, hourly_rate_ore) values ($1, $2, 'Rad', 60, 1)", [id, lopId]),
    denied,
  );
  await assert.rejects(a.q('update invoice_lines set hourly_rate_ore = 1'), denied);
  await assert.rejects(a.q('delete from invoice_lines'), denied);
  await assert.rejects(
    a.q("insert into invoice_specification (invoice_id, date, project_name, minutes, notes) values ($1, '2026-11-03', 'Löpande', 60, '')", [id]),
    denied,
  );
  await assert.rejects(a.q('update time_entries set invoice_id = $1 where id = $2', [id, entries[1]]), denied);
  await assert.rejects(a.q('update time_entries set invoice_id = null where id = $1', [entries[0]]), denied);
  await assert.rejects(
    a.q("insert into time_entries (date, project_id, minutes, invoice_id) values ('2026-11-10', $1, 60, $2)", [lopId, id]),
    denied,
  );
  await assert.rejects(a.q('update company_settings set next_invoice_number = 5'), denied);
  await assert.rejects(a.q('insert into company_settings (next_invoice_number) values (5)'), denied);
  for (const fn of [
    'zb_totals(1, 25)',
    "zb_period_text('2026-11-01', '2026-11-30')",
    `zb_effective_rate(${lopId})`,
    `zb_rebuild_draft(${id})`,
  ]) {
    await assert.rejects(a.q(`select public.${fn}`), denied, fn);
  }
  // A kan läsa sitt utkast och skriva de nya uppgifterna om bolaget och kunden.
  assert.equal((await a.q('select id from invoice_list')).length, 1);
  assert.equal((await a.q('select invoice_id from time_entries where id = $1', [entries[0]]))[0].invoice_id, String(id));
  await a.q(`insert into company_settings (name, org_number, vat_number, address, seat, email, phone, bank_name,
      clearing_number, account_number, bankgiro, iban, bic, invoice_footer, f_tax_approved)
    values ('Exempelbolaget AB', '000000-0000', 'SE000000000001', 'Exempelgatan 1', 'Exempelstad', 'kund@example.com',
      null, 'Exempelbanken', '1234', '0000000', '000-0000', null, null, null, true)`);
  await a.q("update company_settings set seat = 'Exempelstad'");
  const [settings] = await a.q('select next_invoice_number, f_tax_approved from company_settings');
  assert.deepEqual(settings, { next_invoice_number: '1', f_tax_approved: true });
  await a.q(`update customers set org_number = '000000-0000', vat_number = 'SE000000000001',
    address = 'Exempelgatan 1', reference = 'Kund', email = 'kund@example.com' where id = $1`, [customerId]);
});

test('anon får ingenting och utan inloggning vägrar RPC:erna', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, [entries[0]]);
  const anon = db.as(null);
  for (const t of ['invoices', 'invoice_lines', 'invoice_specification', 'invoice_list']) {
    await assert.rejects(anon.q(`select * from ${t}`), denied, t);
  }
  await assert.rejects(createDraft(anon, customerId, entries), denied);
  await assert.rejects(setEntries(anon, id, [entries[1]]), denied);
  await assert.rejects(updateDraft(anon, id, '2026-11-01', '2026-11-30'), denied);
  await assert.rejects(deleteDraft(anon, id), denied);

  const nobody = db.as(''); // authenticated utan användar-id
  const notLoggedIn = { code: '42501', message: 'Inte inloggad.' };
  await assert.rejects(createDraft(nobody, customerId, entries), notLoggedIn);
  await assert.rejects(setEntries(nobody, id, [entries[1]]), notLoggedIn);
  await assert.rejects(updateDraft(nobody, id, '2026-11-01', '2026-11-30'), notLoggedIn);
  await assert.rejects(deleteDraft(nobody, id), notLoggedIn);
});

test('invoice_list visar kund och kreditkopplingar', async () => {
  const { customerId, entries } = await setup();
  const id = await createDraft(A(), customerId, [entries[0]]);
  const list = async () => (await A().q(
    `select id, customer_name, status, is_credit_note, is_credited, credited_by_id, credited_by_number,
            credits_number, original_paid, total_ore
     from invoice_list order by id`)).map((r) => ({ ...r, id: Number(r.id) }));

  assert.deepEqual(await list(), [{
    id, customer_name: 'Kund AB', status: 'draft', is_credit_note: false, is_credited: false,
    credited_by_id: null, credited_by_number: null, credits_number: null, original_paid: false, total_ore: '500000',
  }]);

  await db.admin.query("update invoices set status = 'paid', number = 7, paid_date = '2026-12-01' where id = $1", [id]);
  const { rows: [credit] } = await db.admin.query(
    `insert into invoices (owner_id, customer_id, number, period_from, period_to, status, credits_invoice_id)
     values ($1, $2, 8, '2026-11-01', '2026-11-30', 'issued', $3) returning id`, [USER_A, customerId, id]);
  const creditId = Number(credit.id);
  assert.deepEqual(await list(), [
    {
      id, customer_name: 'Kund AB', status: 'paid', is_credit_note: false, is_credited: true,
      credited_by_id: String(creditId), credited_by_number: '8', credits_number: null, original_paid: false, total_ore: '500000',
    },
    {
      id: creditId, customer_name: 'Kund AB', status: 'issued', is_credit_note: true, is_credited: false,
      credited_by_id: null, credited_by_number: null, credits_number: '7', original_paid: true, total_ore: '0',
    },
  ]);
  // En kreditfaktura på ett obetalt original. (En krediterad faktura byter aldrig betalstatus.)
  const second = await createDraft(A(), customerId, [entries[1]]);
  await db.admin.query("update invoices set status = 'issued', number = 9 where id = $1", [second]);
  await db.admin.query(
    `insert into invoices (owner_id, customer_id, number, period_from, period_to, status, credits_invoice_id)
     values ($1, $2, 10, '2026-11-01', '2026-11-30', 'issued', $3)`, [USER_A, customerId, second]);
  const rows = await list();
  assert.deepEqual(rows.map((r) => [r.is_credit_note, r.is_credited, r.original_paid]), [
    [false, true, false], [true, false, true], [false, true, false], [true, false, false],
  ]);
});
