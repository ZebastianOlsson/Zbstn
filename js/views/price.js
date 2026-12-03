// Gemensamma hjälpare för timprisfält i vyerna (Kunder och Inställningar).
import { parseKronor, formatKronor } from '../core/format.js';

/** Kronor för ett inmatningsfält: "1 250" för hela kronor, annars "1 250,50". Tomt när värde saknas. */
export function priceField(ore) {
  if (ore == null) return '';
  return formatKronor(ore).replace(/ /g, ' ').replace(/,00 kr$/, '').replace(/ kr$/, '');
}

/** Pris i öre eller null. Noll och mindre räknas som ogiltigt eftersom databasen kräver mer än 0. */
export function parsePrice(text) {
  const ore = parseKronor(text);
  return ore != null && ore > 0 ? ore : null;
}
