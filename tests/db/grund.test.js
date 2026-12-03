import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, USER_A, USER_B } from './helpers.js';

let db;
before(async () => { db = await freshDb(); });
after(async () => { await db?.drop(); });
beforeEach(async () => {
  await db.admin.query('truncate time_entries, import_batches, projects, customers, company_settings restart identity cascade');
});

const A = () => db.as(USER_A);
const B = () => db.as(USER_B);

// Skapar en kund som A (eller annan session) och returnerar kundens id och id för projektet Löpande.
async function newCustomer(session, name = 'Kund AB') {
  const [c] = await session.q('insert into customers (name, hourly_rate_ore) values ($1, 100000) returning id', [name]);
  const [p] = await session.q('select id from projects where customer_id = $1', [c.id]);
  return { customerId: c.id, projectId: p.id };
}

const count = async (table) => Number((await db.admin.query(`select count(*) as n from ${table}`)).rows[0].n);

const zb = (message) => ({ code: 'ZB400', message });
const denied = { code: '42501' };

test('RLS: B ser inte A:s kunder och anon ser ingenting', async () => {
  await newCustomer(A());
  assert.equal((await A().q('select name from customers')).length, 1);
  assert.deepEqual(await B().q('select * from customers'), []);
  assert.deepEqual(await B().q('select * from projects'), []);
  await assert.rejects(db.as(null).q('select * from customers'), denied);
  await assert.rejects(db.as(null).q('select * from time_entries'), denied);
});

test('anon kan inte anropa import_diary', async () => {
  await assert.rejects(db.as(null).rpc('import_diary', { p_source_text: 'x', p_sections: [] }), denied);
});

test('ny kund får projektet Löpande', async () => {
  const { customerId } = await newCustomer(A());
  const projects = await A().q('select name, hourly_rate_ore, is_active from projects where customer_id = $1', [customerId]);
  assert.deepEqual(projects, [{ name: 'Löpande', hourly_rate_ore: null, is_active: true }]);
});

test('kundnamn unikt utan skiftläge', async () => {
  await newCustomer(A());
  await assert.rejects(newCustomer(A(), ' kund ab '), zb('Det finns redan en kund som heter kund ab.'));
  const [other] = await A().q("insert into customers (name, hourly_rate_ore) values ('Exempelbolaget AB', 1) returning id");
  await assert.rejects(
    A().q("update customers set name = 'KUND AB' where id = $1", [other.id]),
    zb('Det finns redan en kund som heter KUND AB.'),
  );
  await newCustomer(B(), 'Kund AB'); // en annan ägare får använda samma namn
});

test('kundnamn trimmas och får inte vara tomt', async () => {
  const [c] = await A().q("insert into customers (name, hourly_rate_ore) values ('  Kund AB  ', 1) returning name");
  assert.equal(c.name, 'Kund AB');
  await assert.rejects(newCustomer(A(), '   '), zb('Ange ett namn.'));
});

test('tidpost kräver aktivt projekt', async () => {
  const { customerId, projectId } = await newCustomer(A());
  const insert = (pid) => A().q("insert into time_entries (date, project_id, minutes) values ('2026-11-02', $1, 60)", [pid]);
  await insert(projectId);
  await A().q('update customers set is_active = false where id = $1', [customerId]);
  await assert.rejects(insert(projectId), zb('Välj ett projekt.'));
  await A().q('update customers set is_active = true where id = $1', [customerId]);
  await A().q('update projects set is_active = false where id = $1', [projectId]);
  await assert.rejects(insert(projectId), zb('Välj ett projekt.'));
  // En befintlig post på ett projekt som blivit inaktivt får ändå ändras.
  await A().q("update time_entries set notes = 'Ny text' where project_id = $1", [projectId]);
  await assert.rejects(
    B().q("insert into time_entries (date, project_id, minutes) values ('2026-11-02', $1, 60)", [projectId]),
    zb('Välj ett projekt.'),
  );
});

