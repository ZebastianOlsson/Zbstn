// Stapeldiagram i ren SVG, utan bibliotek. Följer dataviz-reglerna: tunna staplar med 4 px rundad topp och rak fot,
// 2 px mellanrum mellan staplade segment, diskret rutnät, en y-axel med 3–5 runda skalsteg, teckenförklaring för
// två serier, sparsamma direktetiketter, verktygstips vid hovring och fokus och en dold tabellvy.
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
 * i timmar), så att stegen blir hela timmar när det går. Svarar med värdena i samma enhet som max.
 */
export function niceTicks(max, unit = 1) {
  const top = max / unit;
  if (!(top > 0)) return [0, unit, 2 * unit];
  const candidates = [0.25, 0.5];
  for (let e = 0; e < 15; e += 1) for (const m of [1, 2, 5]) candidates.push(m * 10 ** e);
  const step = candidates.find((c) => Math.ceil(top / c - 1e-9) <= 4);
  const count = Math.max(2, Math.ceil(top / step - 1e-9));
  return Array.from({ length: count + 1 }, (_, i) => i * step * unit);
}

/** Stapel med rundad topp och rak fot. */
function roundedTop(x, y, w, height, r) {
  return `M${x},${y + height}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + height}Z`;
}

const textWidth = (s) => s.length * CHAR_WIDTH;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/**
 * Ett stapeldiagram med en eller två staplade serier.
 * - bars: [{ label, tick?, href, segments: [{ value, series }] }], där label är stapelns namn ("Vecka 47"), tick den
 *   korta texten under stapeln (annars label) och href dit stapeln länkar.
 * - series: [{ key, label, cssVar }] nerifrån och upp. cssVar är färgens variabel, t.ex. '--zb-chart-billed'.
 * - formatValue(value) ger texten för ett värde, t.ex. formatHours.
 * - ariaUnit: vad värdet heter i tabellvyn när det finns en serie, t.ex. 'Timmar'.
 * - categoryLabel: rubriken för stapelnamnen i tabellvyn, t.ex. 'Vecka'.
 * - unit: värdet för ett helt skalsteg (60 för minuter), width: bredden i px att rita för innan diagrammet mätts.
 * Diagrammet ritas i verklig pixelbredd (viewBox = bredden) och ritas om när bredden ändras, så att texten
 * behåller sin storlek. Svarar med ett <figure> med SVG, teckenförklaring, verktygstips och tabellvy.
 */
