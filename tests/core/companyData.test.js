import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMoneyTabs, loadCalendar, loadGoals, loadAssignments, BALANCE_TAB, TAX_TAB, CALENDAR_TAB, GOALS_TAB, ASSIGNMENTS_TAB } from '../../js/companyData.js';
import { GoogleError } from '../../js/google.js';

const SHEET_ID = 'AbC_123-xyzAbC_123-xyz';
const fakeApi = (sheetId = SHEET_ID) => ({
  select: async (table) => {
    assert.equal(table, 'company_settings');
    return [{ google_sheet_id: sheetId, receipts_folder_id: null }];
  },
});
const fakeGoogle = ({ configured = true, connected = true, tabs = {} } = {}) => {
  const calls = [];
  return {
    calls,
    isConfigured: () => configured,
    isConnected: () => connected,
    readSheet: async (sheetId, tab) => {
      calls.push([sheetId, tab]);
      const value = tabs[tab];
      if (value instanceof Error) throw value;
      return value;
    },
  };
};

const BALANCE = [['Datum', 'Saldo'], ['2026-12-01', 150000]];
const TAX = [['Datum', 'Belopp', 'Avser', 'År'], ['2026-11-12', 5000, 'Preliminärskatt', 2026]];
const CALENDAR = [['Datum', 'Vad'], ['2027-02-12', 'Momsdeklaration']];
const TODAY = '2026-12-11';

test('flikarnas namn', () => {
  assert.deepEqual([BALANCE_TAB, TAX_TAB, CALENDAR_TAB], ['Saldo', 'Skatt', 'Bolagskalender']);
});

test('GOALS_TAB', () => {
  assert.equal(GOALS_TAB, 'Mål');
});

for (const [name, load] of [
  ['loadMoneyTabs', (api, g) => loadMoneyTabs(api, g, TODAY)],
  ['loadCalendar', (api, g) => loadCalendar(api, g)],
  ['loadGoals', (api, g) => loadGoals(api, g)],
  ['loadAssignments', (api, g) => loadAssignments(api, g)],
]) {
  test(`${name}: not_configured utan ark`, async () => {
    assert.deepEqual(await load(fakeApi(null), fakeGoogle()), { status: 'not_configured', missing: ['sheet'] });
  });
  test(`${name}: not_configured utan klient-id`, async () => {
    assert.deepEqual(await load(fakeApi(), fakeGoogle({ configured: false })), { status: 'not_configured', missing: ['google'] });
  });
  test(`${name}: not_connected`, async () => {
    assert.deepEqual(await load(fakeApi(), fakeGoogle({ connected: false })), { status: 'not_connected' });
  });
  test(`${name}: GoogleError('expired') blir error`, async () => {
    const err = new GoogleError('expired');
    const g = fakeGoogle({ tabs: { Saldo: err, Skatt: err, Bolagskalender: err, Mål: err, Uppdrag: err } });
    assert.deepEqual(await load(fakeApi(), g), { status: 'error', error: err });
  });
  test(`${name}: TypeError kastas vidare`, async () => {
    const err = new TypeError('fel');
    const g = fakeGoogle({ tabs: { Saldo: err, Skatt: err, Bolagskalender: err, Mål: err, Uppdrag: err } });
    await assert.rejects(load(fakeApi(), g), TypeError);
  });
}

test('loadMoneyTabs: ok med tolkade rader och exakta flikar', async () => {
  const g = fakeGoogle({ tabs: { Saldo: BALANCE, Skatt: TAX } });
  const result = await loadMoneyTabs(fakeApi(), g, TODAY);
  assert.equal(result.status, 'ok');
  assert.equal(result.balance.rows.length, 1);
  assert.equal(result.balance.rows[0].ore, 15000000);
  assert.equal(result.tax.rows.length, 1);
  assert.deepEqual(result.balance.problems, []);
  assert.deepEqual(result.tax.problems, []);
  assert.deepEqual(g.calls.map(([, tab]) => tab).sort(), ['Saldo', 'Skatt']);
  assert.ok(g.calls.every(([id]) => id === SHEET_ID));
});

