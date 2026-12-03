// Kunder och projekt: lista, ny kund, redigering direkt på raden och projekt per kund.
import { h, busy, showError, clearError, errorText } from '../ui.js';
import { formatKronor } from '../core/format.js';
import { priceField, parsePrice } from './price.js';
import { textValue, multilineValue, fieldText } from './fields.js';

const PRICE_ERROR = 'Skriv timpriset i kronor, t.ex. 1 000.';
const TERMS_ERROR = 'Betalvillkoret måste vara ett heltal.';
const MISSING_ADDRESS = 'Adress saknas – krävs för att fakturera';
const GONE = 'Posten finns inte längre.';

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

/**
 * Ett formulärs fält mot en sparad rad: bindings är [{ get(), set(value), fromRow(row) }], där fromRow ger det
 * som fältet visar för raden. Svarar { dirty(), sent(), saved(row, sent) }.
 * - dirty(): något fält skiljer sig från den sparade raden.
 * - sent(): fältens innehåll just nu, att ta med till saved när sparandet är klart.
 * - saved(row, sent): row är sparad. Fälten visar den, utom de som ägaren ändrat medan det sparades.
 */
function savedFields(bindings, row) {
  let current = row;
  return {
    dirty: () => bindings.some((b) => b.get() !== b.fromRow(current)),
    sent: () => bindings.map((b) => b.get()),
    saved(next, sent) {
      current = next;
      bindings.forEach((b, i) => { if (b.get() === sent[i]) b.set(b.fromRow(next)); });
    },
  };
}

const textBinding = (input, fromRow) => ({ get: () => input.value, set: (v) => { input.value = v; }, fromRow });
const checkBinding = (input, fromRow) => ({ get: () => input.checked, set: (v) => { input.checked = v; }, fromRow });

/**
 * Fälten för fakturauppgifterna. Svarar { el, read(), bindings }; read ger trimmade värden och null för tomt,
 * och bindings är fälten för savedFields.
 */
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
    bindings: items.map(({ f, input }) => textBinding(input, (row) => fieldText(row?.[f.column]))),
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
/** ctx = { api, setLeaveGuard } */
export async function render(el, { api, setLeaveGuard }) {
  const content = h('div', { class: 'zb-customers' });
  el.replaceChildren(h('h1', { class: 'zb-h2' }, 'Kunder'), content);

  const [customers, projects, settings] = await Promise.all([
    api.select('customers', 'select=*&order=name'),
    api.select('projects', 'select=*&order=name'),
    api.select('company_settings', 'select=default_hourly_rate_ore'),
  ]);
  const defaultRate = settings[0]?.default_hourly_rate_ore ?? null;
  // Varje formulär lägger till en funktion som svarar true när det har osparade ändringar.
  const unsaved = [];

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
    const card = buildCustomerCard(api, unsaved, customer, customerProjects, (saved) => place(card, saved));
    place(card, customer);
  }

  async function customerCreated(customer) {
    // Databasen ger en ny kund projektet "Löpande"; hämta just den kundens projekt.
    const own = await api.select('projects', `select=*&customer_id=eq.${customer.id}&order=name`);
    addCard(customer, own);
  }

  const newForm = buildNewCustomerForm(api, unsaved, defaultRate, customerCreated);
  content.append(newForm, empty, activeBox, inactiveHeading, inactiveBox);
  for (const c of customers) addCard(c, projects.filter((p) => p.customer_id === c.id));
  syncGroups();
  setLeaveGuard(() => unsaved.some((isUnsaved) => isUnsaved()));
}

