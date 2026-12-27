// Att göra på Översikt: förfallna fakturor, avslutade månader att fakturera, nära datum och uppdrag som snart slutar.
import { displayStatus } from './invoice.js';
import { toInvoice } from './dashboard.js';
import { upcoming } from './companyCalendar.js';
import { assignmentOverview } from './assignments.js';

export const SOON_DAYS = 14; // så nära eller närmare är ett datum i Bolagskalender något att göra nu

/** Det som databasen vet: { overdue: { count, ore }, billing: rader ur toInvoice för avslutade månader, äldst först }. */
export function databaseTodo({ entries, invoices, today }) {
  const overdue = invoices.filter((inv) => displayStatus(inv, today) === 'overdue');
  return {
    overdue: { count: overdue.length, ore: overdue.reduce((sum, inv) => sum + inv.total_ore, 0) },
    billing: toInvoice(entries).filter((r) => r.month < today.slice(0, 7)),
  };
}

/** Datumen i Bolagskalender som har passerat eller infaller inom SOON_DAYS, i datumordning. */
export function calendarTodo(rows, today) {
  const { overdue, soon } = upcoming(rows, today, SOON_DAYS);
  return [...overdue, ...soon];
}

/** Uppdragen där påminnelsetiden har börjat. */
export const assignmentTodo = (rows, entries, today) => assignmentOverview(rows, entries, today).items
  .filter((item) => item.status === 'ending');
