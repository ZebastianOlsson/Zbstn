import test from 'node:test';
import assert from 'node:assert/strict';
import { toDashEntry, loadDashboard, DASH_TIME_SELECT } from '../../js/dashboardData.js';

const row = (fields = {}) => ({
  id: 1, date: '2026-11-02', minutes: 450, project_id: 10, invoice_id: null, invoices: null,
  projects: { customer_id: 1, hourly_rate_ore: null, customers: { name: 'Kund AB', hourly_rate_ore: 100000 } },
  ...fields,
});

test('toDashEntry: kundens pris när projektet saknar eget, och ofakturerad utan faktura', () => {
  assert.deepEqual(toDashEntry(row()), {
    date: '2026-11-02', minutes: 450, projectId: 10, customerId: 1, customerName: 'Kund AB', rateOre: 100000, state: 'unbilled',
  });
});

test('toDashEntry: projektets pris går före kundens', () => {
  const r = row({ projects: { customer_id: 1, hourly_rate_ore: 150000, customers: { name: 'Kund AB', hourly_rate_ore: 100000 } } });
  assert.equal(toDashEntry(r).rateOre, 150000);
});

test('toDashEntry: läget följer fakturans status', () => {
  assert.equal(toDashEntry(row({ invoice_id: 7, invoices: { status: 'draft' } })).state, 'draft');
  assert.equal(toDashEntry(row({ invoice_id: 7, invoices: { status: 'issued' } })).state, 'billed');
  assert.equal(toDashEntry(row({ invoice_id: 7, invoices: { status: 'paid' } })).state, 'billed');
  // Utan fakturans status räknas tiden som fakturerad, som på Tid (isLockedRow).
  assert.equal(toDashEntry(row({ invoice_id: 7, invoices: null })).state, 'billed');
});

test('loadDashboard: en selectAll på tiden med projekt, kund och faktura, en på invoice_list och räkenskapsåret', async () => {
  const calls = [];
  const invoices = [{ id: 5, customer_id: 1, status: 'issued', total_ore: 100 }];
  const api = {
    selectAll: async (table, query) => {
      calls.push([table, query]);
      return table === 'time_entries' ? [row()] : invoices;
    },
    // Bara inställningen: listorna kan bli längre än en sida och läses med selectAll.
    select: async (table) => {
      assert.equal(table, 'company_settings');
      return [{ first_fiscal_year_start: '2026-11-10', first_fiscal_year_end: '2027-02-28' }];
    },
  };
  const data = await loadDashboard(api);
  assert.deepEqual(data, {
    entries: [toDashEntry(row())], invoices, fiscalSetting: { start: '2026-11-10', end: '2027-02-28' },
  });
  assert.deepEqual(calls.map(([table]) => table).sort(), ['invoice_list', 'time_entries']);
  const timeQuery = calls.find(([table]) => table === 'time_entries')[1];
  assert.ok(timeQuery.startsWith(DASH_TIME_SELECT), timeQuery);
  for (const part of ['invoice_id', 'invoices(status)', 'projects(', 'customers(', 'hourly_rate_ore', 'order=id']) {
    assert.ok(timeQuery.includes(part), part);
  }
  assert.match(calls.find(([table]) => table === 'invoice_list')[1], /order=id/);
});
