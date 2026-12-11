// Intäkter, kostnader och resultat (alla belopp exkl. moms, i öre).
import { countsAsRevenue } from './invoice.js';
import { expenseTotals, isCounted } from './expenses.js';

const revenueOre = (invoices, period) => invoices
  .filter((inv) => countsAsRevenue(inv, period))
  .reduce((sum, inv) => sum + inv.amount_ex_vat_ore, 0);

// Januari till och med månaden för `today`.
export function resultByMonth(invoices, rows, today) {
  const year = today.slice(0, 4);
  const last = Number(today.slice(5, 7));
  const months = [];
  for (let m = 1; m <= last; m += 1) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    const rev = revenueOre(invoices, month);
    const cost = expenseTotals(rows, { month }).exOre;
    months.push({ month, revenueOre: rev, costOre: cost, resultOre: rev - cost });
  }
  return months;
}

// Intäkter, kostnader och resultat för ett helt år (framtida datum inklusive).
export function resultForYear(invoices, rows, year) {
  const rev = revenueOre(invoices, year);
  const cost = expenseTotals(rows, { year }).exOre;
  return { revenueOre: rev, costOre: cost, resultOre: rev - cost };
}

// Kostnaden gäller hela året, framtida datum inklusive. Felrader räknas oavsett datum.
export function resultCards(invoices, rows, today) {
  const { revenueOre: revenueYearOre, costOre: costYearOre, resultOre: resultYearOre } =
    resultForYear(invoices, rows, today.slice(0, 4));
  return {
    revenueYearOre,
    costYearOre,
    resultYearOre,
    errorCount: rows.filter((row) => !isCounted(row)).length,
  };
}
