// Små DOM-hjälpare för vyerna.
import { ApiError, MESSAGES } from './api.js';

const PROPERTIES = new Set(['value', 'checked', 'disabled', 'selected', 'indeterminate']);

/**
 * Skapar ett element. attrs: 'class', on<Händelse>: funktion, value/checked/disabled/selected sätts som
 * egenskaper, true ger ett tomt attribut, false/null/undefined hoppas över. Barn kan vara text, element,
 * listor eller null.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === false || value == null) continue;
    if (name.startsWith('on') && typeof value === 'function') el.addEventListener(name.slice(2).toLowerCase(), value);
    else if (name === 'class') el.className = value;
    else if (PROPERTIES.has(name)) el[name] = value;
    else el.setAttribute(name, value === true ? '' : String(value));
  }
  el.append(...flatten(children));
  return el;
}

function flatten(children) {
  return children.flat(Infinity).filter((c) => c != null && c !== false)
    .map((c) => (c instanceof Node ? c : String(c)));
}

/**
 * Loggan (lockup) enligt BRAND.md. Utan size bestäms storleken av CSS (--size).
 * På grön yta läggs klassen zb-on-green på en förälder.
 */
export function lockup(size) {
  const dot = () => h('span', { class: 'zb-dot' });
  return h('span', { class: 'zb-lockup', style: size && `--size:${size}px`, role: 'img', 'aria-label': 'Zbstn' },
    h('span', { class: 'zb-icon', 'aria-hidden': 'true' }, h('span', {}, 'z', dot())),
    h('span', { class: 'zb-wordmark', 'aria-hidden': 'true' }, 'zbstn', dot()));
}

const running = new WeakMap();

/**
 * Spärrar knappen och visar `label` medan asyncFn körs. Knappen återställs även vid fel.
 * Returnerar funktionens resultat eller kastar vidare. Ett nytt anrop medan knappen är upptagen
 * (t.ex. en genväg som Ctrl+Enter) kör inte asyncFn igen utan får samma löfte som det pågående
 * anropet, alltså samma resultat eller samma fel.
 */
export function busy(button, asyncFn, label = 'Sparar…') {
  const pending = running.get(button);
  if (pending) return pending;
  const text = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = label;
  let started;
  try {
    started = Promise.resolve(asyncFn());
  } catch (err) {
    started = Promise.reject(err);
  }
  // finally körs alltid asynkront, alltså efter running.set nedan.
  const promise = started.finally(() => {
    running.delete(button);
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = text;
  });
  running.set(button, promise);
  return promise;
}

/** Meningen som ska visas för ett fel. Oväntade fel loggas och visas som "Något gick fel". */
export function errorText(err) {
  if (err instanceof ApiError) return err.message;
  console.error(err);
  return MESSAGES.generic;
}

/** Visar en felruta (role="alert") sist i container, eller byter texten i den som redan finns. */
export function showError(container, message) {
  let box = container.querySelector(':scope > .zb-error');
  if (!box) {
    box = h('div', { class: 'zb-error', role: 'alert' });
    container.append(box);
  }
  box.textContent = message;
  return box;
}

export function clearError(container) {
  container.querySelector(':scope > .zb-error')?.remove();
}

/** Frågar ägaren. Svarar true för Ja och false för Avbryt (eller Esc). */
export function confirmDialog(message, { confirmText = 'Ja', cancelText = 'Avbryt' } = {}) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: 'zb-dialog' },
      h('p', { class: 'zb-body' }, message),
      h('form', { method: 'dialog', class: 'zb-dialog__actions' },
        h('button', { class: 'zb-btn zb-btn--ghost', value: 'cancel' }, cancelText),
        h('button', { class: 'zb-btn zb-btn--primary', value: 'ok' }, confirmText)));
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok');
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
