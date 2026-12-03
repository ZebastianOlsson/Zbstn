// Inloggning med e-post och lösenord. Det finns ingen registrering.
import { h, busy, showError, clearError, errorText, lockup } from '../ui.js';

/** ctx = { api, onSignedIn() } */
export async function render(el, { api, onSignedIn }) {
  const email = h('input', { id: 'login-email', type: 'email', name: 'email', autocomplete: 'username', required: true });
  const password = h('input', { id: 'login-password', type: 'password', name: 'password', autocomplete: 'current-password', required: true });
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

  el.replaceChildren(h('main', { class: 'zb-login' },
    h('div', { class: 'zb-login__card zb-card' },
      lockup(56),
      h('h1', { class: 'zb-h2' }, 'Logga in'),
      form)));
  email.focus();
}