test('tidpost med 0 minuter vägras', async () => {
  const { projectId } = await newCustomer(A());
  const insert = (minutes) => A().q("insert into time_entries (date, project_id, minutes) values ('2026-11-02', $1, $2)", [projectId, minutes]);
  await assert.rejects(insert(0), zb('Timmar måste vara mellan 0 och 24.'));
  await assert.rejects(insert(1441), zb('Timmar måste vara mellan 0 och 24.'));
  await insert(1440);
  await assert.rejects(A().q('update time_entries set minutes = 0'), zb('Timmar måste vara mellan 0 och 24.'));
});

test('owner_id kan inte sättas till någon annan', async () => {
  await assert.rejects(
    A().q("insert into customers (owner_id, name, hourly_rate_ore) values ($1, 'Kund AB', 100000)", [USER_B]),
    denied,
  );
  assert.equal(await count('customers'), 0);
});

test('updated_at sätts vid ändring', async () => {
  const { customerId } = await newCustomer(A());
  await A().q("update customers set name = 'Kund CD' where id = $1", [customerId]);
  const [c] = await A().q('select created_at < updated_at as changed from customers where id = $1', [customerId]);
  assert.equal(c.changed, true);
});

const day = (date, minutes, notes = '- Planering') => ({ date, minutes, notes });

test('import_diary sparar allt eller inget', async () => {
  const { projectId } = await newCustomer(A());
  await assert.rejects(
    A().rpc('import_diary', {
      p_source_text: 'november',
      p_sections: [
        { project_id: projectId, new_customer_name: null, days: [day('2026-11-02', 480)] },
        { project_id: null, new_customer_name: null, days: [day('2026-11-03', 480), day('2026-11-04', 60)] },
      ],
    }),
    zb('2026-11-03: Välj ett projekt.'),
  );
  await assert.rejects(
    A().rpc('import_diary', {
      p_source_text: 'november',
      p_sections: [{ project_id: projectId, new_customer_name: null, days: [day('2026-11-02', 480), day('2026-11-05', 0)] }],
    }),
    zb('2026-11-05: Timmar måste vara mellan 0 och 24.'),
  );
  assert.equal(await count('time_entries'), 0);
  assert.equal(await count('import_batches'), 0);
});

test('import_diary skapar ny kund med standardtimpris och Löpande', async () => {
  await A().q('insert into company_settings (default_hourly_rate_ore) values (95000)');
  const result = await A().rpc('import_diary', {
    p_source_text: 'oktober och november',
    p_sections: [
      { project_id: null, new_customer_name: ' Kund AB ', days: [day('2026-10-01', 60)] },
      { project_id: null, new_customer_name: 'kund ab', days: [day('2026-11-02', 120, '- Möte\n  - Uppföljning')] },
    ],
  });
  const customers = await A().q('select id, name, hourly_rate_ore from customers');
  assert.deepEqual(customers.map(({ name, hourly_rate_ore }) => ({ name, hourly_rate_ore })), [{ name: 'Kund AB', hourly_rate_ore: '95000' }]);
  const projects = await A().q('select id, name from projects where customer_id = $1', [customers[0].id]);
  assert.deepEqual(projects.map((p) => p.name), ['Löpande']);
  const entries = await A().q('select date::text, project_id, minutes, notes, import_batch_id from time_entries order by date');
  assert.deepEqual(entries, [
    { date: '2026-10-01', project_id: projects[0].id, minutes: 60, notes: '- Planering', import_batch_id: String(result.batch_id) },
    { date: '2026-11-02', project_id: projects[0].id, minutes: 120, notes: '- Möte\n  - Uppföljning', import_batch_id: String(result.batch_id) },
  ]);
  const [batch] = await A().q('select source_text, entry_count, owner_id from import_batches');
  assert.deepEqual(batch, { source_text: 'oktober och november', entry_count: 2, owner_id: USER_A });
});

