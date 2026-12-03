// Kunder och projekt: lista, ny kund, redigering direkt på raden och projekt per kund.
import { h, busy, showError, clearError, errorText } from '../ui.js';
import { formatKronor } from '../core/format.js';
import { priceField, parsePrice } from './price.js';
import { textValue, multilineValue, fieldText } from './fields.js';

const PRICE_ERROR = 'Skriv timpriset i kronor, t.ex. 1 000.';
const TERMS_ERROR = 'Betalvillkoret måste vara ett heltal.';
const MISSING_ADDRESS = 'Adress saknas – krävs för att fakturera';

// Fakturauppgifterna. Alla är frivilliga; adressen krävs först när kunden faktureras.
const INVOICE_FIELDS = [
  { column: 'org_number', label: 'Organisationsnummer' },
  { column: 'vat_number', label: 'Momsregistreringsnummer' },
  { column: 'reference', label: 'Er referens' },
  { column: 'email', label: 'E-post', inputmode: 'email' },
  { column: 'address', label: 'Adress', multiline: true },
];

let nextId = 0;

function parseTerms(text) {
  const s = text.trim();
  return /^[0-9]{1,6}$/.test(s) ? Number(s) : null;
}

function field(label, input) {
  const id = `kunder-${nextId++}`;
  input.id = id;
  return h('div', { class: 'zb-field' }, h('label', { for: id }, label), input);
}

function checkField(label, input) {
  const id = `kunder-${nextId++}`;
  input.id = id;
  return h('div', { class: 'zb-field zb-field--check' }, input, h('label', { for: id }, label));
}

/** Fälten för fakturauppgifterna. Svarar { el, read(), show(customer) }; read ger trimmade värden och null för tomt. */
function invoiceFields(customer) {
  const items = INVOICE_FIELDS.map((f) => {
    const value = fieldText(customer?.[f.column]);
    const input = f.multiline
      ? h('textarea', { name: f.column, rows: 3, value })
      : h('input', { type: 'text', name: f.column, inputmode: f.inputmode, autocomplete: 'off', value });
    const el = field(f.label, input);
    if (f.multiline) el.classList.add('zb-customers__wide');
    return { f, input, el };
  });
  return {
    el: h('div', { class: 'zb-customers__fields zb-customers__invoice' }, items.map((i) => i.el)),
    read: () => Object.fromEntries(items.map(({ f, input }) =>
      [f.column, (f.multiline ? multilineValue : textValue)(input.value)])),
    show: (row) => items.forEach(({ f, input }) => { input.value = fieldText(row?.[f.column]); }),
  };
}

const missingAddress = (customer) => multilineValue(customer.address) == null;

/** Sätter in kortet på rätt plats i alfabetisk ordning, utan att röra övriga kort. */
function placeSorted(box, node, name) {
  node.dataset.name = name;
  const before = [...box.children].find((c) => c !== node && (c.dataset.name ?? '').localeCompare(name, 'sv') > 0);
  box.insertBefore(node, before ?? null);
}

/**
 * Sidan uppdateras på plats efter varje sparande: bara den rad som sparats ändras, så att det som ägaren
 * skrivit i andra rader ligger kvar.
 */
