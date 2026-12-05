// Drive-lägen som inte är 'ok' (loadExpenses i expenseData.js), som Kostnader och Översikt visar likadant:
// inte inställt ger en länk till Inställningar, inte anslutet knappen Anslut Drive, saknade rubriker meddelandet
// och övriga fel meddelandet med Försök igen (eller Anslut Drive när token gått ut eller nekats).
import { h, busy, showError, clearError } from '../ui.js';
import { GoogleError } from '../google.js';
import { EXPENSE_TAB } from '../expenseData.js';

const CONNECT_CODES = new Set(['not_connected', 'expired', 'denied', 'popup']); // felen där Anslut Drive är rätt knapp
const FAILED = 'Något gick fel. Försök igen.';

/**
 * Elementet för ett Drive-läge som inte är 'ok'. result är svaret från loadExpenses, eller { status: 'failed' }
 * när läsningen kastade något annat än ett GoogleError.
 * - connectText: meningen när Drive inte är anslutet, t.ex. 'Anslut Drive för att se kostnader.'
 * - reload(): läser om. Anropas av Försök igen och efter en lyckad anslutning.
 * - tab: flikens namn i meddelandet om saknade rubriker. Dagbok får också veta var rubrikerna ska stå.
 * - notConfiguredText: ersätter inledningen före länken till Inställningar, t.ex. 'Välj kalkylarket i ' (när inte bara Google-inloggningen saknas).
 * - alert: false när samma läge redan visas med role="alert" på sidan, så att det inte läses upp två gånger.
 */
export function driveState(result, { google, reload, connectText, alert = true, tab = EXPENSE_TAB, notConfiguredText = null }) {
  const errorBox = (message) => h('div', { class: 'zb-error', role: alert ? 'alert' : null }, message);

  /** Meddelande och en knapp som ansluter Drive eller försöker igen. Ett misslyckat försök visas under knappen. */
  function stateBox(message, { connect, error }) {
    const failure = h('div', { class: 'zb-drive__failure' });
    const button = h('button', { type: 'button', class: 'zb-btn zb-btn--primary', onclick: async () => {
      clearError(failure);
      if (!connect) return void (await busy(button, reload, 'Läser…'));
      try {
        await busy(button, () => google.connect(), 'Ansluter…');
      } catch (err) {
        return void showError(failure, err instanceof GoogleError ? err.message : FAILED);
      }
      await reload();
    } }, connect ? 'Anslut Drive' : 'Försök igen');
    if (connect) google.preload(); // så att Googles fönster kan öppnas direkt i klicket
    return h('div', { class: 'zb-drive__state' },
      error ? errorBox(message) : h('p', { class: 'zb-body' }, message),
      h('div', { class: 'zb-form__actions' }, button), failure);
  }

  switch (result.status) {
    case 'not_configured':
      if (result.missing.length === 1 && result.missing[0] === 'google') {
        return h('p', { class: 'zb-body' }, 'Google-inloggningen är inte inställd än. ', h('a', { href: '#/installningar' }, 'Se Inställningar'), '.');
      }
      if (notConfiguredText) return h('p', { class: 'zb-body' }, notConfiguredText, h('a', { href: '#/installningar' }, 'Inställningar'), '.');
      return h('p', { class: 'zb-body' }, 'Välj kalkylarket och kvittomappen i ', h('a', { href: '#/installningar' }, 'Inställningar'), '.');
    case 'not_connected':
      return stateBox(connectText, { connect: true });
    case 'missing_headers':
      return errorBox(`Fliken ${tab} saknar rubrikerna: ${result.missingHeaders.join(', ')}.${tab === EXPENSE_TAB ? '' : ' Rubrikerna ska stå på första raden.'}`);
    case 'error':
      return stateBox(result.error.message, { connect: CONNECT_CODES.has(result.error.code), error: true });
    default:
      return stateBox(FAILED, { connect: false, error: true });
  }
}
