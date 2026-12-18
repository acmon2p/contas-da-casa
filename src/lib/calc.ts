// Cálculos do app. Tudo em centavos (inteiros).
import type { Deposit, Income, IncomeVersion, Month, PersonId, Settings } from './model';
import { PEOPLE } from './model';

// ---------- Meses e ano fiscal ----------

/** "2026-03" -> { year: 2026, month: 3 } */
export function parseMonthId(id: string): { year: number; month: number } {
  const [y, m] = id.split('-');
  return { year: Number(y), month: Number(m) };
}

export function monthId(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function addMonths(id: string, delta: number): string {
  const { year, month } = parseMonthId(id);
  const index = year * 12 + (month - 1) + delta;
  return monthId(Math.floor(index / 12), (index % 12) + 1);
}

export function currentMonthId(now: Date = new Date()): string {
  return monthId(now.getFullYear(), now.getMonth() + 1);
}

/** O ano fiscal começa em março. Fevereiro de 2027 pertence ao ano fiscal 2026. */
export const FISCAL_START_MONTH = 3;

export function fiscalYearOf(id: string): number {
  const { year, month } = parseMonthId(id);
  return month >= FISCAL_START_MONTH ? year : year - 1;
}

export function fiscalYearMonths(fy: number): string[] {
  const first = monthId(fy, FISCAL_START_MONTH);
  return Array.from({ length: 12 }, (_, i) => addMonths(first, i));
}

/** Meses que faltam no ano fiscal, contando o próprio mês. Março = 12, fevereiro = 1. */
export function remainingMonthsInFiscalYear(id: string): number {
  const { month } = parseMonthId(id);
  return ((FISCAL_START_MONTH + 11 - month) % 12) + 1;
}

/** Último dia do mês, no formato AAAA-MM-DD. */
export function lastDayOfMonth(id: string): string {
  const { year, month } = parseMonthId(id);
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${id}-${String(day).padStart(2, '0')}`;
}

// ---------- Renda e proporção ----------

/** Renda líquida do ano, em centavos (salários + PL, já descontados). */
export function annualNetIncome(income: Income): number {
  const salaries = income.grossSalary * income.netFactor * income.salariesPerYear;
  const profit = income.profitSharing * income.profitSharingNetFactor;
  return Math.round(salaries + profit);
}

export function proportionFromIncome(people: Record<PersonId, Income>): Record<PersonId, number> {
  const a = annualNetIncome(people.A);
  const g = annualNetIncome(people.G);
  const total = a + g;
  if (total <= 0) return { A: 0.5, G: 0.5 };
  return { A: a / total, G: g / total };
}

/** A versão da renda que vale num mês: a mais recente que começou até ele. */
export function incomeVersionFor(history: IncomeVersion[], id: string): IncomeVersion | null {
  const sorted = [...history].sort((x, y) => x.from.localeCompare(y.from));
  let found: IncomeVersion | null = null;
  for (const version of sorted) {
    if (version.from <= id) found = version;
  }
  return found ?? sorted[0] ?? null;
}

// ---------- Acerto do mês ----------

export type MonthStatus = 'empty' | 'settled' | 'changed-after-settled' | 'owes' | 'even';

export interface MonthSummary {
  /** Todas as contas do mês (fixas + pontuais), pagas ou não. */
  totalCents: number;
  /** Só as contas que já têm quem pagou: é o que entra no acerto. */
  paidTotalCents: number;
  paid: Record<PersonId, number>;
  share: Record<PersonId, number>;
  /** Quem deve e quanto, agora. */
  debtor: PersonId | null;
  amountCents: number;
  /** Contas com valor e sem quem pagou. */
  pendingBills: { id: string; name: string; cents: number; oneOff: boolean }[];
  status: MonthStatus;
  /** Se o mês mudou depois do acerto: quanto o devedor ainda precisa acertar (pode ser de outra pessoa). */
  adjustment: { debtor: PersonId; amountCents: number } | null;
}

export function summarizeMonth(month: Month, settings: Pick<Settings, 'bills'>): MonthSummary {
  const paid: Record<PersonId, number> = { A: 0, G: 0 };
  const pendingBills: MonthSummary['pendingBills'] = [];
  let total = 0;
  let paidTotal = 0;
  let entries = 0;

  const nameOf = (id: string) => settings.bills.find((b) => b.id === id)?.name ?? id;
  for (const [id, entry] of Object.entries(month.bills)) {
    if (entry.cents <= 0) continue;
    entries++;
    total += entry.cents;
    if (entry.paidBy) {
      paid[entry.paidBy] += entry.cents;
      paidTotal += entry.cents;
    } else pendingBills.push({ id, name: nameOf(id), cents: entry.cents, oneOff: false });
  }
  for (const bill of month.oneOff) {
    if (bill.cents <= 0) continue;
    entries++;
    total += bill.cents;
    if (bill.paidBy) {
      paid[bill.paidBy] += bill.cents;
      paidTotal += bill.cents;
    } else pendingBills.push({ id: bill.id, name: bill.name, cents: bill.cents, oneOff: true });
  }

  // Conta sem quem pagou ainda não entra no acerto.
  const shareA = Math.round(paidTotal * month.proportion.A);
  const share: Record<PersonId, number> = { A: shareA, G: paidTotal - shareA };
  // Saldo da pessoa A: positivo = a pessoa G deve a ela.
  const balanceA = paid.A - share.A;
  const debtor: PersonId | null = balanceA > 0 ? 'G' : balanceA < 0 ? 'A' : null;
  const amountCents = Math.abs(balanceA);

  let status: MonthStatus;
  let adjustment: MonthSummary['adjustment'] = null;
  if (entries === 0) status = 'empty';
  else if (month.settlement) {
    // Saldo já acertado, do ponto de vista da pessoa A.
    const settledA =
      month.settlement.debtor === 'G'
        ? month.settlement.amountCents
        : month.settlement.debtor === 'A'
          ? -month.settlement.amountCents
          : 0;
    const diff = balanceA - settledA;
    if (diff === 0) status = 'settled';
    else {
      status = 'changed-after-settled';
      adjustment = { debtor: diff > 0 ? 'G' : 'A', amountCents: Math.abs(diff) };
    }
  } else status = debtor ? 'owes' : 'even';

  return { totalCents: total, paidTotalCents: paidTotal, paid, share, debtor, amountCents, pendingBills, status, adjustment };
}

// ---------- Orçamento, investimento e metas ----------

export function sliceBasisPoints(settings: Pick<Settings, 'budget'>, id: string): number {
  return settings.budget.find((s) => s.id === id)?.basisPoints ?? 0;
}

export function budgetTotalBasisPoints(settings: Pick<Settings, 'budget'>): number {
  return settings.budget.reduce((sum, s) => sum + s.basisPoints, 0);
}

/** Quanto da renda anual de cada um vai para uma fatia (ex.: investimentos). */
export function annualSliceTarget(
  version: IncomeVersion,
  basisPoints: number,
): Record<PersonId, number> {
  const out = { A: 0, G: 0 } as Record<PersonId, number>;
  for (const p of PEOPLE) out[p] = Math.round((annualNetIncome(version.people[p]) * basisPoints) / 10000);
  return out;
}

export function depositsInFiscalYear(
  months: Month[],
  fy: number,
  kind: Deposit['kind'],
  before?: string,
): Record<PersonId, number> {
  const out: Record<PersonId, number> = { A: 0, G: 0 };
  for (const m of months) {
    if (fiscalYearOf(m.id) !== fy) continue;
    if (before && m.id >= before) continue;
    for (const d of m.deposits) if (d.kind === kind) out[d.person] += d.cents;
  }
  return out;
}

/**
 * Sugestão de depósito do mês: o que falta para a meta do ano fiscal,
 * dividido pelos meses que restam (contando este). Depósitos deste mês não
 * mudam a sugestão dele, para ela não "fugir" enquanto a pessoa deposita.
 */
export function monthlySuggestion(
  settings: Settings,
  months: Month[],
  id: string,
  kind: Deposit['kind'],
): Record<PersonId, number> {
  const version = incomeVersionFor(settings.incomeHistory, id);
  const out: Record<PersonId, number> = { A: 0, G: 0 };
  if (!version) return out;
  const sliceId = kind === 'investment' ? 'investimentos' : 'metas';
  const target = annualSliceTarget(version, sliceBasisPoints(settings, sliceId));
  const fy = fiscalYearOf(id);
  const done = depositsInFiscalYear(months, fy, kind, id);
  const remaining = remainingMonthsInFiscalYear(id);
  for (const p of PEOPLE) {
    const missing = target[p] - done[p];
    out[p] = missing > 0 ? Math.ceil(missing / remaining) : 0;
  }
  return out;
}

export interface GoalsSummary {
  limitCents: number;
  plannedCents: number;
  /** Quanto passou do limite (0 se não passou). */
  overCents: number;
  spentCents: number;
  remainingCents: number;
}

export function summarizeGoals(settings: Settings, fy: number): GoalsSummary {
  const version = incomeVersionFor(settings.incomeHistory, monthId(fy, FISCAL_START_MONTH));
  const target = version ? annualSliceTarget(version, sliceBasisPoints(settings, 'metas')) : { A: 0, G: 0 };
  const limitCents = target.A + target.G;
  const goals = settings.goals.filter((g) => g.fiscalYear === fy);
  const plannedCents = goals.reduce((s, g) => s + g.cents, 0);
  const spentCents = goals.filter((g) => g.spent).reduce((s, g) => s + g.cents, 0);
  return {
    limitCents,
    plannedCents,
    overCents: Math.max(0, plannedCents - limitCents),
    spentCents,
    remainingCents: plannedCents - spentCents,
  };
}

/** Reserva de emergência: N meses de custos fixos + conforto + prazeres. */
export function emergencyReserve(settings: Settings, id: string): Record<PersonId, number> {
  const version = incomeVersionFor(settings.incomeHistory, id);
  const out: Record<PersonId, number> = { A: 0, G: 0 };
  if (!version) return out;
  const bp = ['custos', 'conforto', 'prazeres'].reduce((s, sid) => s + sliceBasisPoints(settings, sid), 0);
  for (const p of PEOPLE) {
    out[p] = Math.round((annualNetIncome(version.people[p]) / 12) * (bp / 10000) * settings.emergencyMonths);
  }
  return out;
}

/** Último patrimônio anotado por uma pessoa até um mês (inclusive). */
export function latestWealth(months: Month[], person: PersonId, upTo: string): { monthId: string; cents: number } | null {
  let found: { monthId: string; cents: number } | null = null;
  for (const m of months) {
    const w = m.wealth?.[person];
    if (w && m.id <= upTo && (!found || m.id > found.monthId)) found = { monthId: m.id, cents: w.cents };
  }
  return found;
}

export interface WealthSeries {
  months: string[];
  people: Record<PersonId, number[]>;
  total: number[];
}

/**
 * Curva do patrimônio mês a mês, do primeiro mês com alguma anotação até `upTo`.
 * Mês sem anotação repete o último valor da pessoa (o dinheiro não some).
 */
export function wealthSeries(months: Month[], upTo: string): WealthSeries {
  const noted = months.filter((m) => m.id <= upTo && (m.wealth?.A || m.wealth?.G)).map((m) => m.id).sort();
  const out: WealthSeries = { months: [], people: { A: [], G: [] }, total: [] };
  if (!noted.length) return out;
  const byId = new Map(months.map((m) => [m.id, m]));
  const last: Record<PersonId, number> = { A: 0, G: 0 };
  for (let id = noted[0]!; id <= upTo; id = addMonths(id, 1)) {
    const m = byId.get(id);
    for (const p of ['A', 'G'] as const) {
      const w = m?.wealth?.[p];
      if (w) last[p] = w.cents;
      out.people[p].push(last[p]);
    }
    out.months.push(id);
    out.total.push(last.A + last.G);
  }
  return out;
}
