const MAX_LEVEL = 3;
const TAB_WIDTH = 4;
const MARKERS = ['-', '•', '*'];

/**
 * @typedef {{level: number, text: string}} NoteItem
 */

// Bredden på radens inledande blanksteg; en tab räknas som 4.
export function measureIndent(line) {
  let width = 0;
  for (const c of line) {
    if (c === ' ') width += 1;
    else if (c === '\t') width += TAB_WIDTH;
    else break;
  }
  return width;
}

// Gör indragsbredder till nivåer 0–3. En tracker per lista, mata den med varje rad i ordning.
export function createIndentTracker() {
  const stack = [];
  return {
    next(width) {
      if (stack.length === 0) {
        stack.push(width);
        return 0;
      }
      if (width > stack.at(-1)) {
        stack.push(width);
        return Math.min(stack.length - 1, MAX_LEVEL);
      }
      while (stack.length > 1 && width < stack.at(-1)) stack.pop();
      if (width < stack[0]) stack[0] = width;
      return Math.min(stack.length - 1, MAX_LEVEL);
    },
  };
}

function stripMarker(trimmed) {
  if (!MARKERS.includes(trimmed[0])) return trimmed;
  if (trimmed.length === 1) return '';
  return /\s/.test(trimmed[1]) ? trimmed.slice(2).trimStart() : trimmed;
}

/** @returns {NoteItem[]} */
export function parseNotes(raw) {
  const items = [];
  if (typeof raw !== 'string' || raw.trim() === '') return items;
  const tracker = createIndentTracker();
  for (const line of raw.split('\n')) {
    const text = stripMarker(line.trim());
    if (text === '') continue;
    items.push({ level: tracker.next(measureIndent(line)), text });
  }
  return items;
}

/** @param {NoteItem[]} items */
export function serializeNotes(items) {
  return items
    .map(({ level, text }) => ' '.repeat(2 * Math.min(Math.max(level, 0), MAX_LEVEL)) + '- ' + text)
    .join('\n');
}

export function normalizeNotes(raw) {
  return serializeNotes(parseNotes(raw));
}

export function notesSummary(stored, maxChars) {
  const joined = parseNotes(stored).filter((i) => i.level === 0).map((i) => i.text).join(' · ');
  if (joined.length <= maxChars) return joined;
  if (maxChars <= 0) return '';
  return joined.slice(0, maxChars - 1).trimEnd() + '…';
}

export function mergeNotes(existing, incoming) {
  const a = normalizeNotes(existing);
  const b = normalizeNotes(incoming);
  if (a === '') return b;
  if (b === '') return a;
  return `${a}\n${b}`;
}
