import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VAT_RATE_PERCENT, STATUS_LABEL, lineAmount, invoiceTotals, periodText, lineDescription,
  paymentTermsText, previousMonth, dueDate, displayStatus, billingLabel, countsAsRevenue,
} from '../../js/core/invoice.js';

const readJson = (name) => JSON.parse(readFileSync(new URL(`../vectors/${name}`, import.meta.url), 'utf8'));
const math = readJson('invoice-math.json');
const periods = readJson('period-text.json');
const neg = (n) => (n === 0 ? 0 : -n);

test('momssats är 25 procent', () => assert.equal(VAT_RATE_PERCENT, 25));

for (const v of math.lines) {
  test(`lineAmount ${v.minutes} min à ${v.rate} öre`, () => {
    assert.equal(lineAmount(v.minutes, v.rate), v.amount);
    assert.equal(lineAmount(neg(v.minutes), v.rate), neg(v.amount), 'negerad tid ger exakt spegelbild');
  });
}

for (const v of math.totals) {
  const expected = { exVat: v.exVat, vat: v.vat, rounding: v.rounding, total: v.total };
  test(`invoiceTotals [${v.amounts}]`, () => {
    const t = invoiceTotals(v.amounts);
    assert.deepEqual(t, expected);
    for (const n of Object.values(t)) assert.ok(Number.isSafeInteger(n));
    assert.deepEqual(invoiceTotals(v.amounts.map(neg)), {
      exVat: neg(v.exVat), vat: neg(v.vat), rounding: neg(v.rounding), total: neg(v.total),
    }, 'negerade belopp ger exakt spegelbild');
  });
}

test('invoiceTotals med annan momssats', () => {
  assert.deepEqual(invoiceTotals([10000], 0), { exVat: 10000, vat: 0, rounding: 0, total: 10000 });
  assert.deepEqual(invoiceTotals([10000], 12), { exVat: 10000, vat: 1200, rounding: 0, total: 11200 });
});

for (const v of periods) {
  test(`periodText ${v.from}–${v.to}`, () => assert.equal(periodText(v.from, v.to), v.text));
}

test('lineDescription', () => {
  assert.equal(lineDescription('2026-11-01', '2026-11-30', 'Kund AB', 'Löpande'),
    'Konsulttjänster november 2026, Kund AB – Löpande');
  assert.equal(lineDescription('2026-11-03', '2026-11-14', 'Kund AB', 'Löpande'),
    'Konsulttjänster 2026-11-03 – 2026-11-14, Kund AB – Löpande');
});

test('paymentTermsText', () => {
  assert.equal(paymentTermsText('2026-12-03', '2027-01-02'), '30 dagar');
  assert.equal(paymentTermsText('2026-12-03', '2026-12-04'), '1 dag');
  assert.equal(paymentTermsText('2026-12-03', '2026-12-03'), '0 dagar');
});

test('paymentTermsText är opåverkad av sommartidsbyte', () => {
  assert.equal(paymentTermsText('2026-03-20', '2026-04-03'), '14 dagar');
  assert.equal(paymentTermsText('2026-10-20', '2026-11-03'), '14 dagar');
});

test('previousMonth', () => {
  assert.deepEqual(previousMonth('2026-12-03'), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(previousMonth('2026-03-31'), { from: '2026-02-01', to: '2026-02-28' });
});

test('previousMonth över årsskifte', () => assert.deepEqual(previousMonth('2026-01-15'), { from: '2025-12-01', to: '2025-12-31' }));

test('dueDate', () => assert.equal(dueDate('2026-12-03', 30), '2027-01-02'));

test('förfallen först dagen efter', () => {
  const inv = { status: 'issued', due_date: '2026-12-03' };
  assert.equal(displayStatus(inv, '2026-12-03'), 'issued');
  assert.equal(displayStatus(inv, '2026-12-04'), 'overdue');
});

test('issued utan förfallodatum är aldrig förfallen', () => {
  assert.equal(displayStatus({ status: 'issued', due_date: null }, '2099-01-01'), 'issued');
});

test('kreditfaktura på betald faktura', () => {
  const base = { status: 'issued', is_credit_note: true, original_paid: true };
  assert.equal(displayStatus({ ...base, refunded_date: null }, '2026-12-03'), 'refund_due');
  assert.equal(displayStatus({ ...base, refunded_date: '2026-12-05' }, '2026-12-06'), 'refunded');
});

test('övriga kreditfakturor, krediterad, utkast och betald', () => {
  assert.equal(displayStatus({ status: 'issued', is_credit_note: true, original_paid: false }, '2026-12-03'), 'credit_note');
  assert.equal(displayStatus({ status: 'issued', is_credited: true, due_date: '2020-01-01' }, '2026-12-03'), 'credited');
  assert.equal(displayStatus({ status: 'draft' }, '2026-12-03'), 'draft');
  assert.equal(displayStatus({ status: 'paid', due_date: '2020-01-01' }, '2026-12-03'), 'paid');
});

test('STATUS_LABEL och billingLabel', () => {
  assert.deepEqual(STATUS_LABEL, {
    draft: 'Utkast', issued: 'Utfärdad', overdue: 'Förfallen', paid: 'Betald', credited: 'Krediterad',
    credit_note: 'Kreditfaktura', refund_due: 'Att återbetala', refunded: 'Återbetald',
  });
  assert.equal(billingLabel(null), 'Ej fakturerad');
  assert.equal(billingLabel('draft'), 'Utkast');
  assert.equal(billingLabel('issued'), 'Fakturerad');
  assert.equal(billingLabel('paid'), 'Fakturerad');
});

test('countsAsRevenue: år och månad, utkast ingår aldrig', () => {
  const inv = (status, invoice_date, extra = {}) => ({ status, invoice_date, ...extra });
  assert.equal(countsAsRevenue(inv('issued', '2026-12-05'), '2026'), true);
  assert.equal(countsAsRevenue(inv('paid', '2026-12-05'), '2026-12'), true);
  assert.equal(countsAsRevenue(inv('paid', '2026-12-05'), '2026-11'), false);
  assert.equal(countsAsRevenue(inv('paid', '2025-12-05'), '2026'), false);
  assert.equal(countsAsRevenue(inv('draft', '2026-12-05'), '2026'), false);
  assert.equal(countsAsRevenue(inv('draft', null), '2026'), false);
  assert.equal(countsAsRevenue(inv('issued', null), '2026'), false);
  assert.equal(countsAsRevenue(inv('issued', '2026-12-05', { is_credit_note: true }), '2026-12'), true);
  assert.equal(countsAsRevenue(inv('paid', '2026-12-05', { is_credited: true }), '2026-12'), true);
});
