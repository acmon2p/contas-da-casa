// O app em si: estado, navegação e telas.
import {
  addMonths,
  annualNetIncome,
  annualSliceTarget,
  budgetTotalBasisPoints,
  currentMonthId,
  depositsInFiscalYear,
  emergencyReserve,
  fiscalYearMonths,
  fiscalYearOf,
  incomeVersionFor,
  monthlySuggestion,
  proportionFromIncome,
  sliceBasisPoints,
  summarizeGoals,
  summarizeMonth,
  type MonthSummary,
} from '../lib/calc';
import { formatMoney, parseMoney } from '../lib/money';
import type { BillEntry, Deposit, Goal, Income, Month, PersonId, Settings } from '../lib/model';
import { PEOPLE } from '../lib/model';
import type { DataSource } from '../lib/source';
import { lineChart, monthLabel, stackedBars } from './charts';
import { billIcon, h, icon } from './dom';

type View = 'home' | 'month' | 'plan' | 'goals' | 'history' | 'more';

export interface AppOptions {
  demo: boolean;
  code?: string;
  onForgetCode?: () => void;
  faceId?: { enabled: () => boolean; toggle: () => Promise<boolean> } | null;
}

const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const LINE_COLORS = ['#6f9bff', '#ffb066', '#6fd6a6', '#e58fd8', '#f2e36b', '#ff8a7a', '#b9c4ff'];

