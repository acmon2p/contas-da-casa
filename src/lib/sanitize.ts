// "Peneira": tudo o que vem do banco passa por aqui antes de ser usado.
// Valor estragado vira zero ou é ignorado, para um registro ruim não travar o app.
import { MAX_CENTS, MAX_WEALTH_CENTS } from './money';
import type {
  BillDef,
  BillEntry,
  BudgetSlice,
  Deposit,
  Goal,
  HistoryEvent,
  Income,
  IncomeVersion,
  Month,
  OneOffBill,
  PersonId,
  Settings,
} from './model';

type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function str(v: unknown, max = 200): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function cents(v: unknown, max: number = MAX_CENTS): number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : 0;
}

function num(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
}

function person(v: unknown): PersonId | null {
  return v === 'A' || v === 'G' ? v : null;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthStr = (v: unknown): string | null => (typeof v === 'string' && MONTH_RE.test(v) ? v : null);

function income(v: unknown): Income {
  const o = isObj(v) ? v : {};
  return {
    grossSalary: cents(o.grossSalary),
    netFactor: num(o.netFactor, 0, 1, 0),
    salariesPerYear: num(o.salariesPerYear, 0, 20, 0),
    profitSharing: cents(o.profitSharing),
    profitSharingNetFactor: num(o.profitSharingNetFactor, 0, 1, 0),
  };
}

function billEntry(v: unknown): BillEntry {
  const o = isObj(v) ? v : {};
  return { cents: cents(o.cents), paidBy: person(o.paidBy), comment: str(o.comment, 500) };
}

export function sanitizeSettings(v: unknown): Settings {
  const o = isObj(v) ? v : {};
  const names = isObj(o.names) ? o.names : {};
  const bills: BillDef[] = arr(o.bills).flatMap((b) =>
    isObj(b) && str(b.id) ? [{ id: str(b.id, 40), name: str(b.name, 60), active: b.active !== false }] : [],
  );
  const budget: BudgetSlice[] = arr(o.budget).flatMap((b) =>
    isObj(b) && str(b.id)
      ? [{ id: str(b.id, 40), name: str(b.name, 60), basisPoints: Math.round(num(b.basisPoints, 0, 10000, 0)) }]
      : [],
  );
  const incomeHistory: IncomeVersion[] = arr(o.incomeHistory).flatMap((x) => {
    if (!isObj(x)) return [];
    const from = monthStr(x.from);
    const people = isObj(x.people) ? x.people : {};
    return from ? [{ from, people: { A: income(people.A), G: income(people.G) } }] : [];
  });
  const goals: Goal[] = arr(o.goals).flatMap((g) =>
    isObj(g) && str(g.id)
      ? [
          {
            id: str(g.id, 40),
            fiscalYear: Math.round(num(g.fiscalYear, 2000, 2200, 2000)),
            name: str(g.name, 60),
            cents: cents(g.cents),
            spent: g.spent === true,
          },
        ]
      : [],
  );
  return {
    names: { A: str(names.A, 40) || 'Pessoa A', G: str(names.G, 40) || 'Pessoa G' },
    bills,
    budget,
    incomeHistory,
    emergencyMonths: Math.round(num(o.emergencyMonths, 0, 60, 6)),
    goals,
    updatedAt: str(o.updatedAt, 40),
  };
}

export function sanitizeMonth(id: string, v: unknown): Month | null {
  if (!monthStr(id)) return null;
  const o = isObj(v) ? v : {};
  const prop = isObj(o.proportion) ? o.proportion : {};
  let a = num(prop.A, 0, 1, 0.5);
  if (!Number.isFinite(a)) a = 0.5;
  const bills: Record<string, BillEntry> = {};
  if (isObj(o.bills)) for (const [k, b] of Object.entries(o.bills)) bills[k.slice(0, 40)] = billEntry(b);
  const oneOff: OneOffBill[] = arr(o.oneOff).flatMap((b) =>
    isObj(b) && str(b.id) ? [{ id: str(b.id, 40), name: str(b.name, 60), ...billEntry(b) }] : [],
  );
  const deposits: Deposit[] = arr(o.deposits).flatMap((d) => {
    if (!isObj(d) || !str(d.id)) return [];
    const p = person(d.person);
    const kind = d.kind === 'investment' || d.kind === 'goals' ? d.kind : null;
    return p && kind
      ? [{ id: str(d.id, 40), person: p, kind, cents: cents(d.cents), lump: d.lump === true, comment: str(d.comment, 500), at: str(d.at, 40) }]
      : [];
  });
  const types: HistoryEvent['type'][] = ['settled', 'unsettled', 'deposit', 'deposit-removed', 'month-cleared', 'imported', 'wealth'];
  const history: HistoryEvent[] = arr(o.history).flatMap((h) =>
    isObj(h) && types.includes(h.type as HistoryEvent['type'])
      ? [{ at: str(h.at, 40), type: h.type as HistoryEvent['type'], detail: str(h.detail, 300) }]
      : [],
  );
  let settlement: Month['settlement'] = null;
  if (isObj(o.settlement) && str(o.settlement.at)) {
    settlement = { at: str(o.settlement.at, 40), amountCents: cents(o.settlement.amountCents), debtor: person(o.settlement.debtor) };
  }
  const wealth: Month['wealth'] = {};
  if (isObj(o.wealth))
    for (const p of ['A', 'G'] as const) {
      const w = o.wealth[p];
      if (isObj(w)) wealth[p] = { cents: cents(w.cents, MAX_WEALTH_CENTS), at: str(w.at, 40) };
    }
  return {
    id,
    proportion: { A: a, G: 1 - a },
    bills,
    oneOff,
    deposits,
    settlement,
    history,
    wealth,
    updatedAt: str(o.updatedAt, 40),
  };
}