export function barChart({ title, bars, series, formatValue, ariaUnit = 'Värde', categoryLabel = '', unit = 1, width = 640 }) {
  const stacked = series.length > 1;
  const valueOf = (bar, key) => bar.segments.find((s) => s.series === key)?.value ?? 0;
  const totals = bars.map((bar) => series.reduce((sum, s) => sum + valueOf(bar, s.key), 0));
  const ticks = niceTicks(Math.max(0, ...totals), unit);
  const maxTick = ticks.at(-1);
  const tickTexts = ticks.map(formatValue);

  const ariaLabel = (bar, i) => {
    const total = `${bar.label}: ${formatValue(totals[i])}`;
    if (!stacked) return total;
    return `${total}. ${series.map((s) => `${s.label} ${formatValue(valueOf(bar, s.key))}`).join(', ')}`;
  };

  const tooltip = h('div', { class: 'zb-chart__tooltip', 'aria-hidden': 'true', hidden: true });
  const plot = h('div', { class: 'zb-chart__plot' });
  const figure = h('figure', { class: 'zb-chart', 'aria-label': title },
    stacked ? h('ul', { class: 'zb-chart__legend', 'aria-hidden': 'true' }, series.map((s) => h('li', {},
      h('span', { class: 'zb-chart__swatch', style: `background: var(${s.cssVar})` }), s.label))) : null,
    plot,
    tooltip,
    table());

  let drawnWidth = 0;
  let geometry = null;

  function table() {
    const head = stacked ? [categoryLabel, ...series.map((s) => s.label), 'Totalt'] : [categoryLabel, ariaUnit];
    return h('div', { class: 'zb-visually-hidden' }, h('table', {},
      h('caption', {}, title),
      h('thead', {}, h('tr', {}, head.map((text) => h('th', { scope: 'col' }, text)))),
      h('tbody', {}, bars.map((bar, i) => h('tr', {},
        h('th', { scope: 'row' }, bar.label),
        stacked ? series.map((s) => h('td', {}, formatValue(valueOf(bar, s.key)))) : null,
        h('td', {}, formatValue(totals[i])))))));
  }

  function showTooltip(i) {
    const bar = bars[i];
    const rows = stacked
      ? [...series].reverse().map((s) => h('div', { class: 'zb-chart__tiprow' },
        h('span', { class: 'zb-chart__key', style: `background: var(${s.cssVar})` }),
        h('strong', {}, formatValue(valueOf(bar, s.key))), ' ', h('span', {}, s.label)))
      : [];
    tooltip.replaceChildren(
      h('div', { class: 'zb-chart__tiptitle' }, bar.label),
      ...rows,
      h('div', { class: 'zb-chart__tiprow zb-chart__tiptotal' },
        h('strong', {}, formatValue(totals[i])), stacked ? ' totalt' : null));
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
    const barWidth = Math.min(BAR_MAX, Math.max(3, Math.round(slot * 0.6)));
    const base = TOP + PLOT_HEIGHT;
    const y = (v) => base - (v / maxTick) * PLOT_HEIGHT;
    const crisp = (v) => Math.round(v) + 0.5;

    const grid = svg('g', { class: 'zb-chart__axis', 'aria-hidden': 'true' },
      ticks.map((t, i) => [
        svg('line', { class: 'zb-chart__grid', x1: left, x2: w - RIGHT, y1: crisp(y(t)), y2: crisp(y(t)) }),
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
    const marks = bars.map((bar, i) => {
      const x = Math.round(left + slot * (i + 0.5) - barWidth / 2);
      const shapes = [];
      let bottom = base;
      const parts = series.map((s) => ({ s, value: valueOf(bar, s.key) })).filter((p) => p.value > 0);
      parts.forEach(({ s, value }, k) => {
        const height = (value / maxTick) * PLOT_HEIGHT;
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
      barTop[i] = bottom;
      return svg('a', {
        class: 'zb-chart__bar', href: bar.href, 'aria-label': ariaLabel(bar, i),
        onpointerenter: () => showTooltip(i), onpointerleave: hideTooltip, onfocus: () => showTooltip(i), onblur: hideTooltip,
      },
      svg('rect', { class: 'zb-chart__hit', x: left + slot * i, y: TOP, width: slot, height: PLOT_HEIGHT }),
      shapes);
    });

    // Direktetiketter bara på den senaste stapeln och den högsta, och den högsta bara när de inte krockar.
    const last = n - 1;
    const highest = totals.indexOf(Math.max(...totals));
    const labelled = [last];
    if (highest !== last && totals[highest] > 0) {
      const distance = slot * Math.abs(last - highest);
      if (distance > (textWidth(formatValue(totals[highest])) + textWidth(formatValue(totals[last]))) / 2 + 8) labelled.push(highest);
    }
    const values = svg('g', { 'aria-hidden': 'true' }, labelled.filter((i) => totals[i] > 0).map((i) => {
      const half = textWidth(formatValue(totals[i])) / 2;
      const cx = clamp(left + slot * (i + 0.5), left + half, w - RIGHT - half);
      // Etiketten ligger över alla staplar den sträcker sig över, så att en högre granne inte skär igenom texten.
      const under = barTop.filter((_, j) => Math.abs(left + slot * (j + 0.5) - cx) < half + barWidth / 2 + 2);
      return svg('text', { class: 'zb-chart__value', x: cx, y: Math.min(...under) - 6, 'text-anchor': 'middle' }, formatValue(totals[i]));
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
