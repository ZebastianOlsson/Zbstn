// Momsunderlag för ett kalenderår eller räkenskapsår: rutorna i momsdeklarationen och en tabell per månad.
// Pengar är heltal i öre. Faktureringsmetoden: fakturor räknas enligt countsAsRevenue.
import { countsAsRevenue } from './invoice.js';
import { isCounted, inPeriod } from './expenses.js';
import { fiscalMonths, fiscalYearOf } from './fiscalYear.js';

const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0);

// skipped = rader som inte räknas: inom året, och rader utan giltigt datum (de hör till alla år).
// rows är null när kostnaderna inte har kunnat läsas. Då är allt som beror på dem null.
// year är 'ÅÅÅÅ' eller ett räkenskapsår (fiscalYear.js).
export function vatReport(invoices, rows, year) {
  const period = typeof year === 'string' ? fiscalYearOf(null, `${year}-12-31`) : year;
  const counted = invoices.filter((inv) => countsAsRevenue(inv, period));
  const box05 = sum(counted, (inv) => inv.amount_ex_vat_ore);
  const box10 = sum(counted, (inv) => inv.vat_ore);

  const inYear = rows === null ? [] : rows.filter((row) => inPeriod(row, { range: period }));
  const costs = inYear.filter(isCounted);
  // Rader utan giltigt datum hör till inget år och räknas aldrig, men får inte falla bort tyst.
  const undated = rows === null ? [] : rows.filter((row) => row.date === null && !isCounted(row));
  const eu = costs.filter((row) => row.foreign === 'eu');
  const nonEu = costs.filter((row) => row.foreign === 'non_eu');

  const months = [];
  for (const month of fiscalMonths(period, [...counted.map((inv) => inv.invoice_date), ...costs.map((row) => row.date)])) {
    const invoiceVat = sum(counted.filter((inv) => inv.invoice_date.slice(0, 7) === month), (inv) => inv.vat_ore);
    if (rows === null) {
      months.push({ month, outOre: invoiceVat, inOre: null, netOre: null });
    } else {
      const monthCosts = costs.filter((row) => row.date.slice(0, 7) === month);
      const reverse = sum(monthCosts, (row) => row.reverseVatOre);
      const outOre = invoiceVat + reverse;
      const inOre = sum(monthCosts, (row) => row.vatOre) + reverse;
      months.push({ month, outOre, inOre, netOre: outOre - inOre });
    }
  }

  if (rows === null) {
    return { box05, box10, box21: null, box22: null, box30: null, box48: null, box49: null, skipped: null, months };
  }
  const box30 = sum([...eu, ...nonEu], (row) => row.reverseVatOre);
  const box48 = sum(costs, (row) => row.vatOre) + box30;
  return {
    box05,
    box10,
    box21: sum(eu, (row) => row.exVatOre),
    box22: sum(nonEu, (row) => row.exVatOre),
    box30,
    box48,
    box49: box10 + box30 - box48,
    skipped: inYear.length - costs.length + undated.length,
    months,
  };
}

/**
 * Rutorna i momsdeklarationens ordning, för ett underlag där kostnaderna är lästa: { box, label, ore, optional }. optional är
 * rutorna för utländska köp, som bara behöver visas när de inte är 0. Ruta 49 är alltid positiv, och texten säger åt vilket håll.
 */
export function vatBoxes(report) {
  const refund = report.box49 < 0;
  return [
    { box: '05', label: 'Momspliktig försäljning', ore: report.box05, optional: false },
    { box: '10', label: 'Utgående moms 25 %', ore: report.box10, optional: false },
    { box: '21', label: 'Tjänster köpta från annat EU-land', ore: report.box21, optional: true },
    { box: '22', label: 'Tjänster köpta från land utanför EU', ore: report.box22, optional: true },
    { box: '30', label: 'Utgående moms på tjänsteköp från utlandet', ore: report.box30, optional: true },
    { box: '48', label: 'Ingående moms att dra av', ore: report.box48, optional: false },
    { box: '49', label: refund ? 'Moms att få tillbaka' : 'Moms att betala', ore: refund ? -report.box49 : report.box49, optional: false },
  ];
}