/** ctx = { api } */
export async function render(el, { api }) {
  const content = h('div', { class: 'zb-customers' });
  el.replaceChildren(h('h1', { class: 'zb-h2' }, 'Kunder'), content);

  const [customers, projects, settings] = await Promise.all([
    api.select('customers', 'select=*&order=name'),
    api.select('projects', 'select=*&order=name'),
    api.select('company_settings', 'select=default_hourly_rate_ore'),
  ]);
  const defaultRate = settings[0]?.default_hourly_rate_ore ?? null;

  const empty = h('p', { class: 'zb-body' }, 'Inga kunder än.');
  const activeBox = h('div', { class: 'zb-customers__list' });
  const inactiveBox = h('div', { class: 'zb-customers__list' });
  const inactiveHeading = h('h2', { class: 'zb-h3' }, 'Inaktiva');

  /** Visar rätt grupp och rubrik efter att ett kort lagts till eller flyttats. */
  function syncGroups() {
    inactiveHeading.hidden = inactiveBox.children.length === 0;
    empty.hidden = activeBox.children.length + inactiveBox.children.length > 0;
  }

  /** Lägger kortet i rätt grupp. Flyttar det befintliga elementet, så att inmatningen ligger kvar. */
  function place(card, customer) {
    placeSorted(customer.is_active ? activeBox : inactiveBox, card, customer.name);
    syncGroups();
  }

  function addCard(customer, customerProjects) {
    const card = buildCustomerCard(api, customer, customerProjects, (saved) => place(card, saved));
    place(card, customer);
  }

  async function customerCreated(customer) {
    // Databasen ger en ny kund projektet "Löpande"; hämta just den kundens projekt.
    const own = await api.select('projects', `select=*&customer_id=eq.${customer.id}&order=name`);
    addCard(customer, own);
  }

  const newForm = buildNewCustomerForm(api, defaultRate, customerCreated);
  content.append(newForm, empty, activeBox, inactiveHeading, inactiveBox);
  for (const c of customers) addCard(c, projects.filter((p) => p.customer_id === c.id));
  syncGroups();
}

