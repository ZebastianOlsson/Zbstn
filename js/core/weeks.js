import { addDays, dayOfWeek } from './format.js';

const pad4 = (n) => String(n).padStart(4, '0');

// ISO 8601: veckan tillhör det år som dess torsdag ligger i.
export function weekKey(iso) {
  const weekday = dayOfWeek(iso) || 7; // 1 = måndag … 7 = söndag
  const thursday = addDays(iso, 4 - weekday);
  const year = Number(thursday.slice(0, 4));
  const jan1 = `${pad4(year)}-01-01`;
  const dayOfYear = Math.round((Date.parse(thursday) - Date.parse(jan1)) / 86_400_000);
  return { year, week: Math.floor(dayOfYear / 7) + 1 };
}

// Vecka 1 är veckan med den 4 januari.
export function weekMonday({ year, week }) {
  const jan4 = `${pad4(year)}-01-04`;
  const weekday = dayOfWeek(jan4) || 7;
  return addDays(jan4, 1 - weekday + (week - 1) * 7);
}

export function weekSunday(key) {
  return addDays(weekMonday(key), 6);
}

export function weekLabel({ week }) {
  return `V. ${week}`;
}

export function compareWeek(a, b) {
  return a.year - b.year || a.week - b.week;
}
