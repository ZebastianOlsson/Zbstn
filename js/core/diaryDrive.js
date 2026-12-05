// Jämför dagbok från Drive med det som redan finns i appen: nya dagar, dagar som finns och dagar där tiden skiljer.

const keyOf = (date, customerName) => `${date}|${customerName.trim().toLowerCase()}`;

/**
 * @param {{sections: import('./diary.js').Section[], sheet?: boolean, missingStatus?: boolean}} parsed
 * @param {{date: string, customerName: string, minutes: number}[]} appDays
 * @returns {{parsed: object, newCount: number, existingCount: number,
 *   differs: {date: string, customerName: string, appMinutes: number, sheetMinutes: number|null}[]}}
 */
export function compareDiary(parsed, appDays) {
  const app = new Map();
  for (const { date, customerName, minutes } of appDays) {
    const key = keyOf(date, customerName);
    const entry = app.get(key);
    if (entry) entry.minutes += minutes;
    else app.set(key, { date, customerName, minutes });
  }

  const sheet = new Map(); // nyckel -> summa, eller null när någon dag saknar giltig tid
  let newCount = 0;
  let existingCount = 0;
  const sections = [];
  for (const section of parsed.sections) {
    const days = [];
    for (const day of section.days) {
      const known = day.date !== null && section.customerName !== null
        && app.has(keyOf(day.date, section.customerName));
      if (!known) {
        days.push(day);
        newCount += 1;
        continue;
      }
      existingCount += 1;
      const key = keyOf(day.date, section.customerName);
      const sum = sheet.has(key) ? sheet.get(key) : 0;
      sheet.set(key, sum === null || day.minutes === null ? null : sum + day.minutes);
    }
    if (days.length > 0) sections.push({ ...section, days });
  }

  const differs = [];
  for (const [key, sheetMinutes] of sheet) {
    const { date, customerName, minutes } = app.get(key);
    if (sheetMinutes !== minutes) differs.push({ date, customerName, appMinutes: minutes, sheetMinutes });
  }
  differs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1
    : a.customerName < b.customerName ? -1 : a.customerName > b.customerName ? 1 : 0));
  return { parsed: { ...parsed, sections }, newCount, existingCount, differs };
}
