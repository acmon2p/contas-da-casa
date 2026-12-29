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
  latestWealth,
  wealthSeries,
} from '../lib/calc';
import { exportWorkbook } from '../lib/export';
import { NOVIDADES, VERSAO_ATUAL } from '../novidades';
import modeloUrl from '../assets/modelo-planilha.xlsx?url';
import { MAX_WEALTH_CENTS, formatMoney, parseMoney } from '../lib/money';
import type { BillEntry, Deposit, Goal, Income, Month, PersonId, Settings } from '../lib/model';
import { PEOPLE } from '../lib/model';
import type { DataSource, SyncState } from '../lib/source';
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
  // Rascunho da renda: sobrevive a redesenhos da tela até ser salvo.
  let planDraft: { from: string; people: Record<PersonId, Income> } | null = null;
  let planSaved: string | null = null;

  const main = h('main', { class: 'content', id: 'conteudo' });
  const banner = h('div', { class: 'banner-area' });
  const syncStrip = h('div', { class: 'sync-area', role: 'status', 'aria-live': 'polite' });
  const nav = h('nav', { class: 'tabbar', 'aria-label': 'Menu' });
  document.documentElement.classList.add('shell');
  root.replaceChildren(
    h('header', { class: 'topbar' }, h('h1', null, 'Contas da Casa'), options.demo ? h('span', { class: 'demo-tag' }, 'Teste · dados inventados') : null),
    syncStrip,
    banner,
    main,
    nav,
  );

  const name = (p: PersonId) => settings?.names[p] ?? p;

  // Confirmação dentro do app (a caixa do navegador nem sempre aparece).
  const ask = (message: string): Promise<boolean> =>
    new Promise((resolve) => {
      const dialog = h('dialog', { class: 'ask', 'aria-label': 'Confirmar' });
      const close = (answer: boolean) => {
        dialog.close();
        dialog.remove();
        resolve(answer);
      };
      dialog.append(
        h('p', null, message),
        h('div', { class: 'row end' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => close(false) }, 'Cancelar'),
          h('button', { class: 'btn small', type: 'button', onclick: () => close(true) }, 'Confirmar'),
        ),
      );
      dialog.addEventListener('cancel', (e) => {
        e.preventDefault();
        close(false);
      });
      document.body.append(dialog);
      dialog.showModal();
    });
  const monthById = (id: string) => months.find((m) => m.id === id) ?? null;

  // Pergunta o patrimônio total da pessoa (logo depois do depósito de investimento, ou pelo botão).
  const askWealth = (id: string, p: PersonId): Promise<void> =>
    new Promise((resolve) => {
      const before = latestWealth(months, p, id);
      const current = monthById(id)?.wealth?.[p];
      const input = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00', 'aria-label': `Patrimônio de ${name(p)}`, value: current ? formatMoney(current.cents).replace(/^R\$\s*/, '') : '' });
      const err = h('span', { class: 'field-error', role: 'alert' });
      const dialog = h('dialog', { class: 'ask', 'aria-label': 'Patrimônio' });
      const close = () => {
        dialog.close();
        dialog.remove();
        resolve();
      };
      const saveIt = () => {
        const c = parseMoney(input.value, MAX_WEALTH_CENTS);
        if (c === null || c <= 0) {
          err.textContent = 'Valor inválido';
          return;
        }
        close();
        void save(id, (cur) => {
          cur.wealth = { ...(cur.wealth ?? {}), [p]: { cents: c, at: today() } };
          cur.history.push({ at: new Date().toISOString(), type: 'wealth', detail: `${name(p)}: patrimônio ${formatMoney(c)}` });
        });
      };
      dialog.append(
        h('p', null, h('b', null, `Patrimônio de ${name(p)}`)),
        h('p', { class: 'small' }, `Quanto ${name(p)} tem investido no total agora, já contando este depósito? Some todas as aplicações.`),
        ...(before ? [h('p', { class: 'muted small' }, `Última anotação: ${formatMoney(before.cents)} em ${monthTitle(before.monthId)}.`)] : []),
        h('div', { class: 'money' }, h('span', { class: 'prefix' }, 'R$'), input, err),
        h('div', { class: 'row end' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: close }, 'Agora não'),
          h('button', { class: 'btn small', type: 'button', onclick: saveIt }, 'Salvar'),
        ),
      );
      input.addEventListener('keydown', (e) => e.key === 'Enter' && saveIt());
      dialog.addEventListener('cancel', (e) => {
        e.preventDefault();
        close();
      });
      document.body.append(dialog);
      dialog.showModal();
    });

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

  // Aviso de internet: faixa só quando precisa (sem internet, ou mudanças esperando envio).
  let sync: SyncState = { pending: 0, error: null };
  let wasWaiting = false;
  let okTimer: ReturnType<typeof setTimeout> | undefined;
  function renderSync() {
    const offline = !navigator.onLine;
    if (offline) {
      clearTimeout(okTimer);
      wasWaiting = true;
      syncStrip.replaceChildren(h('div', { class: 'sync-strip' }, h('span', { class: 'sync-dot', 'aria-hidden': 'true' }), 'Sem internet'));
    } else if (wasWaiting && sync.pending === 0) {
      // Só diz "Conectado" depois que tudo que estava esperando foi enviado.
      wasWaiting = false;
      syncStrip.replaceChildren(h('div', { class: 'sync-strip ok' }, icon('check', 14), ' Conectado'));
      clearTimeout(okTimer);
      okTimer = setTimeout(() => syncStrip.replaceChildren(), 3000);
    } else if (wasWaiting) {
      syncStrip.replaceChildren();
    }
    if (sync.error && !error) {
      showError(sync.error);
    }
  }
  const onNet = () => {
    renderSync();
    requestRender();
  };
  window.addEventListener('online', onNet);
  window.addEventListener('offline', onNet);
  source.watchSync?.((st) => {
    sync = st;
    renderSync();
  });
  renderSync();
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
    main.scrollTop = 0;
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
    const y = main.scrollTop;
    const content =
      view === 'home' ? homeView() : view === 'month' ? monthView() : view === 'plan' ? planView() : view === 'goals' ? goalsView() : view === 'history' ? historyView() : moreView();
    main.replaceChildren(content);
    main.scrollTop = y;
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
    return h('div', { class: 'money' }, h('span', { class: 'prefix' }, 'R$'), input, err);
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
        h('p', { class: 'status-line ok' }, icon('check', 16), ` Acerto feito em ${dateBR(m!.settlement!.at)}`),
        h('p', { class: 'big ok' }, formatMoney(m!.settlement!.amountCents)),
        m!.settlement!.debtor ? h('p', { class: 'muted small' }, `${name(m!.settlement!.debtor)} pagou para ${name(m!.settlement!.debtor === 'A' ? 'G' : 'A')}`) : null,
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
      parts.push(h('p', { class: 'warn small' }, `${s.pendingBills.length === 1 ? 'Há 1 conta' : `Há ${s.pendingBills.length} contas`} sem quem pagou. Ela${s.pendingBills.length === 1 ? '' : 's'} só entra${s.pendingBills.length === 1 ? '' : 'm'} no acerto quando marcar quem pagou.`));
    if (m && s.status !== 'empty') parts.push(settleButton(m, s));
    return h('div', { class: 'status' }, parts);
  }

  function settleButton(m: Month, s: MonthSummary): HTMLElement | null {
    if (!navigator.onLine && (s.status === 'owes' || s.status === 'changed-after-settled' || s.status === 'even' || s.status === 'settled'))
      return h('div', { class: 'stack' },
        h('button', { class: s.status === 'settled' ? 'btn ghost small' : 'btn', type: 'button', disabled: true }, s.status === 'settled' ? 'Desfazer acerto' : s.status === 'changed-after-settled' ? 'Diferença acertada' : 'Acerto feito'),
        h('p', { class: 'muted small' }, 'Sem internet: o acerto só pode ser feito com conexão, para usar os valores mais recentes de vocês dois.'));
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
              cur.history.push({ at: new Date().toISOString(), type: 'settled', detail: now.debtor ? `${name(now.debtor)} pagou ${formatMoney(now.amountCents)} para ${name(now.debtor === 'A' ? 'G' : 'A')}` : 'Quites: ninguém devia nada' });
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
          onclick: async () => {
            if (!(await ask('Desfazer o acerto deste mês? O histórico continua guardado.' ))) return;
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
          'Contas do mês',
          h('p', { class: 'muted small' }, 'fixas + pontuais'),
          h('p', { class: 'mid' }, formatMoney(total)),
          compareLaunched(m, prev, total, prevTotal),
          h('p', { class: 'muted small' }, avg6 ? `média de 6 meses: ${formatMoney(avg6)}` : 'sem meses anteriores'),
          oneOffTotal ? h('p', { class: 'muted small' }, `pontuais: ${formatMoney(oneOffTotal)}`) : null,
        ),
        investmentCard(m),
      ),
      whereCard(m),
      changesCard(m, prev),
      chartsCard(),
      h('p', { class: 'footer' }, `${months.length} ${months.length === 1 ? 'mês carregado' : 'meses carregados'} · versão ${VERSAO_ATUAL}`),
    );
  }

  // Compara só as contas que já têm valor nos dois meses (conta ainda não lançada não vira "queda")
  function compareLaunched(m: Month | null, prev: Month | null, total: number, prevTotal: number): HTMLElement | null {
    if (!m || !prev) return compare(total, prevTotal, 'vs. mês anterior');
    const missing = billsOf(prev).some((b) => !b.oneOff && !((m.bills[b.id]?.cents ?? 0) > 0));
    if (!missing) return compare(total, prevTotal, 'vs. mês anterior');
    let now = 0;
    let before = 0;
    for (const b of billsOf(prev)) {
      const cur = b.oneOff ? 0 : (m.bills[b.id]?.cents ?? 0);
      if (b.oneOff || !(cur > 0)) continue;
      now += cur;
      before += b.cents;
    }
    return compare(now, before, 'vs. mês anterior (só contas já lançadas)');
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
            h('button', { class: 'btn small', type: 'button', onclick: () => registerDeposit(now, p, 'investment', suggestion[p]) }, `Registrar ${formatMoney(suggestion[p])}`),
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
          ? h('button', { class: 'invest-toggle done', type: 'button', 'aria-pressed': 'true', onclick: () => undoDeposits(selected, p, 'investment') },
              icon('check', 14), h('span', null, `${name(p)} depositou ${formatMoney(deposited[p])}`))
          : suggestion[p] > 0
            ? h('button', { class: 'invest-toggle', type: 'button', 'aria-pressed': 'false', onclick: () => registerDeposit(selected, p, 'investment', suggestion[p]) },
                h('span', { class: 'box', 'aria-hidden': 'true' }), h('span', null, `${name(p)}: marcar ${formatMoney(suggestion[p])}`))
            : h('p', { class: 'small muted' }, `${name(p)}: meta do ano batida`),
      ),
    );
  }

  async function registerDeposit(id: string, p: PersonId, kind: Deposit['kind'], cents: number) {
    if (cents <= 0) return;
    await save(id, (cur) => {
      cur.deposits.push({ id: uid(), person: p, kind, cents, lump: false, comment: '', at: today() });
      cur.history.push({ at: new Date().toISOString(), type: 'deposit', detail: `${name(p)}: ${kind === 'investment' ? 'investimento' : 'metas'} ${formatMoney(cents)}` });
    });
    if (kind === 'investment') await askWealth(id, p);
  }

  async function undoDeposits(id: string, p: PersonId, kind: Deposit['kind']) {
    const m = monthById(id);
    const total = (m?.deposits ?? []).filter((d) => d.person === p && d.kind === kind).reduce((t, d) => t + d.cents, 0);
    if (!(await ask(`Desmarcar o ${kind === 'investment' ? 'investimento' : 'valor das metas'} de ${name(p)} (${formatMoney(total)}) em ${monthTitle(id)}? O histórico continua guardado.`))) return;
    save(id, (cur) => {
      cur.deposits = cur.deposits.filter((d) => !(d.person === p && d.kind === kind));
      cur.history.push({ at: new Date().toISOString(), type: 'deposit-removed', detail: `${name(p)}: estorno de ${formatMoney(total)} (${kind === 'investment' ? 'investimento' : 'metas'})` });
    });
  }

  function wealthLine(m: Month | null, p: PersonId): HTMLElement {
    const w = m?.wealth?.[p];
    return h(
      'div',
      { class: 'wealth-line' },
      h('span', { class: 'small' }, w ? `Patrimônio anotado: ${formatMoney(w.cents)}` : h('span', { class: 'muted' }, 'Patrimônio não anotado neste mês')),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => void askWealth(selected, p) }, w ? 'Alterar' : 'Anotar'),
    );
  }

  function wealthCard(): HTMLElement {
    const upTo = selected > currentMonthId() ? currentMonthId() : selected;
    const series = wealthSeries(months, upTo);
    const title = 'Patrimônio';
    if (!series.months.length)
      return card(title, h('p', { class: 'muted small' }, 'Ainda sem anotações. Ao registrar o investimento do mês, o app pergunta quanto cada um tem investido no total. Aos poucos, aparece aqui a curva de vocês.'));
    const n = series.total.length;
    const now = series.total[n - 1]!;
    const back = n > 12 ? 12 : n - 1;
    const then = series.total[n - 1 - back]!;
    const diff = now - then;
    return card(
      title,
      h('p', { class: 'muted small' }, `Total do casal em ${monthTitle(series.months[n - 1]!)}`),
      h('p', { class: 'mid' }, formatMoney(now)),
      back > 0 && then > 0
        ? h('p', { class: diff >= 0 ? 'small down' : 'small up' }, `${diff >= 0 ? '+' : '−'}${(Math.abs(diff) / then * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% ${back === 12 ? 'nos últimos 12 meses' : `em ${back === 1 ? '1 mês' : `${back} meses`}`}`)
        : null,
      PEOPLE.map((p) => h('p', { class: 'small' }, h('b', { class: personColor(p) }, name(p)), `: ${formatMoney(series.people[p][n - 1]!)}`)),
      lineChart(series.months.map(monthLabel), [
        { name: 'Total', color: '#6fd6a6', values: series.total },
        { name: name('A'), color: '#6f9bff', values: series.people.A },
        { name: name('G'), color: '#ffb066', values: series.people.G },
      ]),
      h('p', { class: 'muted small' }, 'O valor é o que cada um anota ao registrar o investimento. Mês sem anotação repete o último valor. Para corrigir, use o quadro Investimentos na tela Mês.'),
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
      // conta ainda sem valor neste mês (não lançada) não conta como redução
      if (a === b || !b) continue;
      const billName = settings!.bills.find((x) => x.id === id)?.name ?? id;
      const up = b > a;
      rows.push(
        h(
          'div',
          { class: 'change-row' },
          h('span', null, billName),
          h('span', { class: `small ${up ? 'up' : 'down'}` }, `${formatMoney(a)} → ${formatMoney(b)} ${up ? '▲' : '▼'}${a ? ` ${pct(Math.abs(b - a) / a)}` : ''}`),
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
    const cardName = settings!.bills.find((b) => b.id === cardId)?.name ?? 'Cartão';
    const others = settings!.bills.filter((b) => b.id !== cardId).map((b) => b.name).join(', ');
    const stack = [
      { name: 'Outras fixas', color: '#3a5fb0', values: shownIds.map((id) => billsOf(monthById(id)).filter((b) => !b.oneOff && b.id !== cardId).reduce((t, b) => t + b.cents, 0)) },
      { name: cardName, color: '#8fb0ff', values: shownIds.map((id) => billsOf(monthById(id)).filter((b) => b.id === cardId).reduce((t, b) => t + b.cents, 0)) },
      { name: 'Pontuais', color: '#ffb066', values: shownIds.map((id) => billsOf(monthById(id)).filter((b) => b.oneOff).reduce((t, b) => t + b.cents, 0)) },
    ].filter((s) => s.values.some((v) => v > 0));
    const lines = settings!.bills
      .map((b, i) => ({ name: b.name, color: LINE_COLORS[i % LINE_COLORS.length]!, values: shownIds.map((id) => monthById(id)?.bills[b.id]?.cents ?? 0) }))
      .filter((s) => s.values.some((v) => v > 0));
    return h('div', { class: 'stack' }, card('Gasto por mês', stackedBars(labels, stack), h('p', { class: 'muted small' }, `Outras fixas: ${others}.`)), card('Evolução de cada conta', lineChart(labels, lines)));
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
        async () => {
          if (!(await ask(`Remover "${o.name || 'Conta pontual'}" deste mês?` ))) return;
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
                onclick: async () => {
                  if (m && Object.values(m.bills).some((b) => b.cents > 0) && !(await ask('Trocar os valores deste mês pelos do mês anterior?'))) return;
                  save(selected, (cur) => {
                    for (const [id, b] of Object.entries(prev.bills).filter(([bid]) => settings!.bills.some((x) => x.id === bid && x.active))) {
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
        h('div', { class: 'add-box' }, h('span', { class: 'small muted' }, 'Nova conta pontual'),
          h('div', { class: 'row' }, newName, h('button', { class: 'btn small', type: 'button', onclick: addOneOff }, icon('plus', 16), ' Adicionar'))),
      ),
      depositCard(m, 'investment'),
      depositCard(m, 'goals'),
      card(
        null,
        h(
          'button',
          {
            class: 'btn danger ghost small',
            type: 'button',
            onclick: async () => {
              if (!m) return;
              if (!(await ask(`Limpar ${monthTitle(selected)} inteiro? Valores, contas pontuais, depósitos e acerto deste mês serão apagados.` ))) return;
              if (!(await ask('Tem certeza? Isso não pode ser desfeito.' ))) return;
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

  function depositCard(m: Month | null, kind: Deposit['kind']): HTMLElement {
    const label = kind === 'investment' ? 'investimento' : 'metas';
    const suggestion = monthlySuggestion(settings!, months, selected, kind);
    const blocks = PEOPLE.map((p) => {
      const mine = (m?.deposits ?? []).filter((d) => d.person === p && d.kind === kind);
      const doneCents = mine.reduce((t, d) => t + d.cents, 0);
      const missing = Math.max(0, suggestion[p] - doneCents);
      const err = h('span', { class: 'field-error', role: 'alert' });
      const amount = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00', 'aria-label': `Outro valor de ${label} de ${name(p)}` });
      const registerOther = () => {
        const c = parseMoney(amount.value);
        if (!c) {
          err.textContent = 'Valor inválido';
          return;
        }
        registerDeposit(selected, p, kind, c);
      };
      return h(
        'div',
        { class: 'deposit-block' },
        h('h3', { class: personColor(p) }, name(p)),
        missing > 0
          ? h('button', { class: 'btn suggested', type: 'button', onclick: () => registerDeposit(selected, p, kind, missing) }, icon('check', 16), ` Registrar o sugerido: ${formatMoney(missing)}`)
          : h('p', { class: 'small down' }, icon('check', 12), doneCents > 0 ? ` ${formatMoney(doneCents)} registrado neste mês` : ' Meta do ano já batida'),
        mine.map((d) =>
          h(
            'div',
            { class: 'deposit-row' },
            h('span', null, `${dateBR(d.at)}`),
            h('span', null, formatMoney(d.cents)),
            h('button', {
              class: 'icon-btn',
              type: 'button',
              'aria-label': 'Estornar',
              onclick: async () => {
                if (!(await ask(`Estornar ${formatMoney(d.cents)} de ${label} de ${name(p)}? O histórico continua guardado.`))) return;
                save(selected, (cur) => {
                  cur.deposits = cur.deposits.filter((x) => x.id !== d.id);
                  cur.history.push({ at: new Date().toISOString(), type: 'deposit-removed', detail: `${name(p)}: estorno de ${formatMoney(d.cents)} (${label})` });
                });
              },
            }, icon('trash', 18)),
          ),
        ),
        h('div', { class: 'deposit-form' }, h('div', { class: 'money' }, h('span', { class: 'prefix' }, 'R$'), amount), h('button', { class: 'btn ghost small', type: 'button', onclick: registerOther }, 'Outro valor')),
        err,
        kind === 'investment' ? wealthLine(m, p) : null,
      );
    });
    const version = incomeVersionFor(settings!.incomeHistory, selected);
    const planned = version ? annualSliceTarget(version, sliceBasisPoints(settings!, kind === 'investment' ? 'investimentos' : 'metas')) : { A: 0, G: 0 };
    return card(
      kind === 'investment' ? 'Investimentos' : 'Metas',
      h('p', { class: 'muted small' }, `Planejado por mês: ${PEOPLE.map((p) => `${name(p)} ${formatMoney(Math.round(planned[p] / 12))}`).join(' · ')}. A sugestão é o que falta para a meta do ano fiscal dividido pelos meses que restam: se faltou antes, ela sobe; se sobrou, ela desce.`),
      ...blocks,
    );
  }

  // ---------- Planejamento ----------

  function planView(): HTMLElement {
    const s = settings!;
    const version = incomeVersionFor(s.incomeHistory, selected);
    const people = version?.people ?? { A: emptyIncome(), G: emptyIncome() };
    if (!planDraft) planDraft = { from: currentMonthId(), people: structuredClone(people) };
    const draft = planDraft.people;
    const from = h('input', { type: 'month', value: planDraft.from, 'aria-label': 'Vale a partir de' });
    from.addEventListener('change', () => {
      if (planDraft) planDraft.from = from.value;
      clearSaved();
    });
    const msg = h('p', { class: 'small ok saved', role: 'status' }, planSaved ? [icon('check', 14), ` ${planSaved}`] : null);
    const clearSaved = () => {
      planSaved = null;
      msg.replaceChildren();
    };

    const field = (label: string, value: string, onChange: (v: string) => boolean) => {
      const input = h('input', { type: 'text', inputmode: 'decimal', value, 'aria-label': label });
      input.addEventListener('change', () => {
        input.classList.toggle('invalid', !onChange(input.value));
        if (view === 'plan') msg.replaceChildren(), (planSaved = null);
      });
      return h('label', { class: 'field' }, h('span', null, label), input);
    };

    const incomeForm = PEOPLE.map((p) =>
      h(
        'div',
        { class: 'income' },
        h('h3', { class: personColor(p) }, name(p)),
        field('Salário bruto (R$)', (draft[p].grossSalary / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), (v) => {
          const c = parseMoney(v);
          if (c === null) return false;
          draft[p].grossSalary = c;
          return true;
        }),
        field('Salário líquido (% do bruto)', String(+(draft[p].netFactor * 100).toFixed(2)).replace('.', ','), (v) => {
          const n = parsePercent(v);
          if (n === null) return false;
          draft[p].netFactor = n;
          return true;
        }),
        field('Salários por ano (com 13º e férias)', String(+draft[p].salariesPerYear.toFixed(4)).replace('.', ','), (v) => {
          const n = parseNumber(v, 20);
          if (n === null) return false;
          draft[p].salariesPerYear = n;
          return true;
        }),
        field('PL bruta do ano fiscal (R$)', (draft[p].profitSharing / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), (v) => {
          const c = v.trim() === '' ? 0 : parseMoney(v);
          if (c === null) return false;
          draft[p].profitSharing = c;
          return true;
        }),
        field('PL líquida (% da bruta)', String(+(draft[p].profitSharingNetFactor * 100).toFixed(2)).replace('.', ','), (v) => {
          const n = parsePercent(v);
          if (n === null) return false;
          draft[p].profitSharingNetFactor = n;
          return true;
        }),
        h('p', { class: 'muted small' }, `Renda líquida do ano: ${formatMoney(annualNetIncome(draft[p]))} · parte ${pct(proportionFromIncome(draft)[p])}`),
      ),
    );

    const saveIncome = (e: Event) => {
      const button = e.currentTarget as HTMLButtonElement;
      const start = from.value;
      if (!/^\d{4}-\d{2}$/.test(start)) {
        msg.textContent = 'Escolha o mês em que vale.';
        return;
      }
      button.disabled = true;
      button.textContent = 'Salvando…';
      const prop = proportionFromIncome(draft);
      saveSettings((cur) => {
        cur.incomeHistory = cur.incomeHistory.filter((v) => v.from !== start);
        cur.incomeHistory.push({ from: start, people: structuredClone(draft) });
      }).then(async () => {
        for (const m of months.filter((x) => x.id >= start)) await save(m.id, (cur) => void (cur.proportion = prop));
        // Mantém o mês e os valores escolhidos na tela, e mostra que salvou.
        planSaved = `Salvo às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Nova proporção: ${name('A')} ${pct(prop.A)}, ${name('G')} ${pct(prop.G)}, a partir de ${monthTitle(start)}.`;
        render();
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

    const billRows = s.bills.filter((b) => b.active).map((b) =>
      h(
        'div',
        { class: 'bill-def' },
        billIcon(b.name),
        textInput(b.name, `Nome da conta ${b.name}`, (v) => v && saveSettings((cur) => void (cur.bills.find((x) => x.id === b.id)!.name = v))),
        h('button', {
          class: 'icon-btn',
          type: 'button',
          'aria-label': `Apagar ${b.name}`,
          onclick: async () => {
            if (!(await ask(`Apagar "${b.name}" das contas fixas daqui para frente? Os meses que já têm valor continuam como estão.`))) return;
            saveSettings((cur) => void (cur.bills.find((x) => x.id === b.id)!.active = false));
          },
        }, icon('trash', 18)),
      ),
    );
    const newBill = h('input', { type: 'text', placeholder: 'Nova conta fixa', 'aria-label': 'Nome da nova conta fixa', maxlength: 60 });

    return h(
      'div',
      { class: 'stack' },
      wealthCard(),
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
              h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Remover meta ${g.name}`, onclick: async () => (await ask(`Remover a meta "${g.name}"?`))  && saveSettings((cur) => void (cur.goals = cur.goals.filter((x) => x.id !== g.id))) }, icon('trash', 18)),
            ),
          ),
        ),
      ),
      card(
        'Nova meta',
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
          m.settlement ? h('p', { class: 'small' }, icon('check', 14), ` Acerto feito em ${dateBR(m.settlement.at)}: `, m.settlement.debtor ? `${name(m.settlement.debtor)} pagou ${formatMoney(m.settlement.amountCents)} para ${name(m.settlement.debtor === 'A' ? 'G' : 'A')}` : 'ninguém devia nada') : h('p', { class: 'small muted' }, 'Acerto em aberto'),
          h('ul', { class: 'events' }, [...m.history].reverse().map((e) => h('li', null, h('span', { class: 'muted' }, dateBR(e.at)), ' ', e.detail))),
        ),
      ),
    );
  }

  // ---------- Mais ----------

  // O molde do Excel é baixado antes, para o botão "Compartilhar" do iPhone funcionar no toque.
  let template: Promise<Uint8Array> | null = null;
  const loadTemplate = () =>
    (template ??= fetch(modeloUrl)
      .then((r) => {
        if (!r.ok) throw new Error('molde');
        return r.arrayBuffer();
      })
      .then((b) => new Uint8Array(b))
      .catch((e) => {
        template = null;
        throw e;
      }));

  async function downloadExcel() {
    if (!settings) return;
    let bytes: Uint8Array;
    try {
      bytes = exportWorkbook(await loadTemplate(), settings, months, currentMonthId());
    } catch {
      error = 'Não consegui montar o Excel. Confira a internet e tente de novo.';
      renderBanner();
      return;
    }
    const fileName = `contas-da-casa-${new Date().toISOString().slice(0, 10)}.xlsx`;
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const file = new File([bytes as BlobPart], fileName, { type });
    // No iPhone, "Compartilhar" deixa salvar em Arquivos ou mandar por mensagem.
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    if (nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: fileName });
        return;
      } catch (e) {
        if ((e as { name?: string }).name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(file);
    const a = h('a', { href: url, download: fileName });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  function moreView(): HTMLElement {
    void loadTemplate().catch(() => undefined);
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
      card(
        'Exportar',
        h('p', { class: 'muted small' }, 'Planilha com as abas Contas, Investimentos e Metas, no formato da planilha antiga.'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => void downloadExcel() }, icon('download', 16), ' Baixar Excel'),
      ),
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
      h('details', { class: 'card options' }, h('summary', { class: 'card-title' }, 'Opções'),
  h('div', { class: 'stack' }, h('p', { class: 'muted small' }, 'Nomes que aparecem no app'), ...PEOPLE.map((p) => h('label', { class: 'field' }, h('span', null, p === 'A' ? 'Pessoa 1' : 'Pessoa 2'),
        textInput(settings!.names[p], `Nome da pessoa ${p === 'A' ? 1 : 2}`, (v) => v && saveSettings((cur) => void (cur.names[p] = v.slice(0, 40)))))))),
      card(
        `Versão ${VERSAO_ATUAL}`,
        h('p', { class: 'small' }, h('b', null, 'Novidades'), ` · ${NOVIDADES[0]!.data}`),
        h('ul', { class: 'small news' }, ...NOVIDADES[0]!.itens.map((t) => h('li', null, t))),
        h(
          'details',
          { class: 'options' },
          h('summary', { class: 'small' }, 'Versões anteriores'),
          ...NOVIDADES.slice(1).map((n) =>
            h('div', { class: 'small' }, h('p', null, h('b', null, `Versão ${n.versao}`), ` · ${n.data}`), h('ul', { class: 'news' }, ...n.itens.map((t) => h('li', null, t)))),
          ),
        ),
      ),
      card('Segurança', faceBtn ?? h('p', { class: 'muted small' }, 'Face ID indisponível neste aparelho.'),
        options.onForgetCode ? h('button', { class: 'btn ghost danger', type: 'button', onclick: async () => (await ask('Tirar o código deste aparelho? Você vai precisar colar de novo.'))  && options.onForgetCode?.() }, 'Digitar o código de novo') : null),
      h('p', { class: 'footer' }, `${months.length} meses carregados · versão ${VERSAO_ATUAL}`),
    );
  }

  render();
  renderBanner();
}

function emptyIncome(): Income {
  return { grossSalary: 0, netFactor: 0.7, salariesPerYear: 13.3333, profitSharing: 0, profitSharingNetFactor: 0.8 };
}
