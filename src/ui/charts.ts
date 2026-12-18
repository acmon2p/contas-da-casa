// Gráficos desenhados em SVG, sem biblioteca. Cada um vem com a tabela dos valores.
import { formatMoney } from '../lib/money';
import { h, svg } from './dom';

export interface StackSeries {
  name: string;
  color: string;
  values: number[];
}

const MONTH_ABBR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function monthLabel(id: string): string {
  const [y, m] = id.split('-');
  return `${MONTH_ABBR[Number(m) - 1]}/${y!.slice(2)}`;
}

function niceMax(value: number): number {
  if (value <= 0) return 100;
  const pow = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * pow >= value) return step * pow;
  return 10 * pow;
}

function shortMoney(cents: number): string {
  const reais = cents / 100;
  if (reais >= 1000) return `${(reais / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return reais.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
}

function readout(): HTMLParagraphElement {
  return h('p', { class: 'chart-readout', 'aria-live': 'polite' }, 'Toque numa barra ou ponto para ver o valor.');
}

function table(labels: string[], series: StackSeries[]): HTMLElement {
  return h(
    'details',
    { class: 'chart-table' },
    h('summary', null, 'Ver tabela'),
    h(
      'div',
      { class: 'table-scroll' },
      h(
        'table',
        null,
        h('thead', null, h('tr', null, h('th', null, 'Mês'), series.map((s) => h('th', null, s.name)), series.length > 1 ? h('th', null, 'Total') : null)),
        h(
          'tbody',
          null,
          labels.map((label, i) =>
            h(
              'tr',
              null,
              h('td', null, label),
              series.map((s) => h('td', null, formatMoney(s.values[i] ?? 0))),
              series.length > 1 ? h('td', null, formatMoney(series.reduce((t, s) => t + (s.values[i] ?? 0), 0))) : null,
            ),
          ),
        ),
      ),
    ),
  );
}

/** Barras empilhadas por mês. */
export function stackedBars(labels: string[], series: StackSeries[]): HTMLElement {
  const W = 340;
  const H = 170;
  const pad = { l: 40, r: 4, t: 8, b: 22 };
  const totals = labels.map((_, i) => series.reduce((t, s) => t + (s.values[i] ?? 0), 0));
  const max = niceMax(Math.max(...totals, 0));
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const slot = innerW / Math.max(labels.length, 1);
  const barW = Math.min(22, slot * 0.7);
  const out = readout();
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Gasto por mês' });
  for (const f of [0, 0.5, 1]) {
    const y = pad.t + innerH * (1 - f);
    chart.appendChild(svg('line', { x1: pad.l, x2: W - pad.r, y1: y, y2: y, class: 'grid' }));
    chart.appendChild(svg('text', { x: pad.l - 4, y: y + 3, 'text-anchor': 'end', class: 'axis' }, shortMoney(max * f)));
  }
  labels.forEach((label, i) => {
    const x = pad.l + slot * i + (slot - barW) / 2;
    let y = pad.t + innerH;
    const group = svg('g', { class: 'bar', tabindex: 0 });
    series.forEach((s) => {
      const v = s.values[i] ?? 0;
      const bh = (v / max) * innerH;
      y -= bh;
      if (bh > 0) group.appendChild(svg('rect', { x, y, width: barW, height: bh, fill: s.color, rx: 2 }));
    });
    // Área de toque maior que a barra.
    group.appendChild(svg('rect', { x: pad.l + slot * i, y: pad.t, width: slot, height: innerH, fill: 'transparent' }));
    const text = `${label}: ${formatMoney(totals[i]!)} (${series.map((s) => `${s.name} ${formatMoney(s.values[i] ?? 0)}`).join(', ')})`;
    group.appendChild(svg('title', {}, text));
    const show = () => (out.textContent = text);
    group.addEventListener('click', show);
    group.addEventListener('focus', show);
    chart.appendChild(group);
    chart.appendChild(svg('text', { x: pad.l + slot * i + slot / 2, y: H - 6, 'text-anchor': 'middle', class: 'axis' }, label.split('/')[0]!));
  });
  const legend = h('div', { class: 'legend' }, series.map((s) => h('span', null, h('i', { style: `background:${s.color}` }), s.name)));
  return h('div', null, chart, legend, out, table(labels, series));
}

/** Linhas por conta, com legenda que mostra e esconde. O eixo se ajusta às contas visíveis. */
export function lineChart(labels: string[], series: StackSeries[]): HTMLElement {
  const visible = new Set(series.map((s) => s.name));
  const wrap = h('div');
  const out = readout();
  const area = h('div');
  const legend = h('div', { class: 'legend toggles' });

  const draw = () => {
    const W = 340;
    const H = 170;
    const pad = { l: 40, r: 8, t: 8, b: 22 };
    const shown = series.filter((s) => visible.has(s.name));
    const max = niceMax(Math.max(0, ...shown.flatMap((s) => s.values)));
    const innerW = W - pad.l - pad.r;
    const innerH = H - pad.t - pad.b;
    const x = (i: number) => pad.l + (labels.length <= 1 ? innerW / 2 : (innerW * i) / (labels.length - 1));
    const y = (v: number) => pad.t + innerH * (1 - v / max);
    const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Evolução de cada conta' });
    for (const f of [0, 0.5, 1]) {
      chart.appendChild(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(max * f), y2: y(max * f), class: 'grid' }));
      chart.appendChild(svg('text', { x: pad.l - 4, y: y(max * f) + 3, 'text-anchor': 'end', class: 'axis' }, shortMoney(max * f)));
    }
    labels.forEach((label, i) => {
      if (labels.length > 6 && i % 2 === 1) return;
      chart.appendChild(svg('text', { x: x(i), y: H - 6, 'text-anchor': 'middle', class: 'axis' }, label.split('/')[0]!));
    });
    for (const s of shown) {
      const d = s.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      chart.appendChild(svg('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2 }));
      s.values.forEach((v, i) => {
        const dot = svg('circle', { cx: x(i), cy: y(v), r: 7, fill: 'transparent', tabindex: 0, class: 'dot' });
        const text = `${s.name}, ${labels[i]}: ${formatMoney(v)}`;
        dot.appendChild(svg('title', {}, text));
        const show = () => (out.textContent = text);
        dot.addEventListener('click', show);
        dot.addEventListener('focus', show);
        chart.appendChild(svg('circle', { cx: x(i), cy: y(v), r: 2.5, fill: s.color }));
        chart.appendChild(dot);
      });
    }
    area.replaceChildren(chart);
    legend.replaceChildren(
      h(
        'button',
        {
          class: 'chip',
          type: 'button',
          onclick: () => {
            if (visible.size === series.length) visible.clear();
            else series.forEach((s) => visible.add(s.name));
            draw();
          },
        },
        visible.size === series.length ? 'Desmarcar todas' : 'Marcar todas',
      ),
      ...series.map((s) =>
        h(
          'button',
          {
            class: 'chip',
            type: 'button',
            'aria-pressed': String(visible.has(s.name)),
            onclick: () => {
              if (visible.has(s.name)) visible.delete(s.name);
              else visible.add(s.name);
              draw();
            },
          },
          h('i', { style: `background:${s.color}` }),
          s.name,
        ),
      ),
    );
  };
  draw();
  wrap.append(legend, area, out, table(labels, series));
  return wrap;
}