export function monthTitle(id: string): string {
  const [y, m] = id.split('-');
  return `${MONTH_NAMES[Number(m) - 1]} ${y}`;
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dateBR(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

function uid(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}

function pct(n: number, digits = 1): string {
  return `${(n * 100).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

function parsePercent(text: string): number | null {
  const n = Number(text.replace('%', '').replace(',', '.').trim());
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n / 100 : null;
}

function parseNumber(text: string, max: number): number | null {
  const n = Number(text.replace(',', '.').trim());
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

export function startApp(root: HTMLElement, source: DataSource, options: AppOptions): void {
  let settings: Settings | null = null;
  let months: Month[] = [];
  let view: View = 'home';
  let selected = currentMonthId();
  let goalsYear = fiscalYearOf(selected);
  let error: string | null = null;
  let renderPending = false;
  let lastToday = currentMonthId();

  const main = h('main', { class: 'content', id: 'conteudo' });
  const banner = h('div', { class: 'banner-area' });
  const nav = h('nav', { class: 'tabbar', 'aria-label': 'Menu' });
  root.replaceChildren(
    h('header', { class: 'topbar' }, h('h1', null, 'Contas da Casa'), options.demo ? h('span', { class: 'demo-tag' }, 'Teste · dados inventados') : null),
    banner,
    main,
    nav,
  );

  const name = (p: PersonId) => settings?.names[p] ?? p;
  const monthById = (id: string) => months.find((m) => m.id === id) ?? null;

  const newMonth = (id: string): Month => {
    const version = settings ? incomeVersionFor(settings.incomeHistory, id) : null;
    const prev = [...months].reverse().find((m) => m.id < id);
    return {
      id,
      proportion: version ? proportionFromIncome(version.people) : prev?.proportion ?? { A: 0.5, G: 0.5 },
      bills: {},
      oneOff: [],
      deposits: [],
      settlement: null,
      history: [],
      updatedAt: '',
    };
  };

  const save = async (id: string, change: (m: Month) => Month | void) => {
    try {
      await source.updateMonth(id, (current) => {
        const m = current ?? newMonth(id);
        return change(m) ?? m;
      });
    } catch (e) {
      showError(e);
    }
  };

  const saveSettings = async (change: (s: Settings) => Settings | void) => {
    try {
      await source.saveSettings((s) => change(s) ?? s);
    } catch (e) {
      showError(e);
    }
  };

  function showError(e: unknown) {
    const code = (e as { code?: string })?.code ?? '';
    error =
      code === 'permission-denied'
        ? 'O banco recusou o acesso. Confira o código.'
        : code === 'unavailable'
          ? 'Sem conexão com o banco agora.'
          : 'Não foi possível salvar. Tente de novo.';
    renderBanner();
  }

  function renderBanner() {
    const items: HTMLElement[] = [];
    if (!navigator.onLine)
      items.push(h('div', { class: 'banner', role: 'status' }, 'Sem internet. O que você lançar fica guardado aqui e vai quando a conexão voltar.'));
    if (error)
      items.push(
        h(
          'div',
          { class: 'banner error', role: 'alert' },
          h('span', null, error),
          h('div', { class: 'row' },
            h('button', { class: 'btn small', type: 'button', onclick: () => location.reload() }, 'Tentar de novo'),
            options.onForgetCode ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => options.onForgetCode?.() }, 'Digitar o código de novo') : null,
          ),
        ),
      );
    banner.replaceChildren(...items);
  }
  window.addEventListener('online', renderBanner);
  window.addEventListener('offline', renderBanner);

  // Não redesenhar enquanto a pessoa digita.
  const isTyping = () => {
    const a = document.activeElement;
    return !!a && root.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
  };
  root.addEventListener('focusout', () => {
    setTimeout(() => {
      if (renderPending && !isTyping()) render();
    }, 0);
  });
  const requestRender = () => {
    if (isTyping()) renderPending = true;
    else render();
  };

  // Virada de mês com o app aberto.
  setInterval(() => {
    const now = currentMonthId();
    if (now !== lastToday) {
      if (selected === lastToday) selected = now;
      lastToday = now;
      requestRender();
    }
  }, 60_000);

  source.watchSettings(
    (s) => {
      settings = s;
      error = null;
      renderBanner();
      requestRender();
    },
    (e) => showError(e),
  );
  source.watchMonths(
    (m) => {
      months = m;
      requestRender();
    },
    (e) => showError(e),
  );

  function go(next: View) {
    view = next;
    render();
    window.scrollTo(0, 0);
  }

  function renderNav() {
    const items: [View, string, string][] = [
      ['home', 'home', 'Início'],
      ['month', 'month', 'Mês'],
      ['plan', 'plan', 'Planejamento'],
      ['goals', 'goals', 'Metas'],
      ['more', 'more', 'Mais'],
    ];
    nav.replaceChildren(
      ...items.map(([v, ic, label]) =>
        h(
          'button',
          { type: 'button', class: 'tab', 'aria-current': view === v || (v === 'more' && view === 'history') ? 'page' : undefined, onclick: () => go(v) },
          icon(ic),
          h('span', null, label),
        ),
      ),
    );
  }

  function render() {
    renderPending = false;
    renderNav();
    if (!settings) {
      main.replaceChildren(h('p', { class: 'muted center' }, 'Carregando…'));
      return;
    }
    const y = window.scrollY;
    const content =
      view === 'home' ? homeView() : view === 'month' ? monthView() : view === 'plan' ? planView() : view === 'goals' ? goalsView() : view === 'history' ? historyView() : moreView();
    main.replaceChildren(content);
    window.scrollTo(0, y);
  }

  // ---------- Peças comuns ----------

  function monthNav(): HTMLElement {
    return h(
      'div',
      { class: 'month-nav' },
      h('button', { class: 'round', type: 'button', 'aria-label': 'Mês anterior', onclick: () => ((selected = addMonths(selected, -1)), render()) }, icon('left')),
      h('strong', null, monthTitle(selected)),
      h('button', { class: 'round', type: 'button', 'aria-label': 'Próximo mês', onclick: () => ((selected = addMonths(selected, 1)), render()) }, icon('right')),
    );
  }

  function card(title: string | null, ...children: (Node | null | false | undefined | Node[])[]): HTMLElement {
    return h('section', { class: 'card' }, title ? h('h2', { class: 'card-title' }, title) : null, children);
  }

  function personColor(p: PersonId) {
    return p === 'A' ? 'person-a' : 'person-g';
  }

  function moneyInput(value: number, label: string, onCommit: (cents: number) => void): HTMLElement {
    const input = h('input', {
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      'aria-label': label,
      value: value ? (value / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '',
      placeholder: '0,00',
    });
    const err = h('span', { class: 'field-error', role: 'alert' });
    const commit = () => {
      const text = input.value.trim();
      const cents = text === '' ? 0 : parseMoney(text);
      if (cents === null) {
        input.classList.add('invalid');
        err.textContent = 'Valor inválido';
        return;
      }
      input.classList.remove('invalid');
      err.textContent = '';
      if (cents !== value) onCommit(cents);
    };
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
    });
    // Botão "+" dentro do campo: o teclado do iPhone não tem essa tecla.
    const plus = h(
      'button',
      {
        type: 'button',
        class: 'plus-in',
        'aria-label': 'Somar outro valor',
        onpointerdown: (e: Event) => e.preventDefault(),
        onclick: () => {
          input.focus();
          if (input.value && !input.value.endsWith('+')) input.value += '+';
        },
      },
      icon('plus', 16),
    );
    return h('div', { class: 'money' }, h('span', { class: 'prefix' }, 'R$'), input, plus, err);
  }

  function whoPaid(current: PersonId | null, onPick: (p: PersonId | null) => void): HTMLElement {
    return h(
      'div',
      { class: 'who', role: 'group', 'aria-label': 'Quem pagou' },
      PEOPLE.map((p) =>
        h(
          'button',
          {
            type: 'button',
            class: `who-btn ${personColor(p)}`,
            'aria-pressed': String(current === p),
            onclick: () => onPick(current === p ? null : p),
          },
          current === p ? icon('check', 14) : null,
          name(p),
        ),
      ),
    );
  }

  function textInput(value: string, label: string, onCommit: (v: string) => void, placeholder = ''): HTMLInputElement {
    const input = h('input', { type: 'text', value, 'aria-label': label, placeholder, maxlength: 200 });
    input.addEventListener('change', () => onCommit(input.value.trim()));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
    });
    return input;
  }

  function statusBlock(m: Month | null, s: MonthSummary): HTMLElement {
    const parts: (Node | null)[] = [];
    if (s.status === 'empty') parts.push(h('p', { class: 'status-line' }, 'Nada lançado neste mês ainda.'));
    else if (s.status === 'settled')
      parts.push(
        h('p', { class: 'status-line' }, icon('check', 16), ` Acerto feito em ${dateBR(m!.settlement!.at)}`),
        h('p', { class: 'big' }, formatMoney(m!.settlement!.amountCents)),
      );
    else if (s.status === 'changed-after-settled')
      parts.push(
        h('p', { class: 'status-line warn' }, `Algo mudou depois do acerto de ${dateBR(m!.settlement!.at)}. Falta acertar só a diferença:`),
        h('p', null, h('b', { class: personColor(s.adjustment!.debtor) }, name(s.adjustment!.debtor)), ' deve para ', h('b', { class: personColor(s.adjustment!.debtor === 'A' ? 'G' : 'A') }, name(s.adjustment!.debtor === 'A' ? 'G' : 'A'))),
        h('p', { class: 'big' }, formatMoney(s.adjustment!.amountCents)),
      );
    else if (s.status === 'even') parts.push(h('p', { class: 'status-line' }, 'Quites: ninguém deve nada.'), h('p', { class: 'big' }, formatMoney(0)));
    else
      parts.push(
        h('p', null, h('b', { class: personColor(s.debtor!) }, name(s.debtor!)), ' deve para ', h('b', { class: personColor(s.debtor === 'A' ? 'G' : 'A') }, name(s.debtor === 'A' ? 'G' : 'A'))),
        h('p', { class: 'big' }, formatMoney(s.amountCents)),
      );
    if (s.status !== 'empty') {
      for (const p of PEOPLE) {
        const ratio = s.share[p] > 0 ? Math.min(1, s.paid[p] / s.share[p]) : 1;
        parts.push(
          h(
            'div',
            { class: 'pay-bar' },
            h('div', { class: 'pay-bar-top' }, h('b', { class: personColor(p) }, name(p)), h('span', { class: 'muted' }, `pagou ${formatMoney(s.paid[p])} · parte ${formatMoney(s.share[p])} (${pct(m!.proportion[p])})`)),
            h('div', { class: 'track' }, h('div', { class: `fill ${personColor(p)}-bg`, style: `width:${(ratio * 100).toFixed(1)}%` })),
          ),
        );
      }
    }
    if (s.pendingBills.length)
      parts.push(h('p', { class: 'warn small' }, `${s.pendingBills.length === 1 ? 'Há 1 conta' : `Há ${s.pendingBills.length} contas`} sem quem pagou. O acerto vai mudar quando marcar.`));
    if (m && s.status !== 'empty') parts.push(settleButton(m, s));
    return h('div', { class: 'status' }, parts);
  }

  function settleButton(m: Month, s: MonthSummary): HTMLElement | null {
    if (s.status === 'owes' || s.status === 'changed-after-settled' || s.status === 'even') {
      const label = s.status === 'changed-after-settled' ? 'Diferença acertada' : 'Acerto feito';
      return h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () =>
            save(m.id, (cur) => {
              const now = summarizeMonth(cur, settings!);
              cur.settlement = { at: today(), amountCents: now.amountCents, debtor: now.debtor };
              cur.history.push({ at: new Date().toISOString(), type: 'settled', detail: now.debtor ? `${name(now.debtor)} pagou ${formatMoney(now.amountCents)}` : 'Quites' });
            }),
        },
        label,
      );
    }
    if (s.status === 'settled')
      return h(
        'button',
        {
          class: 'btn ghost small',
          type: 'button',
          onclick: () => {
            if (!confirm('Desfazer o acerto deste mês? O histórico continua guardado.')) return;
            save(m.id, (cur) => {
              cur.settlement = null;
              cur.history.push({ at: new Date().toISOString(), type: 'unsettled', detail: 'Acerto desfeito' });
            });
          },
        },
        'Desfazer acerto',
      );
    return null;
  }

  function monthTotal(m: Month | null): number {
    return m ? summarizeMonth(m, settings!).totalCents : 0;
  }

  function billsOf(m: Month | null): { id: string; name: string; cents: number; oneOff: boolean }[] {
    if (!m) return [];
    const list = Object.entries(m.bills)
      .filter(([, b]) => b.cents > 0)
      .map(([id, b]) => ({ id, name: settings!.bills.find((x) => x.id === id)?.name ?? id, cents: b.cents, oneOff: false }));
    for (const o of m.oneOff) if (o.cents > 0) list.push({ id: o.id, name: o.name || 'Conta pontual', cents: o.cents, oneOff: true });
    return list;
  }

  // ---------- Início ----------

  function homeView(): HTMLElement {
    const m = monthById(selected);
    const s = m ? summarizeMonth(m, settings!) : summarizeMonth(newMonth(selected), settings!);
    const prev = monthById(addMonths(selected, -1));
    const total = s.totalCents;
    const prevTotal = monthTotal(prev);
    const last6 = Array.from({ length: 6 }, (_, i) => monthTotal(monthById(addMonths(selected, -1 - i)))).filter((v) => v > 0);
    const avg6 = last6.length ? Math.round(last6.reduce((a, b) => a + b, 0) / last6.length) : 0;
    const oneOffTotal = m ? m.oneOff.reduce((t, o) => t + o.cents, 0) : 0;

    return h(
      'div',
      { class: 'stack' },
      monthNav(),
      card('Acerto do mês', statusBlock(m, s)),
      pendingCard(),
      h(
        'div',
        { class: 'grid2' },
        card(
          'Total do mês',
          h('p', { class: 'mid' }, formatMoney(total)),
          compare(total, prevTotal, 'vs. mês anterior'),
          h('p', { class: 'muted small' }, avg6 ? `média de 6 meses: ${formatMoney(avg6)}` : 'sem meses anteriores'),
          oneOffTotal ? h('p', { class: 'muted small' }, `pontuais: ${formatMoney(oneOffTotal)}`) : null,
        ),
        investmentCard(m),
      ),
      whereCard(m),
      changesCard(m, prev),
      chartsCard(),
      h('p', { class: 'footer' }, `${months.length} ${months.length === 1 ? 'mês carregado' : 'meses carregados'} · versão ${__BUILD_DATE__}`),
    );
  }

  function compare(now: number, before: number, label: string): HTMLElement | null {
    if (!before || !now) return null;
    const diff = (now - before) / before;
    const up = diff > 0;
    return h('p', { class: `small ${up ? 'up' : 'down'}` }, `${up ? '▲' : '▼'} ${pct(Math.abs(diff))} ${label}`);
  }

  function pendingCard(): HTMLElement | null {
    const now = currentMonthId();
    const rows: HTMLElement[] = [];
    for (const m of [...months].reverse()) {
      if (m.id > now) continue;
      const s = summarizeMonth(m, settings!);
      for (const b of s.pendingBills) {
        rows.push(
          h(
            'div',
            { class: 'pending-row' },
            h('div', null, h('b', null, b.name), h('p', { class: 'muted small' }, `${monthTitle(m.id)} · ${formatMoney(b.cents)}`)),
            h('div', { class: 'pending-actions' }, h('span', { class: 'muted small' }, 'Quem pagou?'),
              whoPaid(null, (p) =>
                save(m.id, (cur) => {
                  if (b.oneOff) {
                    const o = cur.oneOff.find((x) => x.id === b.id);
                    if (o) o.paidBy = p;
                  } else if (cur.bills[b.id]) cur.bills[b.id]!.paidBy = p;
                }),
              ),
            ),
          ),
        );
      }
    }
    // Investimento do mês atual ainda não depositado.
    const cur = monthById(now);
    const suggestion = monthlySuggestion(settings!, months, now, 'investment');
    for (const p of PEOPLE) {
      const done = cur?.deposits.some((d) => d.person === p && d.kind === 'investment') ?? false;
      if (!done && suggestion[p] > 0)
        rows.push(
          h(
            'div',
            { class: 'pending-row' },
            h('div', null, h('b', null, `Investimento de ${name(p)}`), h('p', { class: 'muted small' }, `${monthTitle(now)} · sugerido ${formatMoney(suggestion[p])}`)),
            h('button', { class: 'btn small', type: 'button', onclick: () => ((selected = now), go('month')) }, 'Registrar'),
          ),
        );
    }
    if (!rows.length) return null;
    return card(`Pendências · ${rows.length}`, ...rows);
  }

  function investmentCard(m: Month | null): HTMLElement {
    const suggestion = monthlySuggestion(settings!, months, selected, 'investment');
    const deposited = { A: 0, G: 0 } as Record<PersonId, number>;
    for (const d of m?.deposits ?? []) if (d.kind === 'investment') deposited[d.person] += d.cents;
    return card(
      'Investimentos',
      h('p', { class: 'mid' }, formatMoney(deposited.A + deposited.G)),
      PEOPLE.map((p) =>
        deposited[p] > 0
          ? h('p', { class: 'small down' }, icon('check', 12), ` ${name(p)} depositou`)
          : suggestion[p] > 0
            ? h('p', { class: 'small muted' }, `○ ${name(p)} pendente`)
            : h('p', { class: 'small muted' }, `${name(p)}: meta do ano batida`),
      ),
    );
  }

  function whereCard(m: Month | null): HTMLElement | null {
    const list = billsOf(m).sort((a, b) => b.cents - a.cents);
    if (!list.length) return null;
    const max = list[0]!.cents;
    return card(
      'Para onde foi o dinheiro',
      ...list.map((b) =>
        h(
          'div',
          { class: 'where-row' },
          h('span', { class: 'where-name' }, billIcon(b.name), b.name),
          h('div', { class: 'track thin' }, h('div', { class: 'fill accent-bg', style: `width:${((b.cents / max) * 100).toFixed(1)}%` })),
          h('span', { class: 'muted right' }, formatMoney(b.cents)),
        ),
      ),
    );
  }

  function changesCard(m: Month | null, prev: Month | null): HTMLElement | null {
    if (!m || !prev) return null;
    const rows: HTMLElement[] = [];
    const ids = new Set([...Object.keys(m.bills), ...Object.keys(prev.bills)]);
    for (const id of ids) {
      const a = prev.bills[id]?.cents ?? 0;
      const b = m.bills[id]?.cents ?? 0;
      if (a === b || (!a && !b)) continue;
      const billName = settings!.bills.find((x) => x.id === id)?.name ?? id;
      const up = b > a;
      rows.push(
        h(
          'div',
          { class: 'change-row' },
          h('span', null, billName),
          h('span', { class: `small ${up ? 'up' : 'down'}` }, `${formatMoney(a)} → ${formatMoney(b)} ${up ? '▲' : '▼'}${a ? ` ${pct(Math.abs(b - a) / a, 0)}` : ''}`),
        ),
      );
    }
    const newOnes = m.oneOff.filter((o) => o.cents > 0);
    for (const o of newOnes) rows.push(h('div', { class: 'change-row' }, h('span', null, o.name || 'Conta pontual'), h('span', { class: 'small up' }, `nova: ${formatMoney(o.cents)}`)));
    if (!rows.length) return null;
    return card('O que mudou desde o mês passado', ...rows);
  }

  function chartsCard(): HTMLElement | null {
    const ids = Array.from({ length: 12 }, (_, i) => addMonths(selected, i - 11));
    const firstWithData = ids.findIndex((id) => monthTotal(monthById(id)) > 0);
    if (firstWithData < 0) return null;
    const shownIds = ids.slice(firstWithData);
    const labels = shownIds.map(monthLabel);
    const cardId = settings!.bills.find((b) => b.name.toLowerCase().includes('cart'))?.id;
    const stack = [
      { name: 'Contas fixas', color: '#3a5fb0', values: shownIds.map((id) => billsOf(monthById(id)).filter((b) => !b.oneOff && b.id !== cardId).reduce((t, b) => t + b.cents, 0)) },
      { name: 'Cartão', color: '#8fb0ff', values: shownIds.map((id) => billsOf(monthById(id)).filter((b) => b.id === cardId).reduce((t, b) => t + b.cents, 0)) },
      { name: 'Pontuais', color: '#ffb066', values: shownIds.map((id) => billsOf(monthById(id)).filter((b) => b.oneOff).reduce((t, b) => t + b.cents, 0)) },
    ].filter((s) => s.values.some((v) => v > 0));
    const lines = settings!.bills
      .map((b, i) => ({ name: b.name, color: LINE_COLORS[i % LINE_COLORS.length]!, values: shownIds.map((id) => monthById(id)?.bills[b.id]?.cents ?? 0) }))
      .filter((s) => s.values.some((v) => v > 0));
    return h('div', { class: 'stack' }, card('Gasto por mês', stackedBars(labels, stack)), card('Evolução de cada conta', lineChart(labels, lines)));
  }

  // ---------- Mês ----------

  function monthView(): HTMLElement {
    const m = monthById(selected);
    const s = summarizeMonth(m ?? newMonth(selected), settings!);
    const prev = monthById(addMonths(selected, -1));
    const activeBills = settings!.bills.filter((b) => b.active || (m?.bills[b.id]?.cents ?? 0) > 0);

    const billRow = (id: string, billName: string, entry: BillEntry, update: (fn: (e: BillEntry) => void) => void, remove?: () => void) =>
      h(
        'div',
        { class: 'bill' },
        h('div', { class: 'bill-head' }, h('span', { class: 'bill-name' }, billIcon(billName), billName),
          remove ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Remover ${billName}`, onclick: remove }, icon('trash', 18)) : null),
        moneyInput(entry.cents, `Valor de ${billName}`, (cents) => update((e) => (e.cents = cents))),
        whoPaid(entry.paidBy, (p) => update((e) => (e.paidBy = p))),
        textInput(entry.comment, `Comentário de ${billName}`, (v) => update((e) => (e.comment = v)), 'Comentário'),
        entry.cents > 0 && !entry.paidBy ? h('p', { class: 'warn small' }, 'Falta dizer quem pagou.') : null,
        h('input', { type: 'hidden', value: id }),
      );

    const fixed = activeBills.map((b) => {
      const entry = m?.bills[b.id] ?? { cents: 0, paidBy: null, comment: '' };
      return billRow(b.id, b.name, entry, (fn) =>
        save(selected, (cur) => {
          const e = cur.bills[b.id] ?? { cents: 0, paidBy: null, comment: '' };
          fn(e);
          cur.bills[b.id] = e;
        }),
      );
    });

    const oneOffs = (m?.oneOff ?? []).map((o) =>
      billRow(o.id, o.name || 'Conta pontual', o, (fn) =>
        save(selected, (cur) => {
          const e = cur.oneOff.find((x) => x.id === o.id);
          if (e) fn(e);
        }),
        () => {
          if (!confirm(`Remover "${o.name || 'Conta pontual'}" deste mês?`)) return;
          save(selected, (cur) => {
            cur.oneOff = cur.oneOff.filter((x) => x.id !== o.id);
          });
        },
      ),
    );

    const newName = h('input', { type: 'text', placeholder: 'Nome da conta pontual', 'aria-label': 'Nome da conta pontual', maxlength: 60 });
    const addOneOff = () => {
      const nm = newName.value.trim();
      if (!nm) {
        newName.focus();
        return;
      }
      save(selected, (cur) => {
        cur.oneOff.push({ id: uid(), name: nm, cents: 0, paidBy: null, comment: '' });
      });
    };

    return h(
      'div',
      { class: 'stack' },
      monthNav(),
      card('Acerto', statusBlock(m, s)),
      card(
        'Contas fixas',
        prev
          ? h(
              'button',
              {
                class: 'btn ghost small',
                type: 'button',
                onclick: () => {
                  if (m && Object.values(m.bills).some((b) => b.cents > 0) && !confirm('Trocar os valores deste mês pelos do mês anterior?')) return;
                  save(selected, (cur) => {
                    for (const [id, b] of Object.entries(prev.bills)) {
                      const e = cur.bills[id] ?? { cents: 0, paidBy: null, comment: '' };
                      e.cents = b.cents;
                      cur.bills[id] = e;
                    }
                  });
                },
              },
              icon('copy', 16),
              ' Copiar contas fixas do mês anterior',
            )
          : null,
        ...fixed,
      ),
      card(
        'Contas pontuais',
        h('p', { class: 'muted small' }, 'Só deste mês, divididas pela mesma proporção.'),
        ...oneOffs,
        h('div', { class: 'row' }, newName, h('button', { class: 'btn small', type: 'button', onclick: addOneOff }, icon('plus', 16), ' Adicionar')),
      ),
      depositsCard(m),
      card(
        null,
        h(
          'button',
          {
            class: 'btn danger ghost small',
            type: 'button',
            onclick: () => {
              if (!m) return;
              if (!confirm(`Limpar ${monthTitle(selected)} inteiro? Valores, contas pontuais, depósitos e acerto deste mês serão apagados.`)) return;
              if (!confirm('Tem certeza? Isso não pode ser desfeito.')) return;
              save(selected, (cur) => {
                const fresh = newMonth(cur.id);
                fresh.proportion = cur.proportion;
                fresh.history = [...cur.history, { at: new Date().toISOString(), type: 'month-cleared', detail: 'Mês limpo' }];
                return fresh;
              });
            },
          },
          icon('trash', 16),
          ' Limpar mês inteiro',
        ),
      ),
    );
  }

  function depositsCard(m: Month | null): HTMLElement {
    const sugInv = monthlySuggestion(settings!, months, selected, 'investment');
    const sugGoals = monthlySuggestion(settings!, months, selected, 'goals');
    const prev = monthById(addMonths(selected, -1));
    const blocks = PEOPLE.map((p) => {
      let cents = 0;
      const kind = h('select', { 'aria-label': `Tipo de depósito de ${name(p)}` }, h('option', { value: 'investment' }, 'Investimento'), h('option', { value: 'goals' }, 'Metas'));
      const lump = h('input', { type: 'checkbox', id: `lump-${p}` });
      const err = h('span', { class: 'field-error', role: 'alert' });
      const amount = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00', 'aria-label': `Valor do depósito de ${name(p)}` });
      const register = () => {
        const c = parseMoney(amount.value);
        if (!c) {
          err.textContent = 'Valor inválido';
          return;
        }
        cents = c;
        const deposit: Deposit = { id: uid(), person: p, kind: kind.value as Deposit['kind'], cents, lump: lump.checked, comment: lump.checked ? 'Dinheiro de uma vez' : '', at: today() };
        save(selected, (cur) => {
          cur.deposits.push(deposit);
          cur.history.push({ at: new Date().toISOString(), type: 'deposit', detail: `${name(p)}: ${deposit.kind === 'investment' ? 'investimento' : 'metas'} ${formatMoney(cents)}` });
        });
      };
      const mine = (m?.deposits ?? []).filter((d) => d.person === p);
      return h(
        'div',
        { class: 'deposit-block' },
        h('h3', { class: personColor(p) }, name(p)),
        h('p', { class: 'muted small' }, `Sugerido: investimento ${formatMoney(sugInv[p])} · metas ${formatMoney(sugGoals[p])}`),
        mine.map((d) =>
          h(
            'div',
            { class: 'deposit-row' },
            h('span', null, `${d.kind === 'investment' ? 'Investimento' : 'Metas'}${d.lump ? ' (de uma vez)' : ''}`),
            h('span', null, formatMoney(d.cents)),
            h('button', {
              class: 'icon-btn',
              type: 'button',
              'aria-label': 'Estornar depósito',
              onclick: () => {
                if (!confirm(`Estornar o depósito de ${formatMoney(d.cents)}? O histórico continua guardado.`)) return;
                save(selected, (cur) => {
                  cur.deposits = cur.deposits.filter((x) => x.id !== d.id);
                  cur.history.push({ at: new Date().toISOString(), type: 'deposit-removed', detail: `${name(p)}: estorno de ${formatMoney(d.cents)}` });
                });
              },
            }, icon('trash', 18)),
          ),
        ),
        h('div', { class: 'deposit-form' }, kind, h('div', { class: 'money' }, h('span', { class: 'prefix' }, 'R$'), amount), h('button', { class: 'btn small', type: 'button', onclick: register }, 'Registrar')),
        h('label', { class: 'check', for: `lump-${p}` }, lump, ' Dinheiro de uma vez (ex.: PL)'),
        err,
      );
    });
    const copyPrev = prev && prev.deposits.some((d) => !d.lump)
      ? h(
          'button',
          {
            class: 'btn ghost small',
            type: 'button',
            onclick: () =>
              save(selected, (cur) => {
                for (const d of prev.deposits.filter((x) => !x.lump)) {
                  cur.deposits.push({ ...d, id: uid(), at: today() });
                  cur.history.push({ at: new Date().toISOString(), type: 'deposit', detail: `${name(d.person)}: copiado do mês anterior ${formatMoney(d.cents)}` });
                }
              }),
          },
          icon('copy', 16),
          ' Copiar investimento do mês anterior',
        )
      : null;
    return card('Investimento e metas', copyPrev, ...blocks);
  }

  // ---------- Planejamento ----------

  function planView(): HTMLElement {
    const s = settings!;
    const version = incomeVersionFor(s.incomeHistory, selected);
    const people = version?.people ?? { A: emptyIncome(), G: emptyIncome() };
    const draft: Record<PersonId, Income> = structuredClone(people);
    const proportion = proportionFromIncome(people);
    const from = h('input', { type: 'month', value: currentMonthId(), 'aria-label': 'Vale a partir de' });
    const msg = h('p', { class: 'small', role: 'status' });

    const field = (label: string, value: string, onChange: (v: string) => boolean) => {
      const input = h('input', { type: 'text', inputmode: 'decimal', value, 'aria-label': label });
      input.addEventListener('change', () => input.classList.toggle('invalid', !onChange(input.value)));
      return h('label', { class: 'field' }, h('span', null, label), input);
    };

    const incomeForm = PEOPLE.map((p) =>
      h(
        'div',
        { class: 'income' },
        h('h3', { class: personColor(p) }, name(p)),
        field('Salário bruto (R$)', (people[p].grossSalary / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), (v) => {
          const c = parseMoney(v);
          if (c === null) return false;
          draft[p].grossSalary = c;
          return true;
        }),
        field('Salário líquido (% do bruto)', String(+(people[p].netFactor * 100).toFixed(2)).replace('.', ','), (v) => {
          const n = parsePercent(v);
          if (n === null) return false;
          draft[p].netFactor = n;
          return true;
        }),
        field('Salários por ano (com 13º e férias)', String(+people[p].salariesPerYear.toFixed(4)).replace('.', ','), (v) => {
          const n = parseNumber(v, 20);
          if (n === null) return false;
          draft[p].salariesPerYear = n;
          return true;
        }),
        field('PL bruta do ano fiscal (R$)', (people[p].profitSharing / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), (v) => {
          const c = v.trim() === '' ? 0 : parseMoney(v);
          if (c === null) return false;
          draft[p].profitSharing = c;
          return true;
        }),
        field('PL líquida (% da bruta)', String(+(people[p].profitSharingNetFactor * 100).toFixed(2)).replace('.', ','), (v) => {
          const n = parsePercent(v);
          if (n === null) return false;
          draft[p].profitSharingNetFactor = n;
          return true;
        }),
        h('p', { class: 'muted small' }, `Renda líquida do ano: ${formatMoney(annualNetIncome(people[p]))} · parte ${pct(proportion[p])}`),
      ),
    );

    const saveIncome = () => {
      const start = from.value;
      if (!/^\d{4}-\d{2}$/.test(start)) {
        msg.textContent = 'Escolha o mês em que vale.';
        return;
      }
      const prop = proportionFromIncome(draft);
      saveSettings((cur) => {
        cur.incomeHistory = cur.incomeHistory.filter((v) => v.from !== start);
        cur.incomeHistory.push({ from: start, people: structuredClone(draft) });
      }).then(async () => {
        for (const m of months.filter((x) => x.id >= start)) await save(m.id, (cur) => void (cur.proportion = prop));
        msg.textContent = `Salvo. Nova proporção: ${name('A')} ${pct(prop.A)}, ${name('G')} ${pct(prop.G)}, a partir de ${monthTitle(start)}.`;
      });
    };

    const total = budgetTotalBasisPoints(s);
    const totalNet = annualNetIncome(people.A) + annualNetIncome(people.G);
    const budgetRows = s.budget.map((slice) => {
      const input = h('input', { type: 'text', inputmode: 'decimal', value: String(slice.basisPoints / 100).replace('.', ','), 'aria-label': `Porcentagem de ${slice.name}` });
      input.addEventListener('change', () => {
        const n = parsePercent(input.value);
        if (n === null) return input.classList.add('invalid');
        saveSettings((cur) => {
          const x = cur.budget.find((b) => b.id === slice.id);
          if (x) x.basisPoints = Math.round(n * 10000);
        });
      });
      const target = annualSliceTarget(version ?? { from: '', people }, slice.basisPoints);
      return h(
        'div',
        { class: 'budget-row' },
        h('span', null, slice.name),
        h('div', { class: 'pct' }, input, h('span', null, '%')),
        h('span', { class: 'muted small right' }, `${formatMoney(Math.round((target.A + target.G) / 12))}/mês`),
      );
    });

    const reserve = emergencyReserve(s, selected);
    const monthsInput = h('input', { type: 'text', inputmode: 'numeric', value: String(s.emergencyMonths), 'aria-label': 'Meses de reserva' });
    monthsInput.addEventListener('change', () => {
      const n = parseNumber(monthsInput.value, 60);
      if (n === null) return monthsInput.classList.add('invalid');
      saveSettings((cur) => void (cur.emergencyMonths = Math.round(n)));
    });

    const billRows = s.bills.map((b) => {
      const active = h('input', { type: 'checkbox', checked: b.active, id: `bill-${b.id}` });
      active.addEventListener('change', () => saveSettings((cur) => void (cur.bills.find((x) => x.id === b.id)!.active = active.checked)));
      return h(
        'div',
        { class: 'bill-def' },
        billIcon(b.name),
        textInput(b.name, `Nome da conta ${b.name}`, (v) => v && saveSettings((cur) => void (cur.bills.find((x) => x.id === b.id)!.name = v))),
        h('label', { class: 'check', for: `bill-${b.id}` }, active, ' ativa'),
      );
    });
    const newBill = h('input', { type: 'text', placeholder: 'Nova conta fixa', 'aria-label': 'Nome da nova conta fixa', maxlength: 60 });

    return h(
      'div',
      { class: 'stack' },
      card('Renda e proporção', ...incomeForm, h('label', { class: 'field' }, h('span', null, 'Vale a partir de'), from), h('button', { class: 'btn', type: 'button', onclick: saveIncome }, 'Salvar renda'), msg,
        h('p', { class: 'muted small' }, 'Os meses anteriores continuam com a proporção que tinham.')),
      card(
        'Divisão do orçamento',
        h('p', { class: 'muted small' }, `Renda líquida do casal: ${formatMoney(totalNet)} por ano.`),
        ...budgetRows,
        h('p', { class: total === 10000 ? 'small down' : 'small up' }, total === 10000 ? 'Total: 100%' : `Total: ${String(total / 100).replace('.', ',')}%. Precisa dar 100%.`),
      ),
      card(
        'Reserva de emergência',
        h('label', { class: 'field' }, h('span', null, 'Meses de custos (fixos, conforto e prazeres)'), monthsInput),
        PEOPLE.map((p) => h('p', { class: 'small' }, h('b', { class: personColor(p) }, name(p)), `: ${formatMoney(reserve[p])}`)),
        h('p', { class: 'small' }, `Total: ${formatMoney(reserve.A + reserve.G)}`),
      ),
      card(
        'Contas fixas',
        ...billRows,
        h('div', { class: 'row' }, newBill, h('button', {
          class: 'btn small',
          type: 'button',
          onclick: () => {
            const nm = newBill.value.trim();
            if (!nm) return newBill.focus();
            saveSettings((cur) => void cur.bills.push({ id: `c${uid()}`, name: nm, active: true }));
          },
        }, icon('plus', 16), ' Criar')),
      ),
    );
  }

  // ---------- Metas ----------

  function goalsView(): HTMLElement {
    const s = settings!;
    const sum = summarizeGoals(s, goalsYear);
    const goals = s.goals.filter((g) => g.fiscalYear === goalsYear);
    const fyMonths = fiscalYearMonths(goalsYear);
    const version = incomeVersionFor(s.incomeHistory, fyMonths[0]!);
    const target = version ? annualSliceTarget(version, sliceBasisPoints(s, 'metas')) : { A: 0, G: 0 };
    const done = depositsInFiscalYear(months, goalsYear, 'goals');
    const updateGoal = (id: string, fn: (g: Goal) => void) => saveSettings((cur) => {
      const g = cur.goals.find((x) => x.id === id);
      if (g) fn(g);
    });
    const newName = h('input', { type: 'text', placeholder: 'Nome da meta', 'aria-label': 'Nome da nova meta', maxlength: 60 });

    return h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'month-nav' },
        h('button', { class: 'round', type: 'button', 'aria-label': 'Ano anterior', onclick: () => (goalsYear--, render()) }, icon('left')),
        h('strong', null, `Mar/${goalsYear} a fev/${goalsYear + 1}`),
        h('button', { class: 'round', type: 'button', 'aria-label': 'Próximo ano', onclick: () => (goalsYear++, render()) }, icon('right')),
      ),
      card(
        'Resumo das metas',
        h('div', { class: 'kv' }, h('span', null, 'Limite do ano'), h('b', null, formatMoney(sum.limitCents))),
        h('div', { class: 'kv' }, h('span', null, 'Planejado'), h('b', null, formatMoney(sum.plannedCents))),
        sum.overCents > 0
          ? h('p', { class: 'alert', role: 'alert' }, `Passou do limite em ${formatMoney(sum.overCents)}. Reduza alguma meta nesse valor.`)
          : h('p', { class: 'small down' }, `Ainda cabem ${formatMoney(sum.limitCents - sum.plannedCents)}.`),
        h('div', { class: 'kv' }, h('span', null, 'Já gasto'), h('b', null, formatMoney(sum.spentCents))),
        h('div', { class: 'kv' }, h('span', null, 'Resta das metas'), h('b', null, formatMoney(sum.remainingCents))),
      ),
      card(
        'Metas',
        ...goals.map((g) =>
          h(
            'div',
            { class: `goal ${g.spent ? 'spent' : ''}` },
            textInput(g.name, 'Nome da meta', (v) => v && updateGoal(g.id, (x) => (x.name = v))),
            moneyInput(g.cents, `Valor de ${g.name}`, (c) => updateGoal(g.id, (x) => (x.cents = c))),
            h('div', { class: 'row' },
              h('button', { class: `chip ${g.spent ? 'on' : ''}`, type: 'button', 'aria-pressed': String(g.spent), onclick: () => updateGoal(g.id, (x) => (x.spent = !x.spent)) }, g.spent ? icon('check', 14) : null, g.spent ? 'Gasto' : 'Ainda não gasto'),
              h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Remover meta ${g.name}`, onclick: () => confirm(`Remover a meta "${g.name}"?`) && saveSettings((cur) => void (cur.goals = cur.goals.filter((x) => x.id !== g.id))) }, icon('trash', 18)),
            ),
          ),
        ),
        h('div', { class: 'row' }, newName, h('button', {
          class: 'btn small',
          type: 'button',
          onclick: () => {
            const nm = newName.value.trim();
            if (!nm) return newName.focus();
            saveSettings((cur) => void cur.goals.push({ id: uid(), fiscalYear: goalsYear, name: nm, cents: 0, spent: false }));
          },
        }, icon('plus', 16), ' Adicionar meta')),
      ),
      card(
        'Dinheiro separado para as metas',
        PEOPLE.map((p) => h('div', { class: 'kv' }, h('b', { class: personColor(p) }, name(p)), h('span', null, `${formatMoney(done[p])} de ${formatMoney(target[p])}`))),
        h('p', { class: 'muted small' }, 'O que for posto de uma vez nas metas reduz o valor sugerido por mês.'),
      ),
    );
  }

  // ---------- Histórico ----------

  function historyView(): HTMLElement {
    const list = [...months].reverse().filter((m) => m.history.length || m.settlement);
    return h(
      'div',
      { class: 'stack' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => go('more') }, icon('left', 16), ' Voltar'),
      list.length ? null : h('p', { class: 'muted center' }, 'Nada no histórico ainda.'),
      ...list.map((m) =>
        card(
          monthTitle(m.id),
          m.settlement ? h('p', { class: 'small' }, icon('check', 14), ` Acerto feito em ${dateBR(m.settlement.at)}: ${formatMoney(m.settlement.amountCents)}`) : h('p', { class: 'small muted' }, 'Acerto em aberto'),
          h('ul', { class: 'events' }, [...m.history].reverse().map((e) => h('li', null, h('span', { class: 'muted' }, dateBR(e.at)), ' ', e.detail))),
        ),
      ),
    );
  }

  // ---------- Mais ----------

  function moreView(): HTMLElement {
    const codeBox = h('code', { class: 'code' }, '••••••••');
    let shown = false;
    const faceBtn = options.faceId
      ? h('button', {
          class: 'btn ghost',
          type: 'button',
          onclick: async () => {
            await options.faceId!.toggle();
            render();
          },
        }, icon('lock', 16), options.faceId.enabled() ? ' Desligar Face ID' : ' Pedir Face ID ao abrir')
      : null;
    return h(
      'div',
      { class: 'stack' },
      card('Histórico', h('p', { class: 'muted small' }, 'Meses, acertos e depósitos, com datas e estornos.'), h('button', { class: 'btn ghost', type: 'button', onclick: () => go('history') }, icon('history', 16), ' Ver histórico')),
      card('Exportar', h('button', { class: 'btn ghost', type: 'button', disabled: true }, icon('download', 16), ' Baixar Excel (em breve)')),
      card(
        'Abrir no outro celular',
        h('ol', { class: 'small steps' },
          h('li', null, 'No Safari do outro iPhone, abra: ', h('b', null, location.origin + location.pathname)),
          h('li', null, 'Toque em Compartilhar e depois em "Adicionar à Tela de Início".'),
          h('li', null, 'Abra o ícone e cole o código secreto.'),
        ),
        options.code
          ? h('div', { class: 'row' }, codeBox,
              h('button', { class: 'btn small ghost', type: 'button', onclick: () => ((shown = !shown), (codeBox.textContent = shown ? options.code! : '••••••••')) }, 'Mostrar'),
              h('button', { class: 'btn small', type: 'button', onclick: () => navigator.clipboard?.writeText(options.code!) }, 'Copiar código'))
          : h('p', { class: 'muted small' }, 'Na página de teste não há código.'),
      ),
      card('Segurança', faceBtn ?? h('p', { class: 'muted small' }, 'Face ID indisponível neste aparelho.'),
        options.onForgetCode ? h('button', { class: 'btn ghost danger', type: 'button', onclick: () => confirm('Tirar o código deste aparelho? Você vai precisar colar de novo.') && options.onForgetCode?.() }, 'Digitar o código de novo') : null),
      h('p', { class: 'footer' }, `${months.length} meses carregados · versão ${__BUILD_DATE__}`),
    );
  }

  render();
  renderBanner();
}

function emptyIncome(): Income {
  return { grossSalary: 0, netFactor: 0.7, salariesPerYear: 13.3333, profitSharing: 0, profitSharingNetFactor: 0.8 };
}
