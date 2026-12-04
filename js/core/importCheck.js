import { FLAG } from './diary.js';
import { dayOfWeek, formatHours } from './format.js';

const ERRORS = [FLAG.INVALID_DATE, FLAG.MISSING_HOURS, FLAG.INVALID_HOURS];
const INFOS = [FLAG.WEEKEND, FLAG.CONTINUATION_LINE, FLAG.NO_BULLET_MARKER, FLAG.HOURS_ON_DATE_LINE];

// Gräns för TOO_MANY_HOURS: 14 timmar.
const MAX_PLAUSIBLE_MINUTES = 840;

export const CHOICE_NONE = '';
export const CHOICE_NEW = 'new';

const TEXTS = Object.freeze({
  [FLAG.INVALID_DATE]: ['Ogiltigt datum', 'Ogiltigt datum'],
  [FLAG.MISSING_HOURS]: ['Timmar saknas', 'Timmar saknas'],
  [FLAG.INVALID_HOURS]: ['Ogiltiga timmar', 'Timmarna kunde inte tolkas'],
  [FLAG.DUPLICATE_IN_PASTE]: ['Dubblett', 'Datumet förekommer flera gånger i texten'],
  [FLAG.ALREADY_IN_DATABASE]: ['Finns redan', 'Det finns redan tid registrerad för datumet'],
  [FLAG.YEAR_DEVIATES]: ['Årtalet avviker', 'Årtalet avviker från övriga datum i månaden'],
  [FLAG.MONTH_DEVIATES]: ['Månaden avviker', 'Månaden avviker från rubriken'],
  [FLAG.FUTURE_DATE]: ['Framtida datum', 'Datumet ligger i framtiden'],
  [FLAG.OUT_OF_ORDER]: ['Fel ordning', 'Datumet står i fel ordning'],
  [FLAG.TOO_MANY_HOURS]: ['Många timmar', 'Ovanligt många timmar för en dag'],
  [FLAG.UNRECOGNIZED_LINE]: ['Okänd rad', 'Raden kunde inte tolkas'],
  [FLAG.UNKNOWN_MONTH]: ['Okänd månad', 'Okänt månadsnamn i rubriken'],
  [FLAG.HEADER_SAYS_INVOICED]: ['Rubriken säger fakturerad', 'Rubriken anger att månaden redan är fakturerad'],
  [FLAG.DATE_LINE_HAS_TEXT]: ['Text efter datum', 'Datumraden har extra text som inte lästes in'],
  [FLAG.LOOKS_LIKE_DATE_OR_HOURS]: ['Kontrollera rad', 'En rad i anteckningarna ser ut som ett datum eller timmar – kontrollera'],
  [FLAG.SHEET_SAYS_INVOICED]: ['Fakturerad i arket', 'Raden har status Fakturerad i kalkylarket'],
  [FLAG.WEEKEND]: ['Helg', 'Datumet är en helg'],
  [FLAG.CONTINUATION_LINE]: ['Fortsättningsrad', 'Rad utan punkttecken har lagts till föregående punkt'],
  [FLAG.NO_BULLET_MARKER]: ['Utan punkttecken', 'Rad utan punkttecken har gjorts om till punkt'],
  [FLAG.HOURS_ON_DATE_LINE]: ['Timmar på datumraden', 'Timmarna stod på datumraden'],
});

function textsOf(flag) {
  const texts = TEXTS[flag];
  if (!texts) throw new RangeError(`Okänd flagga: ${flag}`);
  return texts;
}

export function flagSeverity(flag) {
  if (ERRORS.includes(flag)) return 'error';
  if (INFOS.includes(flag)) return 'info';
  return 'warning';
}

export function excludesByDefault(flag) {
  return flagSeverity(flag) === 'error' || flag === FLAG.DUPLICATE_IN_PASTE || flag === FLAG.ALREADY_IN_DATABASE
    || flag === FLAG.SHEET_SAYS_INVOICED;
}

export const flagLabel = (flag) => textsOf(flag)[0];
export const flagMessage = (flag) => textsOf(flag)[1];

const yearOf = (iso) => Number(iso.slice(0, 4));
const monthOf = (iso) => Number(iso.slice(5, 7));

// Nyckel för dubblettkontrollen: sektioner med samma projekt, eller som skapar samma nya kund
// (utan skiftläge och yttre blanksteg), delar nyckel. Sektioner utan mål jämförs bara med sig själva.
function targetKey(section, project, newCustomer) {
  if (project !== null && project !== undefined) return `project:${project}`;
  if (typeof newCustomer === 'string' && newCustomer.trim() !== '') return `new:${newCustomer.trim().toUpperCase()}`;
  return `section:${section}`;
}

// Vanligaste året; vid lika många det senaste. null om inget datum är giltigt.
function majorityYear(section) {
  const counts = new Map();
  for (const d of section.days) {
    if (d.date) counts.set(yearOf(d.date), (counts.get(yearOf(d.date)) ?? 0) + 1);
  }
  let best = null;
  for (const [year, count] of counts) {
    if (best === null || count > best.count || (count === best.count && year > best.year)) best = { year, count };
  }
  return best === null ? null : best.year;
}

