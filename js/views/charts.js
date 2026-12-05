// Stapeldiagram i ren SVG, utan bibliotek. Följer dataviz-reglerna: tunna staplar med 4 px rundad topp och rak fot,
// 2 px mellanrum mellan staplade segment och mellan grupperade staplar, diskret rutnät, en y-axel med 3–5 runda
// skalsteg (och en nollinje när något är negativt), teckenförklaring för två serier, sparsamma direktetiketter,
// verktygstips vid hovring och fokus och en dold tabellvy. Negativa staplar går nedåt från nollinjen med rundad botten.
// Text har alltid textfärger; seriens färg bärs bara av staplarna och nycklarna bredvid texten.
import { h } from '../ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PLOT_HEIGHT = 180;
const TOP = 22; // plats för direktetiketter ovanför den högsta stapeln
const BOTTOM = 26; // x-axelns etiketter
const RIGHT = 4;
const BAR_MAX = 24;
const RADIUS = 4;
const GAP = 2;
const CHAR_WIDTH = 7; // uppskattad bredd per tecken i 12 px Work Sans
const MIN_WIDTH = 240;

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (name.startsWith('on') && typeof value === 'function') el.addEventListener(name.slice(2).toLowerCase(), value);
    else el.setAttribute(name, String(value));
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

/**
 * Runda skalsteg från 0 till minst max, 3–5 stycken. unit är värdet för ett helt steg (60 för minuter som visas
 * i timmar), så att stegen blir hela timmar när det går. Är min negativt börjar skalan på ett steg vid eller under
 * min, och 0 är alltid ett av stegen. Svarar med värdena i samma enhet som max, i stigande ordning.
 */
export function niceTicks(max, unit = 1, min = 0) {
  const top = Math.max(0, max) / unit;
  const bottom = Math.max(0, -min) / unit;
  if (!(top > 0) && !(bottom > 0)) return [0, unit, 2 * unit];
  const candidates = [0.25, 0.5];
  for (let e = 0; e < 15; e += 1) for (const m of [1, 2, 5]) candidates.push(m * 10 ** e);
  const steps = (value, c) => Math.ceil(value / c - 1e-9);
  const step = candidates.find((c) => steps(top, c) + steps(bottom, c) <= 4);
  let up = steps(top, step);
  let down = steps(bottom, step);
  if (up + down < 2) {
    if (up === 0) down = 2;
    else up = 2 - down;
  }
  return Array.from({ length: up + down + 1 }, (_, i) => (i - down) * step * unit);
}

/** Stapel med rundad topp och rak fot. */
function roundedTop(x, y, w, height, r) {
  return `M${x},${y + height}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + height}Z`;
}

/** Stapel med rak topp (vid nollinjen) och rundad botten, för negativa värden. */
function roundedBottom(x, y, w, height, r) {
  return `M${x},${y}V${y + height - r}A${r},${r} 0 0 0 ${x + r},${y + height}H${x + w - r}A${r},${r} 0 0 0 ${x + w},${y + height - r}V${y}Z`;
}

const textWidth = (s) => s.length * CHAR_WIDTH;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/**
 * Ett stapeldiagram med en eller två serier, staplade eller grupperade.
 * - bars: [{ label, tick?, href, segments: [{ value, series, href?, ariaLabel? }], note?, noteValue? }], där label
 *   är stapelns namn ("Vecka 47"), tick den korta texten under stapeln (annars label) och href dit stapeln länkar.
 *   note är en direktetikett över stapeln eller gruppen ("Resultat nov 600,00 kr") och noteValue värdet bakom den,
 *   som står i verktygstipset och tabellvyn under rubriken noteLabel. Får inte alla etiketter plats glesas de ut
 *   som etiketterna under staplarna; den senaste står alltid. En etikett kan bli bredare än sin grupp, så den bör
 *   själv säga vilken stapel den hör till ("Resultat dec 600,00 kr").
 * - series: [{ key, label, cssVar }] nerifrån och upp (staplat) eller från vänster (grupperat). cssVar är färgens
 *   variabel, t.ex. '--zb-chart-billed'.
 * - layout: 'stacked' (standard) staplar serierna på varandra, 'grouped' ställer dem bredvid varandra. Grupperat
 *   är varje serie en egen länk, med segmentets href och ariaLabel.
 * - formatValue(value) ger texten för ett värde, t.ex. formatHours.
 * - ariaUnit: vad värdet heter i tabellvyn när det finns en serie, t.ex. 'Timmar'.
 * - categoryLabel: rubriken för stapelnamnen i tabellvyn, t.ex. 'Vecka'.
 * - unit: värdet för ett helt skalsteg (60 för minuter), width: bredden i px att rita för innan diagrammet mätts.
 * Diagrammet ritas i verklig pixelbredd (viewBox = bredden) och ritas om när bredden ändras, så att texten
 * behåller sin storlek. Svarar med ett <figure> med SVG, teckenförklaring, verktygstips och tabellvy.
 */
