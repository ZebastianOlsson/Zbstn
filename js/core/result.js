// Intäkter, kostnader och resultat (alla belopp exkl. moms, i öre).
import { countsAsRevenue } from './invoice.js';
import { expenseTotals, isCounted } from './expenses.js';
import { fiscalMonths, fiscalYearOf } from './fiscalYear.js';

const revenueOre = (invoices, period) => invoices
  .filter((inv) => countsAsRevenue(inv, period))
  .reduce((sum, inv) => sum + inv.amount_ex_vat_ore, 0);

// Räkenskapsårets månader till och med månaden för `today`. Utan `fiscalYear` gäller kalenderåret.
export function resultByMonth(invoices, rows, today, fiscalYear = fiscalYearOf(null, today)) {
  const dates = [...invoices.filter((inv) => countsAsRevenue(inv, fiscalYear)).map((inv) => inv.invoice_date),
    ...rows.filter(isCounted).map((row) => row.date)];
  return fiscalMonths(fiscalYear, dates, today).map((month) => {
    const rev = revenueOre(invoices, month);
    const cost = expenseTotals(rows, { month }).exOre;
    return { month, revenueOre: rev, costOre: cost, resultOre: rev - cost };
  });
}

// Intäkter, kostnader och resultat för ett helt år (framtida datum inklusive). `period` är 'ÅÅÅÅ' eller { from?, to }.
export function resultForYear(invoices, rows, period) {
  const rev = revenueOre(invoices, period);
  const cost = expenseTotals(rows, typeof period === 'string' ? { year: period } : { range: period }).exOre;
  return { revenueOre: rev, costOre: cost, resultOre: rev - cost };
}

// Kostnaden gäller hela året, framtida datum inklusive. Felrader räknas oavsett datum.
export function resultCards(invoices, rows, today, fiscalYear = fiscalYearOf(null, today)) {
  const { revenueOre: revenueYearOre, costOre: costYearOre, resultOre: resultYearOre } =
    resultForYear(invoices, rows, fiscalYear);
  return {
    revenueYearOre,
    costYearOre,
    resultYearOre,
    errorCount: rows.filter((row) => !isCounted(row)).length,
  };
}