// Dagindex utanför den längsta icke-avtagande följden av datum. Vid lika långa kandidater väljs den
// som slutar sist och, bakåt, använder de tidigaste indexen.
function outOfOrderDays(section) {
  const idx = [];
  section.days.forEach((d, i) => { if (d.date) idx.push(i); });
  const n = idx.length;
  if (n === 0) return new Set();
  const dates = idx.map((i) => section.days[i].date);
  const len = new Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (dates[j] <= dates[i] && len[j] + 1 > len[i]) len[i] = len[j] + 1;
    }
  }
  const result = new Set(idx);
  const max = Math.max(...len);
  let cur = len.lastIndexOf(max);
  for (;;) {
    result.delete(idx[cur]);
    if (len[cur] === 1) break;
    let prev = -1;
    for (let j = 0; j < cur; j++) {
      if (dates[j] <= dates[cur] && len[j] === len[cur] - 1) { prev = j; break; }
    }
    cur = prev;
  }
  return result;
}

export function validateImport(parsed, ctx) {
  const seen = new Set();
  const sections = parsed.sections.map((section, s) => {
    const year = majorityYear(section);
    const outOfOrder = outOfOrderDays(section);
    const project = ctx.projectForSection(s);
    const target = targetKey(s, project, ctx.newCustomerForSection(s));
    const hasProject = project !== null && project !== undefined;

    const rows = section.days.map((day, d) => {
      const flags = [...day.parseFlags];
      if (day.date) {
        if (year !== null && yearOf(day.date) !== year) flags.push(FLAG.YEAR_DEVIATES);
        if (section.month !== null && monthOf(day.date) !== section.month) flags.push(FLAG.MONTH_DEVIATES);
        if (day.date > ctx.today) flags.push(FLAG.FUTURE_DATE);
        if (outOfOrder.has(d)) flags.push(FLAG.OUT_OF_ORDER);
      }
      if (day.minutes !== null && day.minutes > MAX_PLAUSIBLE_MINUTES) flags.push(FLAG.TOO_MANY_HOURS);
      if (day.date) {
        const dow = dayOfWeek(day.date);
        if (dow === 0 || dow === 6) flags.push(FLAG.WEEKEND);
        const key = `${day.date}|${target}`;
        if (seen.has(key)) flags.push(FLAG.DUPLICATE_IN_PASTE);
        else seen.add(key);
        if (hasProject && ctx.existsInDatabase(day.date, project)) flags.push(FLAG.ALREADY_IN_DATABASE);
      }
      const distinct = [...new Set(flags)];
      return { sectionIndex: s, dayIndex: d, day, flags: distinct, includeByDefault: !distinct.some(excludesByDefault) };
    });

    const sectionFlags = [];
    if (section.status === 'invoiced') sectionFlags.push(FLAG.HEADER_SAYS_INVOICED);
    sectionFlags.push(...section.lineIssues.map((i) => i.flag));
    return { sectionIndex: s, section, year, rows, sectionFlags };
  });
  return { sections };
}

export const hasError = (row) => row.flags.some((f) => flagSeverity(f) === 'error');

// Rader med felflagga tas aldrig med; annars gäller användarens kryss, annars förvalet.
export function isIncluded(row, userTick) {
  return !hasError(row) && (userTick ?? row.includeByDefault);
}

// Sektionen har ett mål: "skapa kund" med namn, eller en vald kund med projekt.
export function hasTarget(choice, canCreateCustomer, projectId) {
  if (choice === CHOICE_NEW) return canCreateCustomer;
  return choice !== CHOICE_NONE && projectId !== null && projectId !== undefined;
}

export const needsProject = (section, isIncludedFn, hasTargetValue) =>
  !hasTargetValue && section.rows.some(isIncludedFn);

export function isBlocked(preview, isIncludedFn, sectionHasTargetFn) {
  const hasBlockingErrors = preview.sections.some((s) => s.rows.some((r) => isIncludedFn(r) && hasError(r)));
  return hasBlockingErrors
    || preview.sections.some((s) => needsProject(s, isIncludedFn, sectionHasTargetFn(s.sectionIndex)));
}

export function importTotals(preview, isIncludedFn) {
  const rows = preview.sections.flatMap((s) => s.rows);
  const included = rows.filter(isIncludedFn);
  const minutes = included.reduce((sum, r) => sum + (r.day.minutes ?? 0), 0);
  const word = included.length === 1 ? 'dag' : 'dagar';
  return {
    included: included.length,
    total: rows.length,
    minutes,
    footerText: `${included.length} av ${rows.length} dagar valda · ${formatHours(minutes)}`,
    buttonText: `Importera ${included.length} ${word}`,
    doneText: `Importerade ${included.length} ${word} (${formatHours(minutes)}).`,
  };
}

// Förvalt projekt: "Löpande" om det finns (skiftlägesokänsligt), annars det första i given ordning.
export function defaultProjectId(projects, defaultName) {
  const wanted = defaultName.toLowerCase();
  const match = projects.find((p) => p.name.toLowerCase() === wanted);
  if (match) return match.id;
  return projects.length > 0 ? projects[0].id : null;
}
