// Formato dos dados guardados no banco.
// households/<código>/meta/settings  -> Settings
// households/<código>/months/<AAAA-MM> -> Month

export type PersonId = 'A' | 'G';
export const PEOPLE: readonly PersonId[] = ['A', 'G'];

/** Renda de uma pessoa, como na aba Investimentos. */
export interface Income {
  /** Salário bruto mensal, em centavos. */
  grossSalary: number;
  /** Parte que sobra do salário depois dos descontos (ex.: 0,70). */
  netFactor: number;
  /** Quantos salários por ano, contando 13º e 1/3 de férias (ex.: 13,3333). */
  salariesPerYear: number;
  /** Participação nos lucros bruta do ano fiscal, em centavos. */
  profitSharing: number;
  /** Parte que sobra da PL depois dos descontos (ex.: 0,81). */
  profitSharingNetFactor: number;
}

/** Uma versão da renda, que vale a partir de um mês (AAAA-MM). */
export interface IncomeVersion {
  from: string;
  people: Record<PersonId, Income>;
}

export interface BillDef {
  id: string;
  name: string;
  /** Conta desativada não aparece em meses novos, mas continua nos antigos. */
  active: boolean;
}

/** Fatias do orçamento, em pontos-base (2500 = 25%). */
export interface BudgetSlice {
  id: string;
  name: string;
  basisPoints: number;
}

export interface Goal {
  id: string;
  /** Ano fiscal (ano em que começa, em março). */
  fiscalYear: number;
  name: string;
  cents: number;
  spent: boolean;
}

export interface Settings {
  names: Record<PersonId, string>;
  bills: BillDef[];
  budget: BudgetSlice[];
  incomeHistory: IncomeVersion[];
  /** Reserva de emergência: quantos meses de custos. */
  emergencyMonths: number;
  goals: Goal[];
  updatedAt: string;
}

export interface BillEntry {
  cents: number;
  paidBy: PersonId | null;
  comment: string;
}

export interface OneOffBill extends BillEntry {
  id: string;
  name: string;
}

/** Um depósito (investimento ou metas). Mensal ou de uma vez (ex.: PL). */
export interface Deposit {
  id: string;
  person: PersonId;
  kind: 'investment' | 'goals';
  cents: number;
  /** true para dinheiro de uma vez, como a PL. */
  lump: boolean;
  comment: string;
  at: string;
}

/** Patrimônio anotado: quanto a pessoa tem investido no total, num dia do mês. */
export interface WealthEntry {
  cents: number;
  at: string;
}

export interface HistoryEvent {
  at: string;
  type: 'settled' | 'unsettled' | 'deposit' | 'deposit-removed' | 'month-cleared' | 'imported' | 'wealth';
  detail: string;
}

export interface Month {
  /** AAAA-MM */
  id: string;
  /** Parte de cada um, em fração (soma 1). Fica guardada no mês. */
  proportion: Record<PersonId, number>;
  bills: Record<string, BillEntry>;
  oneOff: OneOffBill[];
  deposits: Deposit[];
  /** Acerto feito: data e o valor que foi acertado naquele momento. */
  settlement: { at: string; amountCents: number; debtor: PersonId | null } | null;
  history: HistoryEvent[];
  /** Patrimônio total de cada um, anotado ao registrar o investimento. */
  wealth?: Partial<Record<PersonId, WealthEntry>>;
  updatedAt: string;
}
