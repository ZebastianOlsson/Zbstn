import test from 'node:test';
import assert from 'node:assert/strict';
import { TIME_SELECT, toTimeRow, projectOptions, monthParam, isLockedRow } from '../../js/timeData.js';

test('TIME_SELECT hämtar projekt, kund och faktura', () => {
  assert.equal(TIME_SELECT,
    'select=id,date,minutes,notes,project_id,projects(name,customer_id,customers(name)),invoice_id,invoices(number,status)');
});

test('isLockedRow: tid på en utfärdad eller betald faktura är låst, på ett utkast inte', () => {
  const row = (invoiceId, invoiceStatus) => ({ id: 1, invoiceId, invoiceStatus });
  assert.equal(isLockedRow(row(null, null)), false);
  assert.equal(isLockedRow(row(3, 'draft')), false);
  assert.equal(isLockedRow(row(3, 'issued')), true);
  assert.equal(isLockedRow(row(3, 'paid')), true);
  // Saknas fakturans status räknas raden som låst: databasen avgör, och den vägrar hellre.
  assert.equal(isLockedRow(row(3, null)), true);
});

test('toTimeRow plattar ut projekt och kund', () => {
  const api = {
    id: 5, date: '2026-12-03', minutes: 450, notes: '- genomgång', project_id: 10,
    projects: { name: 'Löpande', customer_id: 1, customers: { name: 'Kund AB' } },
  };
  assert.deepEqual(toTimeRow(api), {
    id: 5, date: '2026-12-03', minutes: 450, notes: '- genomgång',
    projectId: 10, projectName: 'Löpande', customerId: 1, customerName: 'Kund AB',
    invoiceId: null, invoiceStatus: null, invoiceNumber: null,
  });
});

test('toTimeRow tar med faktura när den finns i svaret', () => {
  const row = toTimeRow({
    id: 6, date: '2026-12-04', minutes: 60, notes: null, project_id: 10, invoice_id: 3,
    projects: { name: 'Löpande', customer_id: 1, customers: { name: 'Kund AB' } },
    invoices: { number: '1001', status: 'issued' },
  });
  assert.equal(row.notes, '');
  assert.equal(row.invoiceId, 3);
  assert.equal(row.invoiceStatus, 'issued');
  assert.equal(row.invoiceNumber, '1001');
});

test('projectOptions tar bara aktiva och sorterar på etiketten', () => {
  const customers = [
    { id: 1, name: 'Kund AB', is_active: true },
    { id: 2, name: 'Exempelbolaget AB', is_active: true },
    { id: 3, name: 'Gamla Kund AB', is_active: false },
  ];
  const projects = [
    { id: 10, customer_id: 1, name: 'Löpande', is_active: true },
    { id: 11, customer_id: 1, name: 'Förstudie', is_active: true },
    { id: 12, customer_id: 1, name: 'Avslutat', is_active: false },
    { id: 20, customer_id: 2, name: 'Löpande', is_active: true },
    { id: 30, customer_id: 3, name: 'Löpande', is_active: true },
  ];
  assert.deepEqual(projectOptions(customers, projects), [
    { id: 20, customerId: 2, label: 'Exempelbolaget AB – Löpande' },
    { id: 11, customerId: 1, label: 'Kund AB – Förstudie' },
    { id: 10, customerId: 1, label: 'Kund AB – Löpande' },
  ]);
});

test('monthParam läser ÅÅÅÅ-MM och faller tillbaka på dagens månad', () => {
  assert.deepEqual(monthParam('2026-11', '2026-12-03'), { year: 2026, month: 11 });
  for (const bad of [undefined, '', '2026-13', '2026-00', '2026-1', 'nov', '2026-11-01', '0000-05']) {
    assert.deepEqual(monthParam(bad, '2026-12-03'), { year: 2026, month: 12 }, String(bad));
  }
});
