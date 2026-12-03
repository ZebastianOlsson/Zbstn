// Påhittade fakturor för testerna av fakturadokumentet och PDF:en. Funktionerna ger nya objekt varje gång.

export const SETTINGS = {
  name: 'Exempelbolaget AB',
  address: 'Exempelgatan 1\n123 45 Exempelstad',
  org_number: '000000-0000',
  vat_number: 'SE000000000001',
  seat: 'Exempelstad',
  email: 'info@example.com',
  phone: '000-000 00 00',
  bank_name: 'Exempelbanken',
  clearing_number: '1234',
  account_number: '0000000',
  bankgiro: '000-0000',
  iban: 'SE00 0000 0000 0000 0000 0000',
  bic: 'EXEMSESS',
  invoice_footer: 'Exempelbolaget AB · Exempelgatan 1 · 123 45 Exempelstad',
  f_tax_approved: true,
};

const SNAPSHOT = {
  name: 'Kund AB',
  address: 'Kundvägen 2\n543 21 Kundstad',
  org_number: '000000-0001',
  vat_number: 'SE000000000101',
  reference: 'Anna Exempel',
};

const CUSTOMER = {
  id: 1,
  name: 'Kund AB',
  address: 'Kundvägen 2\n543 21 Kundstad',
  org_number: '000000-0001',
  vat_number: 'SE000000000101',
  reference: 'Bo Exempel',
  email: 'kund@example.com',
  payment_terms_days: 45,
};

const INVOICE = {
  id: 11,
  customer_id: 1,
  number: 7,
  period_from: '2026-11-01',
  period_to: '2026-11-30',
  invoice_date: '2026-12-03',
  due_date: '2027-01-02',
  status: 'issued',
  vat_rate_percent: 25,
  amount_ex_vat_ore: 750000,
  vat_ore: 187500,
  rounding_ore: 0,
  total_ore: 937500,
  credits_invoice_id: null,
  include_specification: true,
  note: 'Tack för uppdraget!',
  customer_snapshot: SNAPSHOT,
  seller_snapshot: SETTINGS,
  customer_name: 'Kund AB',
  is_credit_note: false,
  is_credited: false,
  credited_by_number: null,
  credits_number: null,
  original_paid: false,
};

const LINE = {
  id: 21,
  project_id: 31,
  description: 'Konsulttjänster november 2026, Kund AB – Löpande',
  minutes: 450,
  hourly_rate_ore: 100000,
  amount_ore: 750000,
};

const SPECIFICATION = [
  { date: '2026-11-03', projectName: 'Löpande', minutes: 270, notes: '- Möte med beställaren\n  - Genomgång av krav' },
  { date: '2026-11-02', projectName: 'Löpande', minutes: 180, notes: '- Planering av projektet' },
];

const clone = (value) => structuredClone(value);

export function issuedInput() {
  return {
    invoice: clone(INVOICE),
    lines: [clone(LINE)],
    specification: clone(SPECIFICATION),
    settings: clone(SETTINGS),
    customer: clone(CUSTOMER),
    creditsNumber: null,
    today: '2026-12-20',
  };
}

export function draftInput() {
  const input = issuedInput();
  input.invoice = {
    ...input.invoice, number: null, status: 'draft', invoice_date: null, due_date: null, customer_snapshot: null,
    seller_snapshot: null,
  };
  input.today = '2026-12-03';
  return input;
}

export function creditInput() {
  const input = issuedInput();
  input.invoice = {
    ...input.invoice,
    id: 12,
    number: 8,
    invoice_date: '2026-12-10',
    due_date: null,
    credits_invoice_id: 3,
    include_specification: false,
    note: null,
    amount_ex_vat_ore: -750000,
    vat_ore: -187500,
    rounding_ore: 0,
    total_ore: -937500,
    is_credit_note: true,
    credits_number: 3,
  };
  input.lines = [{ ...clone(LINE), id: 22, minutes: -450, amount_ore: -750000 }];
  input.creditsNumber = 3;
  return input;
}