function buildNewCustomerForm(api, defaultRate, onCreated) {
  const name = h('input', { type: 'text', name: 'name', autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', value: priceField(defaultRate) });
  const terms = h('input', { type: 'text', name: 'terms', inputmode: 'numeric', value: '30' });
  const details = invoiceFields(null);
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Lägg till kund');
  const form = h('form', { class: 'zb-form zb-card zb-customers__new', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    const rateOre = parsePrice(rate.value);
    if (rateOre == null) return void showError(form, PRICE_ERROR);
    const days = parseTerms(terms.value);
    if (days == null) return void showError(form, TERMS_ERROR);
    let created;
    try {
      [created] = await busy(button, () => api.insert('customers', {
        name: name.value.trim(), hourly_rate_ore: rateOre, payment_terms_days: days, ...details.read(),
      }));
    } catch (err) {
      return void showError(form, errorText(err));
    }
    name.value = '';
    details.show(null);
    try {
      await onCreated(created);
    } catch (err) {
      showError(form, errorText(err));
    }
  } },
  h('h2', { class: 'zb-h3' }, 'Ny kund'),
  h('div', { class: 'zb-customers__fields' },
    field('Namn', name), field('Timpris (kr)', rate), field('Betalvillkor (dagar)', terms)),
  h('h3', { class: 'zb-label' }, 'Fakturauppgifter'),
  details.el,
  h('div', { class: 'zb-form__actions' }, button));
  return form;
}

function buildCustomerCard(api, initial, customerProjects, onSaved) {
  let customer = initial;
  const name = h('input', { type: 'text', name: 'name', value: customer.name, autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', value: priceField(customer.hourly_rate_ore) });
  const terms = h('input', { type: 'text', name: 'terms', inputmode: 'numeric', value: String(customer.payment_terms_days) });
  const active = h('input', { type: 'checkbox', name: 'active', checked: customer.is_active });
  const details = invoiceFields(customer);
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara');
  const missing = h('p', { class: 'zb-customers__missing' }, h('span', { class: 'zb-chip' }, MISSING_ADDRESS));
  /** Markeringen följer den sparade adressen, inte det som står i fältet. */
  const syncMissing = () => (missingAddress(customer) ? section.prepend(missing) : missing.remove());

  const form = h('form', { class: 'zb-form', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    const rateOre = parsePrice(rate.value);
    if (rateOre == null) return void showError(form, PRICE_ERROR);
    const days = parseTerms(terms.value);
    if (days == null) return void showError(form, TERMS_ERROR);
    try {
      const [saved] = await busy(button, () => api.update('customers', `id=eq.${customer.id}`, {
        name: name.value.trim(), hourly_rate_ore: rateOre, payment_terms_days: days, is_active: active.checked,
        ...details.read(),
      }));
      customer = saved;
      name.value = saved.name;
      rate.value = priceField(saved.hourly_rate_ore);
      terms.value = String(saved.payment_terms_days);
      active.checked = saved.is_active;
      details.show(saved);
      section.setAttribute('aria-label', saved.name);
      syncMissing();
      onSaved(saved);
    } catch (err) {
      showError(form, errorText(err));
    }
  } },
  h('div', { class: 'zb-customers__fields' },
    field('Namn', name), field('Timpris (kr)', rate), field('Betalvillkor (dagar)', terms), checkField('Aktiv', active)),
  h('h3', { class: 'zb-label' }, 'Fakturauppgifter'),
  details.el,
  h('div', { class: 'zb-form__actions' }, button));

  const newProject = buildNewProjectForm(api, customer, (row) => newProject.before(buildProjectRow(api, row)));
  const section = h('section', { class: 'zb-card zb-customers__card', 'aria-label': customer.name },
    form,
    h('h3', { class: 'zb-label' }, 'Projekt'),
    ...customerProjects.map((p) => buildProjectRow(api, p)),
    newProject);
  syncMissing();
  return section;
}

function priceText(project) {
  return project.hourly_rate_ore == null ? 'Kundens pris' : formatKronor(project.hourly_rate_ore);
}

function buildProjectRow(api, initial) {
  let project = initial;
  const name = h('input', { type: 'text', name: 'name', value: project.name, autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', placeholder: 'Kundens pris', value: priceField(project.hourly_rate_ore) });
  const active = h('input', { type: 'checkbox', name: 'active', checked: project.is_active });
  const shown = h('span', { class: 'zb-customers__price' }, priceText(project));
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--ghost' }, 'Spara');
  const form = h('form', { class: 'zb-form zb-customers__project', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    let rateOre = null;
    if (rate.value.trim() !== '') {
      rateOre = parsePrice(rate.value);
      if (rateOre == null) return void showError(form, PRICE_ERROR);
    }
    try {
      const [saved] = await busy(button, () => api.update('projects', `id=eq.${project.id}`, {
        name: name.value.trim(), hourly_rate_ore: rateOre, is_active: active.checked,
      }));
      project = saved;
      name.value = saved.name;
      rate.value = priceField(saved.hourly_rate_ore);
      active.checked = saved.is_active;
      shown.textContent = priceText(saved);
    } catch (err) {
      showError(form, errorText(err));
    }
  } },
  h('div', { class: 'zb-customers__fields' },
    field('Projekt', name), field('Timpris (kr)', rate), checkField('Aktiv', active),
    h('div', { class: 'zb-field' }, h('span', { class: 'zb-label' }, 'Pris'), shown)),
  h('div', { class: 'zb-form__actions' }, button));
  return form;
}

function buildNewProjectForm(api, customer, onCreated) {
  const name = h('input', { type: 'text', name: 'name', autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', placeholder: 'Kundens pris' });
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--ghost' }, 'Lägg till projekt');
  const form = h('form', { class: 'zb-form zb-customers__project', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    let rateOre = null;
    if (rate.value.trim() !== '') {
      rateOre = parsePrice(rate.value);
      if (rateOre == null) return void showError(form, PRICE_ERROR);
    }
    let created;
    try {
      [created] = await busy(button, () => api.insert('projects', { customer_id: customer.id, name: name.value.trim(), hourly_rate_ore: rateOre }));
    } catch (err) {
      return void showError(form, errorText(err));
    }
    name.value = '';
    rate.value = '';
    onCreated(created);
  } },
  h('div', { class: 'zb-customers__fields' }, field('Nytt projekt', name), field('Timpris (kr)', rate)),
  h('div', { class: 'zb-form__actions' }, button));
  return form;
}
