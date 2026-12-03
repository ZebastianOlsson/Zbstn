// Gemensam rensning av textfält som sparas (Inställningar och Kunder). Ren och utan DOM.

/** Trimmad text, eller null när fältet är tomt. */
export function textValue(text) {
  const s = (text ?? '').trim();
  return s === '' ? null : s;
}

/**
 * Text på flera rader, t.ex. en adress: radbrytningarna blir \n, varje rad trimmas och tomma rader
 * först och sist tas bort. null när inget finns kvar.
 */
export function multilineValue(text) {
  const lines = (text ?? '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim());
  while (lines.length > 0 && lines[0] === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.length === 0 ? null : lines.join('\n');
}

/** Värdet för ett inmatningsfält: tomt när värde saknas. */
export function fieldText(value) {
  return value ?? '';
}