test('loadMoneyTabs: saknad flik Skatt', async () => {
  const g = fakeGoogle({ tabs: { Saldo: BALANCE, Skatt: new GoogleError('missing_tab') } });
  assert.deepEqual(await loadMoneyTabs(fakeApi(), g, TODAY), { status: 'missing_tab', tab: 'Skatt' });
});

test('loadMoneyTabs: båda saknas ger Saldo', async () => {
  const e = () => new GoogleError('missing_tab');
  const g = fakeGoogle({ tabs: { Saldo: e(), Skatt: e() } });
  assert.deepEqual(await loadMoneyTabs(fakeApi(), g, TODAY), { status: 'missing_tab', tab: 'Saldo' });
});

test('loadMoneyTabs: saknade rubriker', async () => {
  const g = fakeGoogle({ tabs: { Saldo: BALANCE, Skatt: [['Datum', 'Belopp']] } });
  assert.deepEqual(await loadMoneyTabs(fakeApi(), g, TODAY), { status: 'missing_headers', tab: 'Skatt', missingHeaders: ['Avser', 'År'] });
});

test('loadCalendar: ok', async () => {
  const g = fakeGoogle({ tabs: { Bolagskalender: CALENDAR } });
  const result = await loadCalendar(fakeApi(), g);
  assert.equal(result.status, 'ok');
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].what, 'Momsdeklaration');
  assert.deepEqual(result.problems, []);
  assert.deepEqual(g.calls, [[SHEET_ID, 'Bolagskalender']]);
});

test('loadCalendar: saknad flik och saknade rubriker', async () => {
  const missing = fakeGoogle({ tabs: { Bolagskalender: new GoogleError('missing_tab') } });
  assert.deepEqual(await loadCalendar(fakeApi(), missing), { status: 'missing_tab', tab: 'Bolagskalender' });
  const headers = fakeGoogle({ tabs: { Bolagskalender: [['Datum']] } });
  assert.deepEqual(await loadCalendar(fakeApi(), headers), { status: 'missing_headers', tab: 'Bolagskalender', missingHeaders: ['Vad'] });
});

test('loadGoals: ok', async () => {
  const g = fakeGoogle({ tabs: { Mål: [['År', 'Intäktsmål'], [2026, 1000]] } });
  const result = await loadGoals(fakeApi(), g);
  assert.equal(result.status, 'ok');
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].year, 2026);
  assert.equal(result.rows[0].revenueOre, 100000);
  assert.deepEqual(g.calls, [[SHEET_ID, 'Mål']]);
});

test('loadGoals: saknad flik och saknade rubriker', async () => {
  const missing = fakeGoogle({ tabs: { Mål: new GoogleError('missing_tab') } });
  assert.deepEqual(await loadGoals(fakeApi(), missing), { status: 'missing_tab', tab: 'Mål' });
  const headers = fakeGoogle({ tabs: { Mål: [['Intäktsmål']] } });
  assert.deepEqual(await loadGoals(fakeApi(), headers), { status: 'missing_headers', tab: 'Mål', missingHeaders: ['År'] });
});

test('ASSIGNMENTS_TAB', () => {
  assert.equal(ASSIGNMENTS_TAB, 'Uppdrag');
});

test('loadAssignments: ok', async () => {
  const g = fakeGoogle({ tabs: { Uppdrag: [['Kund', 'Slut'], ['Kund AB', '2027-01-31']] } });
  const result = await loadAssignments(fakeApi(), g);
  assert.equal(result.status, 'ok');
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(g.calls, [[SHEET_ID, 'Uppdrag']]);
});

test('loadAssignments: saknad flik och saknad rubrik Slut', async () => {
  const missing = fakeGoogle({ tabs: { Uppdrag: new GoogleError('missing_tab') } });
  assert.deepEqual(await loadAssignments(fakeApi(), missing), { status: 'missing_tab', tab: 'Uppdrag' });
  const headers = fakeGoogle({ tabs: { Uppdrag: [['Kund']] } });
  assert.deepEqual(await loadAssignments(fakeApi(), headers), { status: 'missing_headers', tab: 'Uppdrag', missingHeaders: ['Slut'] });
});