test('import_diary utan standardtimpris för ny kund', async () => {
  await assert.rejects(
    A().rpc('import_diary', {
      p_source_text: 'x',
      p_sections: [{ project_id: null, new_customer_name: 'Kund AB', days: [day('2026-11-02', 60)] }],
    }),
    zb('Ange standardtimpriset under Inställningar innan en ny kund skapas.'),
  );
  assert.equal(await count('customers'), 0);
});

test('import_diary vägrar ett kundnamn som redan finns', async () => {
  await newCustomer(A());
  await A().q('insert into company_settings (default_hourly_rate_ore) values (95000)');
  await assert.rejects(
    A().rpc('import_diary', {
      p_source_text: 'x',
      p_sections: [{ project_id: null, new_customer_name: 'kund ab', days: [day('2026-11-02', 60)] }],
    }),
    zb('Det finns redan en kund som heter kund ab.'),
  );
});

test('import_diary returnerar antal och minuter', async () => {
  const { projectId } = await newCustomer(A());
  const result = await A().rpc('import_diary', {
    p_source_text: 'x',
    p_sections: [{ project_id: projectId, new_customer_name: null, days: [day('2026-11-02', 450), day('2026-11-03', 420)] }],
  });
  const [batch] = await A().q('select id from import_batches');
  assert.deepEqual(result, { batch_id: Number(batch.id), entry_count: 2, total_minutes: 870 });
});

test('B kan inte importera till A:s projekt', async () => {
  const { projectId } = await newCustomer(A());
  await assert.rejects(
    B().rpc('import_diary', {
      p_source_text: 'x',
      p_sections: [{ project_id: projectId, new_customer_name: null, days: [day('2026-11-02', 60)] }],
    }),
    zb('2026-11-02: Välj ett projekt.'),
  );
  assert.equal(await count('time_entries'), 0);
});

test('klienten kan inte sätta import_batch_id', async () => {
  const { projectId } = await newCustomer(A());
  await A().rpc('import_diary', {
    p_source_text: 'x',
    p_sections: [{ project_id: projectId, new_customer_name: null, days: [day('2026-11-02', 60)] }],
  });
  const [batch] = await A().q('select id from import_batches');
  await assert.rejects(
    A().q("insert into time_entries (date, project_id, minutes, import_batch_id) values ('2026-11-03', $1, 60, $2)", [projectId, batch.id]),
    denied,
  );
  await assert.rejects(A().q('update time_entries set import_batch_id = null'), denied);
  await assert.rejects(A().q("insert into import_batches (source_text, entry_count) values ('x', 0)"), denied);
});

test('inställningar: upsert som inloggad ger en rad och sparar en kolumn i taget', async () => {
  const upsertRate = (ore) => A().q(
    `insert into company_settings (default_hourly_rate_ore) values ($1)
     on conflict (owner_id) do update set default_hourly_rate_ore = excluded.default_hourly_rate_ore`, [ore]);
  const upsertBackup = (ts) => A().q(
    `insert into company_settings (last_backup_at) values ($1)
     on conflict (owner_id) do update set last_backup_at = excluded.last_backup_at`, [ts]);

  await upsertRate(100000);
  await upsertRate(125000);
  let rows = await A().q('select owner_id, default_hourly_rate_ore, last_backup_at from company_settings');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].owner_id, USER_A);
  assert.equal(Number(rows[0].default_hourly_rate_ore), 125000);
  assert.equal(rows[0].last_backup_at, null);

  await upsertBackup('2026-12-03T10:00:00Z');
  rows = await A().q('select default_hourly_rate_ore, last_backup_at from company_settings');
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].default_hourly_rate_ore), 125000);
  assert.equal(rows[0].last_backup_at.toISOString(), '2026-12-03T10:00:00.000Z');

  await upsertRate(90000);
  rows = await A().q('select default_hourly_rate_ore, last_backup_at from company_settings');
  assert.equal(Number(rows[0].default_hourly_rate_ore), 90000);
  assert.equal(rows[0].last_backup_at.toISOString(), '2026-12-03T10:00:00.000Z');
});