export function barChart({
  title, bars, series, formatValue, ariaUnit = 'Värde', categoryLabel = '', unit = 1, width = 640, layout = 'stacked', noteLabel = '',
}) {
  const grouped = layout === 'grouped';
  const multi = series.length > 1;
  const stacked = multi && !grouped;
  const segmentOf = (bar, key) => bar.segments.find((s) => s.series === key);
  const valueOf = (bar, key) => segmentOf(bar, key)?.value ?? 0;
  const totals = bars.map((bar) => series.reduce((sum, s) => sum + valueOf(bar, s.key), 0));
  // Skalans omfång: grupperade staplar står var för sig, staplade segment läggs uppåt och nedåt var för sig.
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  const extent = bars.flatMap((bar) => {
    const values = series.map((s) => valueOf(bar, s.key));
    return grouped ? values : [sum(values.filter((v) => v > 0)), sum(values.filter((v) => v < 0))];
  });
  const ticks = niceTicks(Math.max(0, ...extent), unit, Math.min(0, ...extent));
  const minTick = ticks[0];
  const maxTick = ticks.at(-1);
  const tickTexts = ticks.map(formatValue);
  const hasNotes = bars.some((bar) => bar.note != null);
  const noteText = (bar) => (bar.noteValue == null ? '' : formatValue(bar.noteValue));

  const ariaLabel = (bar, i) => {
    const total = `${bar.label}: ${formatValue(totals[i])}`;
    if (!stacked) return total;
    return `${total}. ${series.map((s) => `${s.label} ${formatValue(valueOf(bar, s.key))}`).join(', ')}`;
  };

  const tooltip = h('div', { class: 'zb-chart__tooltip', 'aria-hidden': 'true', hidden: true });
  const plot = h('div', { class: 'zb-chart__plot' });
  const figure = h('figure', { class: 'zb-chart', 'aria-label': title },
    multi ? h('ul', { class: 'zb-chart__legend', 'aria-hidden': 'true' }, series.map((s) => h('li', {},
      h('span', { class: 'zb-chart__swatch', style: `background: var(${s.cssVar})` }), s.label))) : null,
    plot,
    tooltip,
    table());

  let drawnWidth = 0;
  let geometry = null;

  function table() {
    const head = grouped ? [categoryLabel, ...series.map((s) => s.label)]
      : stacked ? [categoryLabel, ...series.map((s) => s.label), 'Totalt'] : [categoryLabel, ariaUnit];
    if (noteLabel) head.push(noteLabel);
    return h('div', { class: 'zb-visually-hidden' }, h('table', {},
      h('caption', {}, title),
      h('thead', {}, h('tr', {}, head.map((text) => h('th', { scope: 'col' }, text)))),
      h('tbody', {}, bars.map((bar, i) => h('tr', {},
        h('th', { scope: 'row' }, bar.label),
        multi ? series.map((s) => h('td', {}, formatValue(valueOf(bar, s.key)))) : null,
        grouped ? null : h('td', {}, formatValue(totals[i])),
        noteLabel ? h('td', {}, noteText(bar)) : null)))));
  }

  function showTooltip(i) {
    const bar = bars[i];
    const rows = multi
      ? (grouped ? series : [...series].reverse()).map((s) => h('div', { class: 'zb-chart__tiprow' },
        h('span', { class: 'zb-chart__key', style: `background: var(${s.cssVar})` }),
        h('strong', {}, formatValue(valueOf(bar, s.key))), ' ', h('span', {}, s.label)))
      : [];
    // Staplat: summan. Grupperat finns ingen summa, utan etikettens värde (t.ex. resultatet).
    const last = grouped
      ? (noteLabel && bar.noteValue != null ? h('div', { class: 'zb-chart__tiprow zb-chart__tiptotal' },
        h('strong', {}, noteText(bar)), ' ', h('span', {}, noteLabel)) : null)
      : h('div', { class: 'zb-chart__tiprow zb-chart__tiptotal' },
        h('strong', {}, formatValue(totals[i])), stacked ? ' totalt' : null);
    tooltip.replaceChildren(
      h('div', { class: 'zb-chart__tiptitle' }, bar.label),
      ...rows,
      last);
    tooltip.hidden = false;
    // Bredvid stapeln, inte ovanpå: till höger om den får plats, annars till vänster.
    const { left, slot, barTop } = geometry;
    const tipWidth = tooltip.offsetWidth;
    const tipHeight = tooltip.offsetHeight;
    const right = left + slot * (i + 1) + 4;
    const x = right + tipWidth <= drawnWidth ? right : left + slot * i - 4 - tipWidth;
    tooltip.style.left = `${Math.max(0, x)}px`;
    tooltip.style.top = `${plot.offsetTop + clamp(barTop[i] - tipHeight / 2, 0, TOP + PLOT_HEIGHT - tipHeight)}px`;
  }

  function hideTooltip() {
    tooltip.hidden = true;
  }

  function draw(fullWidth) {
    const w = Math.max(MIN_WIDTH, Math.round(fullWidth));
    const focused = [...plot.querySelectorAll('.zb-chart__bar')].indexOf(document.activeElement);
    drawnWidth = w;
    const left = Math.max(...tickTexts.map(textWidth)) + 10;
    const plotWidth = w - left - RIGHT;
    const n = bars.length;
    const slot = plotWidth / n;
    const seriesCount = series.length;
    // Grupperat: seriernas staplar bredvid varandra med 2 px mellanrum, tillsammans ungefär som en stapel.
    const barWidth = grouped
      ? Math.min(BAR_MAX, Math.max(3, Math.round((slot * 0.7 - (seriesCount - 1) * GAP) / seriesCount)))
      : Math.min(BAR_MAX, Math.max(3, Math.round(slot * 0.6)));
    const markWidth = grouped ? seriesCount * barWidth + (seriesCount - 1) * GAP : barWidth;
    const base = TOP + PLOT_HEIGHT;
    const span = maxTick - minTick;
    const zero = TOP + (maxTick / span) * PLOT_HEIGHT; // = base när inget är negativt
    const y = (v) => zero - (v / span) * PLOT_HEIGHT;
    const crisp = (v) => Math.round(v) + 0.5;

    const grid = svg('g', { class: 'zb-chart__axis', 'aria-hidden': 'true' },
      ticks.map((t, i) => [
        svg('line', {
          class: minTick < 0 && t === 0 ? 'zb-chart__grid zb-chart__zero' : 'zb-chart__grid',
          x1: left, x2: w - RIGHT, y1: crisp(y(t)), y2: crisp(y(t)),
        }),
        svg('text', { class: 'zb-chart__ytick', x: left - 8, y: y(t), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, tickTexts[i]),
      ]));

    // Etiketterna under staplarna glesas ut så att de inte krockar. Den senaste stapeln har alltid etikett.
    const tickWidth = Math.max(...bars.map((b) => textWidth(b.tick ?? b.label))) + 6;
    const every = Math.max(1, Math.ceil(tickWidth / slot));
    const xLabels = svg('g', { class: 'zb-chart__axis', 'aria-hidden': 'true' },
      bars.map((bar, i) => ((n - 1 - i) % every === 0
        ? svg('text', { class: 'zb-chart__xtick', x: left + slot * (i + 0.5), y: base + 17, 'text-anchor': 'middle' }, bar.tick ?? bar.label)
        : null)));

    const barTop = [];
    const hover = (i) => ({ onpointerenter: () => showTooltip(i), onpointerleave: hideTooltip, onfocus: () => showTooltip(i), onblur: hideTooltip });

    /** En grupp: en länk per serie, positiva staplar uppåt och negativa nedåt från nollinjen. */
    function group(bar, i) {
      const x0 = Math.round(left + slot * (i + 0.5) - markWidth / 2);
      let highest = zero;
      const links = series.map((s, j) => {
        const segment = segmentOf(bar, s.key);
        const value = segment?.value ?? 0;
        const x = x0 + j * (barWidth + GAP);
        const height = (Math.abs(value) / span) * PLOT_HEIGHT;
        const r = Math.min(RADIUS, barWidth / 2, height);
        const style = `fill: var(${s.cssVar})`;
        if (value > 0) highest = Math.min(highest, zero - height);
        return svg('a', {
          class: 'zb-chart__bar', href: segment?.href ?? bar.href,
          'aria-label': segment?.ariaLabel ?? `${bar.label}, ${s.label}: ${formatValue(value)}`, ...hover(i),
        },
        svg('rect', { class: 'zb-chart__hit', x: left + slot * i + (slot / seriesCount) * j, y: TOP, width: slot / seriesCount, height: PLOT_HEIGHT }),
        height > 0 ? svg('path', {
          class: 'zb-chart__mark', style,
          d: value > 0 ? roundedTop(x, zero - height, barWidth, height, r) : roundedBottom(x, zero, barWidth, height, r),
        }) : null);
      });
      barTop[i] = highest;
      return svg('g', { class: 'zb-chart__group' }, links);
    }

    const marks = bars.map((bar, i) => {
      if (grouped) return group(bar, i);
      const x = Math.round(left + slot * (i + 0.5) - barWidth / 2);
      const shapes = [];
      let bottom = zero;
      const parts = series.map((s) => ({ s, value: valueOf(bar, s.key) })).filter((p) => p.value > 0);
      parts.forEach(({ s, value }, k) => {
        const height = (value / span) * PLOT_HEIGHT;
        const top = bottom - height;
        const isTop = k === parts.length - 1;
        const drawnTop = isTop ? top : top + GAP; // 2 px yta mellan segmenten
        const drawnHeight = bottom - drawnTop;
        if (drawnHeight > 0) {
          const style = `fill: var(${s.cssVar})`;
          shapes.push(isTop
            ? svg('path', { class: 'zb-chart__mark', style, d: roundedTop(x, drawnTop, barWidth, drawnHeight, Math.min(RADIUS, barWidth / 2, drawnHeight)) })
            : svg('rect', { class: 'zb-chart__mark', style, x, y: drawnTop, width: barWidth, height: drawnHeight }));
        }
        bottom = top;
      });
      // Negativa segment läggs nedåt från nollinjen; det understa får rundad botten.
      let below = zero;
      const negative = series.map((s) => ({ s, value: valueOf(bar, s.key) })).filter((p) => p.value < 0);
      negative.forEach(({ s, value }, k) => {
        const end = below + (-value / span) * PLOT_HEIGHT;
        const isBottom = k === negative.length - 1;
        const drawnHeight = (isBottom ? end : end - GAP) - below;
        if (drawnHeight > 0) {
          const style = `fill: var(${s.cssVar})`;
          shapes.push(isBottom
            ? svg('path', { class: 'zb-chart__mark', style, d: roundedBottom(x, below, barWidth, drawnHeight, Math.min(RADIUS, barWidth / 2, drawnHeight)) })
            : svg('rect', { class: 'zb-chart__mark', style, x, y: below, width: barWidth, height: drawnHeight }));
        }
        below = end;
      });
      barTop[i] = bottom;
      return svg('a', { class: 'zb-chart__bar', href: bar.href, 'aria-label': ariaLabel(bar, i), ...hover(i) },
      svg('rect', { class: 'zb-chart__hit', x: left + slot * i, y: TOP, width: slot, height: PLOT_HEIGHT }),
      shapes);
    });

    // Direktetiketter bara på den senaste stapeln och den högsta, och den högsta bara när de inte krockar.
    // Har staplarna egna etiketter (note) står de i stället, så många som får plats.
    const last = n - 1;
    const highest = totals.indexOf(Math.max(...totals));
    const labelled = [last];
    if (highest !== last && totals[highest] > 0) {
      const distance = slot * Math.abs(last - highest);
      if (distance > (textWidth(formatValue(totals[highest])) + textWidth(formatValue(totals[last]))) / 2 + 8) labelled.push(highest);
    }
    /** Platsen för summan över stapel i: över alla staplar den sträcker sig över, så att en högre granne inte skär igenom texten. */
    const labelAt = (i, content) => {
      const half = textWidth(content) / 2;
      const cx = clamp(left + slot * (i + 0.5), left + half, w - RIGHT - half);
      const under = barTop.filter((_, j) => Math.abs(left + slot * (j + 0.5) - cx) < half + markWidth / 2 + 2);
      return { x: cx, y: Math.min(...under) - 6, 'text-anchor': 'middle' };
    };
    // Etiketterna glesas ut med jämna steg från den senaste. En etikett står centrerad över sin grupp; når den
    // utanför diagrammet ligger den i stället kant i kant med gruppens högra (eller vänstra) sida, så att den hålls
    // vid sin egen grupp. En etikett som ändå skulle krocka med sin högra granne hoppas över.
    const noteAt = (i, content) => {
      const width = textWidth(content);
      const centre = left + slot * (i + 0.5);
      let x = centre;
      let anchor = 'middle';
      let from = centre - width / 2;
      if (from + width > w - RIGHT) {
        x = centre + markWidth / 2;
        anchor = 'end';
        from = x - width;
      } else if (from < left) {
        x = centre - markWidth / 2;
        anchor = 'start';
        from = x;
      }
      const to = from + width;
      const under = barTop.filter((_, j) => {
        const c = left + slot * (j + 0.5);
        return c + markWidth / 2 + 2 > from && c - markWidth / 2 - 2 < to;
      });
      return { attrs: { x, y: Math.min(...under) - 6, 'text-anchor': anchor }, from, to };
    };
    const noteEvery = Math.max(1, Math.ceil((Math.max(...bars.map((b) => textWidth(b.note ?? ''))) + 8) / slot));
    const notes = [];
    let leftmost = Infinity;
    for (let i = last; i >= 0; i -= noteEvery) {
      if (bars[i].note == null) continue;
      const place = noteAt(i, bars[i].note);
      if (place.to + 8 > leftmost) continue;
      leftmost = place.from;
      notes.unshift(svg('text', { class: 'zb-chart__note', ...place.attrs }, bars[i].note));
    }
    const values = svg('g', { 'aria-hidden': 'true' }, hasNotes ? notes
      : grouped ? [] : labelled.filter((i) => totals[i] > 0).map((i) => {
        const text = formatValue(totals[i]);
        return svg('text', { class: 'zb-chart__value', ...labelAt(i, text) }, text);
      }));

    geometry = { left, slot, barTop };
    const height = base + BOTTOM;
    plot.replaceChildren(svg('svg', { class: 'zb-chart__svg', viewBox: `0 0 ${w} ${height}`, width: '100%', height, focusable: 'false' },
      grid, xLabels, marks, values));
    hideTooltip();
    if (focused >= 0) plot.querySelectorAll('.zb-chart__bar')[focused]?.focus();
  }

  draw(width);
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(([entry]) => {
      if (!figure.isConnected) {
        observer.disconnect();
        return;
      }
      const next = Math.max(MIN_WIDTH, Math.round(entry.contentRect.width));
      if (entry.contentRect.width > 0 && next !== drawnWidth) draw(next);
    });
    observer.observe(plot);
  }
  return figure;
}
