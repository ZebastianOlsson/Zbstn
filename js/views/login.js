// Inloggning med e-post och lösenord. Det finns ingen registrering.
// Formuläret visas som egen sida (render) eller ovanpå en sida som ska ligga kvar (loginCard i appens ruta).
import { h, busy, showError, clearError, errorText, lockup } from '../ui.js';

let nextId = 0;

/**
 * Inloggningskortet. reason är en mening som förklarar varför (t.ex. att ägaren har loggats ut).
 * onSignedIn() anropas efter en lyckad inloggning. Svarar { card, heading, focus() }.
 */
export function loginCard({ api, onSignedIn, reason = null }) {
  const n = nextId++;
  const email = h('input', { id: `login-email-${n}`, type: 'email', name: 'email', autocomplete: 'username', required: true });
  const password = h('input', { id: `login-password-${n}`, type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const button = h('button', { type: 'submit', class: 'zb-btn zb-btn--primary' }, 'Logga in');

  const form = h('form', { class: 'zb-form', onsubmit: async (event) => {
    event.preventDefault();
    clearError(form);
    try {
      await busy(button, () => api.signIn(email.value.trim(), password.value), 'Loggar in…');
    } catch (err) {
      showError(form, errorText(err));
      password.focus();
      return;
    }
    onSignedIn();
  } },
  h('div', { class: 'zb-field' }, h('label', { for: email.id }, 'E-post'), email),
  h('div', { class: 'zb-field' }, h('label', { for: password.id }, 'Lösenord'), password),
  h('div', { class: 'zb-form__actions' }, button));

  const heading = h('h1', { class: 'zb-h2', id: `login-rubrik-${n}` }, 'Logga in');
  const card = h('div', { class: 'zb-login__card zb-card' },
    lockup(56),
    heading,
    reason && h('p', { class: 'zb-body zb-login__reason', role: 'status' }, reason),
    form);
  return { card, heading, focus: () => email.focus() };
}

/** ctx = { api, onSignedIn() } */
export async function render(el, { api, onSignedIn }) {
  const { card, focus } = loginCard({ api, onSignedIn });
  el.replaceChildren(h('main', { class: 'zb-login' }, card));
  focus();
}
