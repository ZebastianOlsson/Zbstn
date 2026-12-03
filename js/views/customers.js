// Kunder och projekt: lista, ny kund, redigering direkt på raden och projekt per kund.
import { h, busy, showError, clearError, errorText } from '../ui.js';
import { parseKronor, formatKronor } from '../core/format.js';

const PRICE_ERROR = 'Skriv timpriset i kronor, t.ex. 1 000.';
const TERMS_ERROR = 'Betalvillkoret måste vara ett heltal.';

let nextId = 0;

/** Kronor för ett inmatningsfält: "1 250" för hela kronor, annars "1 250,50". */
function priceField(ore) {
  if (ore == null) return '';
  return formatKronor(ore).replace(/\u00a0/g, ' ').replace(/,00 kr$/, '').replace(/ kr$/, '');
}

/** Pris i öre eller null. Noll och mindre räknas som ogiltigt eftersom databasen kräver mer än 0. */
function parsePrice(text) {
  const ore = parseKronor(text);
  return ore != null && ore > 0 ? ore : null;
}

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

  // Ny kund ligger utanför listan, så att en omladdning av listan inte rensar fälten.
  const newForm = buildNewCustomerForm(api, defaultRate, reloadList);
  const list = h('div', { class: 'zb-customers__list' });
  content.append(newForm, list);
  drawList(customers, projects);

  async function reloadList() {
    const [c, p] = await Promise.all([
      api.select('customers', 'select=*&order=name'),
      api.select('projects', 'select=*&order=name'),
    ]);
    drawList(c, p);
  }

  function drawList(allCustomers, allProjects) {
    const card = (c) => buildCustomerCard(api, c, allProjects.filter((p) => p.customer_id === c.id), reloadList);
    const active = allCustomers.filter((c) => c.is_active);
    const inactive = allCustomers.filter((c) => !c.is_active);
    list.replaceChildren(
      ...(active.length || inactive.length ? [] : [h('p', { class: 'zb-body' }, 'Inga kunder än.')]),
      ...active.map(card),
      inactive.length ? h('h2', { class: 'zb-h3' }, 'Inaktiva') : null,
      ...inactive.map(card));
  }
}

function buildNewCustomerForm(api, defaultRate, reload) {
  const name = h('input', { type: 'text', name: 'name', autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', value: priceField(defaultRate) });
  const terms = h('input', { type: 'text', name: 'terms', inputmode: 'numeric', value: '30' });
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Lägg till kund');
  const form = h('form', { class: 'zb-form zb-card zb-customers__new', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    const rateOre = parsePrice(rate.value);
    if (rateOre == null) return void showError(form, PRICE_ERROR);
    const days = parseTerms(terms.value);
    if (days == null) return void showError(form, TERMS_ERROR);
    try {
      await busy(button, () => api.insert('customers', { name: name.value.trim(), hourly_rate_ore: rateOre, payment_terms_days: days }));
    } catch (err) {
      return void showError(form, errorText(err));
    }
    name.value = '';
    try {
      await reload();
    } catch (err) {
      showError(form, errorText(err));
    }
  } },
  h('h2', { class: 'zb-h3' }, 'Ny kund'),
  h('div', { class: 'zb-customers__fields' },
    field('Namn', name), field('Timpris (kr)', rate), field('Betalvillkor (dagar)', terms)),
  h('div', { class: 'zb-form__actions' }, button));
  return form;
}

function buildCustomerCard(api, customer, customerProjects, reload) {
  const name = h('input', { type: 'text', name: 'name', value: customer.name, autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', value: priceField(customer.hourly_rate_ore) });
  const terms = h('input', { type: 'text', name: 'terms', inputmode: 'numeric', value: String(customer.payment_terms_days) });
  const active = h('input', { type: 'checkbox', name: 'active', checked: customer.is_active });
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Spara');

  const form = h('form', { class: 'zb-form', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    const rateOre = parsePrice(rate.value);
    if (rateOre == null) return void showError(form, PRICE_ERROR);
    const days = parseTerms(terms.value);
    if (days == null) return void showError(form, TERMS_ERROR);
    try {
      await busy(button, () => api.update('customers', `id=eq.${customer.id}`, {
        name: name.value.trim(), hourly_rate_ore: rateOre, payment_terms_days: days, is_active: active.checked,
      }));
      await reload();
    } catch (err) {
      showError(form, errorText(err));
    }
  } },
  h('div', { class: 'zb-customers__fields' },
    field('Namn', name), field('Timpris (kr)', rate), field('Betalvillkor (dagar)', terms), checkField('Aktiv', active)),
  h('div', { class: 'zb-form__actions' }, button));

  return h('section', { class: 'zb-card zb-customers__card', 'aria-label': customer.name },
    form,
    h('h3', { class: 'zb-label' }, 'Projekt'),
    ...customerProjects.map((p) => buildProjectRow(api, p, reload)),
    buildNewProjectForm(api, customer, reload));
}

function buildProjectRow(api, project, reload) {
  const name = h('input', { type: 'text', name: 'name', value: project.name, autocomplete: 'off' });
  const rate = h('input', { type: 'text', name: 'rate', inputmode: 'decimal', placeholder: 'Kundens pris', value: priceField(project.hourly_rate_ore) });
  const active = h('input', { type: 'checkbox', name: 'active', checked: project.is_active });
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
      await busy(button, () => api.update('projects', `id=eq.${project.id}`, {
        name: name.value.trim(), hourly_rate_ore: rateOre, is_active: active.checked,
      }));
      await reload();
    } catch (err) {
      showError(form, errorText(err));
    }
  } },
  h('div', { class: 'zb-customers__fields' },
    field('Projekt', name), field('Timpris (kr)', rate), checkField('Aktiv', active)),
  h('div', { class: 'zb-form__actions' }, button));
  return form;
}

function buildNewProjectForm(api, customer, reload) {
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
    try {
      await busy(button, () => api.insert('projects', { customer_id: customer.id, name: name.value.trim(), hourly_rate_ore: rateOre }));
    } catch (err) {
      return void showError(form, errorText(err));
    }
    name.value = '';
    rate.value = '';
    try {
      await reload();
    } catch (err) {
      showError(form, errorText(err));
    }
  } },
  h('div', { class: 'zb-customers__fields' }, field('Nytt projekt', name), field('Timpris (kr)', rate)),
  h('div', { class: 'zb-form__actions' }, button));
  return form;
}