function buildNewCustomerForm(api, unsaved, defaultRate, onCreated) {
  const name = h('input', { type: 'text', name: 'name', autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', value: priceField(defaultRate) });
  const terms = h('input', { type: 'text', name: 'terms', inputmode: 'numeric', value: '30' });
  const details = invoiceFields(null);
  // Det tomma formuläret är "sparat": det som skrivits i det räknas som osparat tills kunden är skapad.
  const state = savedFields([
    textBinding(name, () => ''),
    textBinding(rate, () => priceField(defaultRate)),
    textBinding(terms, () => '30'),
    ...details.bindings,
  ], null);
  unsaved.push(state.dirty);
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Lägg till kund');
  const form = h('form', { class: 'zb-form zb-card zb-customers__new', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    const rateOre = parsePrice(rate.value);
    if (rateOre == null) return void showError(form, PRICE_ERROR);
    const days = parseTerms(terms.value);
    if (days == null) return void showError(form, TERMS_ERROR);
    const sent = state.sent();
    let created;
    try {
      [created] = await busy(button, () => api.insert('customers', {
        name: name.value.trim(), hourly_rate_ore: rateOre, payment_terms_days: days, ...details.read(),
      }));
    } catch (err) {
      return void showError(form, errorText(err));
    }
    state.saved(null, sent); // formuläret töms för nästa kund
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

function buildCustomerCard(api, unsaved, initial, customerProjects, onSaved) {
  let customer = initial;
  const name = h('input', { type: 'text', name: 'name', value: customer.name, autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', value: priceField(customer.hourly_rate_ore) });
  const terms = h('input', { type: 'text', name: 'terms', inputmode: 'numeric', value: String(customer.payment_terms_days) });
  const active = h('input', { type: 'checkbox', name: 'active', checked: customer.is_active });
  const details = invoiceFields(customer);
  const state = savedFields([
    textBinding(name, (row) => row.name),
    textBinding(rate, (row) => priceField(row.hourly_rate_ore)),
    textBinding(terms, (row) => String(row.payment_terms_days)),
    checkBinding(active, (row) => row.is_active),
    ...details.bindings,
  ], customer);
  unsaved.push(state.dirty);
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
    const sent = state.sent();
    let saved;
    try {
      [saved] = await busy(button, () => api.update('customers', `id=eq.${customer.id}`, {
        name: name.value.trim(), hourly_rate_ore: rateOre, payment_terms_days: days, is_active: active.checked,
        ...details.read(),
      }));
    } catch (err) {
      return void showError(form, errorText(err)); // texten ligger kvar
    }
    if (!saved) return void showError(form, GONE); // borttagen någon annanstans; texten ligger kvar
    customer = saved;
    state.saved(saved, sent);
    section.setAttribute('aria-label', saved.name);
    syncMissing();
    onSaved(saved);
  } },
  h('div', { class: 'zb-customers__fields' },
    field('Namn', name), field('Timpris (kr)', rate), field('Betalvillkor (dagar)', terms), checkField('Aktiv', active)),
  h('h3', { class: 'zb-label' }, 'Fakturauppgifter'),
  details.el,
  h('div', { class: 'zb-form__actions' }, button));

  const newProject = buildNewProjectForm(api, unsaved, customer, (row) => newProject.before(buildProjectRow(api, unsaved, row)));
  const section = h('section', { class: 'zb-card zb-customers__card', 'aria-label': customer.name },
    form,
    h('h3', { class: 'zb-label' }, 'Projekt'),
    ...customerProjects.map((p) => buildProjectRow(api, unsaved, p)),
    newProject);
  syncMissing();
  return section;
}

function priceText(project) {
  return project.hourly_rate_ore == null ? 'Kundens pris' : formatKronor(project.hourly_rate_ore);
}

function buildProjectRow(api, unsaved, initial) {
  let project = initial;
  const name = h('input', { type: 'text', name: 'name', value: project.name, autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', placeholder: 'Kundens pris', value: priceField(project.hourly_rate_ore) });
  const active = h('input', { type: 'checkbox', name: 'active', checked: project.is_active });
  const state = savedFields([
    textBinding(name, (row) => row.name),
    textBinding(rate, (row) => priceField(row.hourly_rate_ore)),
    checkBinding(active, (row) => row.is_active),
  ], project);
  unsaved.push(state.dirty);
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
    const sent = state.sent();
    let saved;
    try {
      [saved] = await busy(button, () => api.update('projects', `id=eq.${project.id}`, {
        name: name.value.trim(), hourly_rate_ore: rateOre, is_active: active.checked,
      }));
    } catch (err) {
      return void showError(form, errorText(err)); // texten ligger kvar
    }
    if (!saved) return void showError(form, GONE);
    project = saved;
    state.saved(saved, sent);
    shown.textContent = priceText(saved);
  } },
  h('div', { class: 'zb-customers__fields' },
    field('Projekt', name), field('Timpris (kr)', rate), checkField('Aktiv', active),
    h('div', { class: 'zb-field' }, h('span', { class: 'zb-label' }, 'Pris'), shown)),
  h('div', { class: 'zb-form__actions' }, button));
  return form;
}

function buildNewProjectForm(api, unsaved, customer, onCreated) {
  const name = h('input', { type: 'text', name: 'name', autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', placeholder: 'Kundens pris' });
  const state = savedFields([textBinding(name, () => ''), textBinding(rate, () => '')], null);
  unsaved.push(state.dirty);
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--ghost' }, 'Lägg till projekt');
  const form = h('form', { class: 'zb-form zb-customers__project', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    let rateOre = null;
    if (rate.value.trim() !== '') {
      rateOre = parsePrice(rate.value);
      if (rateOre == null) return void showError(form, PRICE_ERROR);
    }
    const sent = state.sent();
    let created;
    try {
      [created] = await busy(button, () => api.insert('projects', { customer_id: customer.id, name: name.value.trim(), hourly_rate_ore: rateOre }));
    } catch (err) {
      return void showError(form, errorText(err));
    }
    state.saved(null, sent); // formuläret töms för nästa projekt
    onCreated(created);
  } },
  h('div', { class: 'zb-customers__fields' }, field('Nytt projekt', name), field('Timpris (kr)', rate)),
  h('div', { class: 'zb-form__actions' }, button));
  return form;
}
