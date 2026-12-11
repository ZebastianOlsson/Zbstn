// Fellistan under ett avsnitt på Översikt: rader i arket som inte gick att läsa. Visar högst MAX rader och sedan hur många till.
import { h } from '../ui.js';

const MAX = 5;

// items: [{ tab, row, message }]. Ger null när listan är tom.
export function problemList(items) {
  if (items.length === 0) return null;
  const rest = items.length - MAX;
  return h('ul', { class: 'zb-small zb-dash__moneyproblems' },
    items.slice(0, MAX).map((p) => h('li', {}, `Rad ${p.row} i fliken ${p.tab}: ${p.message}`)),
    rest > 0 ? h('li', {}, `… och ${rest} ${rest === 1 ? 'rad' : 'rader'} till med fel.`) : null);
}
