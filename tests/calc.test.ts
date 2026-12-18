// Testes com números inventados. Nunca usar valores reais aqui.
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  annualNetIncome,
  fiscalYearMonths,
  fiscalYearOf,
  lastDayOfMonth,
  monthlySuggestion,
  proportionFromIncome,
  remainingMonthsInFiscalYear,
  summarizeGoals,
  summarizeMonth,
  incomeVersionFor,
  emergencyReserve,
  latestWealth,
  wealthSeries,
} from '../src/lib/calc';
import type { Income, Month, Settings } from '../src/lib/model';
import { MAX_WEALTH_CENTS, formatMoney, parseMoney } from '../src/lib/money';
import { sanitizeMonth, sanitizeSettings } from '../src/lib/sanitize';
import { generateCode, isValidCode, normalizeCode } from '../src/lib/secret';

const incomeA: Income = { grossSalary: 1_000_000, netFactor: 0.7, salariesPerYear: 12, profitSharing: 0, profitSharingNetFactor: 0.8 };
const incomeG: Income = { grossSalary: 500_000, netFactor: 0.7, salariesPerYear: 12, profitSharing: 0, profitSharingNetFactor: 0.8 };

function settings(over: Partial<Settings> = {}): Settings {
  return {
    names: { A: 'Ana', G: 'Gui' },
    bills: [
      { id: 'aluguel', name: 'Aluguel', active: true },
      { id: 'cartao', name: 'Cartão', active: true },
      { id: 'luz', name: 'Luz', active: true },
    ],
    budget: [
      { id: 'investimentos', name: 'Investimentos', basisPoints: 2500 },
      { id: 'custos', name: 'Custos fixos', basisPoints: 3000 },
      { id: 'conforto', name: 'Conforto', basisPoints: 1500 },
      { id: 'metas', name: 'Metas', basisPoints: 1500 },
      { id: 'prazeres', name: 'Prazeres', basisPoints: 1500 },
    ],
    incomeHistory: [{ from: '2026-03', people: { A: incomeA, G: incomeG } }],
    emergencyMonths: 6,
    goals: [],
    updatedAt: '',
    ...over,
  };
}

function month(id: string, over: Partial<Month> = {}): Month {
  return {
    id,
    proportion: { A: 2 / 3, G: 1 / 3 },
    bills: {},
    oneOff: [],
    deposits: [],
    settlement: null,
    history: [],
    updatedAt: '',
    ...over,
  };
}

describe('dinheiro', () => {
  it('entende o jeito brasileiro de escrever valores', () => {
    expect(parseMoney('1.500')).toBe(150000);
    expect(parseMoney('1.500,9')).toBe(150090);
    expect(parseMoney('25,90')).toBe(2590);
    expect(parseMoney('20+25,90')).toBe(4590);
    expect(parseMoney('R$ 10')).toBe(1000);
    expect(parseMoney('0,05')).toBe(5);
  });
  it('recusa valor inválido ou grande demais', () => {
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('1,234')).toBeNull();
    expect(parseMoney('10+')).toBeNull();
    expect(parseMoney('-5')).toBeNull();
    expect(parseMoney('2.000.000')).toBeNull();
  });
  it('formata em reais', () => {
    expect(formatMoney(123456)).toBe('R$ 1.234,56');
  });
});

describe('meses e ano fiscal (março a fevereiro)', () => {
  it('sabe a que ano fiscal cada mês pertence', () => {
    expect(fiscalYearOf('2026-03')).toBe(2026);
    expect(fiscalYearOf('2027-02')).toBe(2026);
    expect(fiscalYearOf('2026-01')).toBe(2025);
  });
  it('conta os meses que faltam, incluindo o atual', () => {
    expect(remainingMonthsInFiscalYear('2026-03')).toBe(12);
    expect(remainingMonthsInFiscalYear('2026-12')).toBe(3);
    expect(remainingMonthsInFiscalYear('2027-02')).toBe(1);
  });
  it('vira o ano corretamente', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(fiscalYearMonths(2026)[11]).toBe('2027-02');
    expect(lastDayOfMonth('2028-02')).toBe('2028-02-29');
  });
});

describe('renda e proporção', () => {
  it('soma salários e PL líquidos', () => {
    const withPl = { ...incomeA, profitSharing: 1_000_000 };
    expect(annualNetIncome(withPl)).toBe(8_400_000 + 800_000);
  });
  it('divide pela renda de cada um', () => {
    const p = proportionFromIncome({ A: incomeA, G: incomeG });
    expect(p.A).toBeCloseTo(2 / 3);
    expect(p.A + p.G).toBeCloseTo(1);
  });
  it('PL zerada não muda a conta', () => {
    const p = proportionFromIncome({ A: incomeA, G: { ...incomeG, profitSharing: 0 } });
    expect(p.G).toBeCloseTo(1 / 3);
  });
  it('salário novo vale do mês em que entrou em diante', () => {
    const s = settings({
      incomeHistory: [
        { from: '2026-03', people: { A: incomeA, G: incomeG } },
        { from: '2026-09', people: { A: incomeA, G: incomeA } },
      ],
    });
    expect(incomeVersionFor(s.incomeHistory, '2026-08')?.from).toBe('2026-03');
    expect(incomeVersionFor(s.incomeHistory, '2026-10')?.from).toBe('2026-09');
  });
});

describe('acerto do mês', () => {
  it('mês sem nada lançado não diz "quites"', () => {
    expect(summarizeMonth(month('2026-05'), settings()).status).toBe('empty');
  });
  it('calcula quem deve quanto', () => {
    const m = month('2026-05', {
      bills: {
        aluguel: { cents: 300000, paidBy: 'A', comment: '' },
        luz: { cents: 30000, paidBy: 'G', comment: '' },
      },
    });
    const r = summarizeMonth(m, settings());
    expect(r.totalCents).toBe(330000);
    expect(r.share).toEqual({ A: 220000, G: 110000 });
    expect(r.debtor).toBe('G');
    expect(r.amountCents).toBe(80000);
    expect(r.status).toBe('owes');
  });
  it('conta pontual entra no acerto', () => {
    const m = month('2026-05', {
      bills: { aluguel: { cents: 300000, paidBy: 'A', comment: '' } },
      oneOff: [{ id: 'x', name: 'Conserto', cents: 30000, paidBy: 'G', comment: '' }],
    });
    expect(summarizeMonth(m, settings()).amountCents).toBe(80000);
  });
  it('conta sem quem pagou aparece como pendente', () => {
    const m = month('2026-05', { bills: { luz: { cents: 1000, paidBy: null, comment: '' } } });
    expect(summarizeMonth(m, settings()).pendingBills).toEqual([{ id: 'luz', name: 'Luz', cents: 1000, oneOff: false }]);
  });
  it('conta sem quem pagou não entra no acerto', () => {
    const m = month('2026-05', {
      bills: {
        aluguel: { cents: 300000, paidBy: null, comment: '' },
        internet: { cents: 9900, paidBy: 'A', comment: '' },
      },
    });
    const r = summarizeMonth(m, settings());
    expect(r.totalCents).toBe(309900);
    expect(r.paidTotalCents).toBe(9900);
    expect(r.debtor).toBe('G');
    expect(r.amountCents).toBe(3300);
  });
  it('acerto feito e depois um valor muda: mostra só a diferença', () => {
    const m = month('2026-05', {
      bills: { aluguel: { cents: 300000, paidBy: 'A', comment: '' } },
      settlement: { at: '2026-05-31', amountCents: 100000, debtor: 'G' },
    });
    expect(summarizeMonth(m, settings()).status).toBe('settled');
    m.bills.luz = { cents: 30000, paidBy: 'A', comment: '' };
    const r = summarizeMonth(m, settings());
    expect(r.status).toBe('changed-after-settled');
    expect(r.adjustment).toEqual({ debtor: 'G', amountCents: 10000 });
  });
});

describe('investimento e metas', () => {
  const s = settings();
  it('sugere o que falta dividido pelos meses restantes', () => {
    // Meta de investimento do A: 25% de 84.000,00 = 21.000,00 no ano.
    expect(monthlySuggestion(s, [], '2026-03', 'investment').A).toBe(175000);
    const pl = month('2026-03', {
      deposits: [{ id: 'd', person: 'A', kind: 'investment', cents: 900000, lump: true, comment: 'PL', at: '2026-03-10' }],
    });
    // Em abril faltam 11 meses e 12.000,00.
    expect(monthlySuggestion(s, [pl], '2026-04', 'investment').A).toBe(Math.ceil(1_200_000 / 11));
  });
  it('não sugere nada se a meta já foi batida', () => {
    const big = month('2026-03', {
      deposits: [{ id: 'd', person: 'G', kind: 'goals', cents: 9_999_999, lump: true, comment: '', at: '' }],
    });
    expect(monthlySuggestion(s, [big], '2026-04', 'goals').G).toBe(0);
  });
  it('avisa quando as metas passam do limite do ano', () => {
    const goals = [
      { id: '1', fiscalYear: 2026, name: 'Viagem', cents: 1_500_000, spent: true },
      { id: '2', fiscalYear: 2026, name: 'Casa', cents: 500_000, spent: false },
      { id: '3', fiscalYear: 2025, name: 'Antiga', cents: 999, spent: false },
    ];
    const r = summarizeGoals(settings({ goals }), 2026);
    // Limite: 15% de 126.000,00 = 18.900,00.
    expect(r.limitCents).toBe(1_890_000);
    expect(r.overCents).toBe(110_000);
    expect(r.remainingCents).toBe(500_000);
  });
  it('calcula a reserva de emergência', () => {
    // A: 84.000/12 = 7.000 por mês; 60% = 4.200; 6 meses = 25.200,00.
    expect(emergencyReserve(s, '2026-05').A).toBe(2_520_000);
  });
});

describe('patrimônio', () => {
  const mk = (id: string, wealth: Month['wealth']): Month => ({ id, proportion: { A: 0.5, G: 0.5 }, bills: {}, oneOff: [], deposits: [], settlement: null, history: [], wealth, updatedAt: '' });
  const months = [
    mk('2026-01', {}),
    mk('2026-02', { A: { cents: 100_000, at: '2026-02-05' } }),
    mk('2026-04', { A: { cents: 130_000, at: '2026-04-05' }, G: { cents: 50_000, at: '2026-04-06' } }),
    mk('2026-05', { G: { cents: 55_000, at: '2026-05-06' } }),
  ];
  it('curva começa na 1ª anotação e repete o último valor nos meses sem anotação', () => {
    const s = wealthSeries(months, '2026-06');
    expect(s.months).toEqual(['2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
    expect(s.people.A).toEqual([100_000, 100_000, 130_000, 130_000, 130_000]);
    expect(s.people.G).toEqual([0, 0, 50_000, 55_000, 55_000]);
    expect(s.total).toEqual([100_000, 100_000, 180_000, 185_000, 185_000]);
  });
  it('sem anotação, curva vazia; meses depois do limite ficam de fora', () => {
    expect(wealthSeries([mk('2026-01', {})], '2026-03').months).toEqual([]);
    expect(wealthSeries(months, '2026-03').total).toEqual([100_000, 100_000]);
  });
  it('última anotação de cada pessoa até um mês', () => {
    expect(latestWealth(months, 'A', '2026-05')).toEqual({ monthId: '2026-04', cents: 130_000 });
    expect(latestWealth(months, 'G', '2026-03')).toBeNull();
  });
  it('patrimônio aceita valores acima de 1 milhão (até 100 milhões)', () => {
    expect(parseMoney('2.500.000,00')).toBeNull();
    expect(parseMoney('2.500.000,00', MAX_WEALTH_CENTS)).toBe(250_000_000);
    expect(sanitizeMonth('2026-05', { wealth: { A: { cents: 250_000_000, at: '' } } })!.wealth!.A!.cents).toBe(250_000_000);
  });
  it('peneira aceita só A e G, valores válidos', () => {
    const m = sanitizeMonth('2026-05', { wealth: { A: { cents: 1234, at: '2026-05-01' }, G: { cents: -3 }, X: { cents: 9 } } });
    expect(m!.wealth).toEqual({ A: { cents: 1234, at: '2026-05-01' }, G: { cents: 0, at: '' } });
  });
});

describe('peneira de dados', () => {
  it('registro estragado não trava: vira zero ou some', () => {
    const m = sanitizeMonth('2026-05', {
      proportion: { A: 'x' },
      bills: { luz: { cents: -5, paidBy: 'Z' }, gas: { cents: 1.5 }, ok: { cents: 100, paidBy: 'A', comment: 3 } },
      oneOff: [null, { id: 'o', cents: 1e12 }],
      deposits: [{ id: 'd', person: 'A', kind: 'hack', cents: 10 }],
      history: [{ type: 'drop', at: 'x' }],
    });
    expect(m).not.toBeNull();
    expect(m!.proportion).toEqual({ A: 0.5, G: 0.5 });
    expect(m!.bills.luz).toEqual({ cents: 0, paidBy: null, comment: '' });
    expect(m!.bills.gas!.cents).toBe(0);
    expect(m!.bills.ok).toEqual({ cents: 100, paidBy: 'A', comment: '' });
    expect(m!.oneOff).toEqual([{ id: 'o', name: '', cents: 0, paidBy: null, comment: '' }]);
    expect(m!.deposits).toEqual([]);
    expect(m!.history).toEqual([]);
  });
  it('mês com endereço inválido é ignorado', () => {
    expect(sanitizeMonth('../x', {})).toBeNull();
  });
  it('ajustes vazios ganham valores seguros', () => {
    const s = sanitizeSettings('lixo');
    expect(s.bills).toEqual([]);
    expect(s.emergencyMonths).toBe(6);
  });
});

describe('código secreto', () => {
  it('limpa espaços e travessões colados no iPhone', () => {
    expect(normalizeCode(' ABCD—efgh – ijkl ')).toBe('abcd-efgh-ijkl');
  });
  it('gera um código longo e válido', () => {
    const code = generateCode();
    expect(code).toHaveLength(35);
    expect(isValidCode(code)).toBe(true);
  });
  it('recusa código curto ou com caracteres estranhos', () => {
    expect(isValidCode('curto')).toBe(false);
    expect(isValidCode('a'.repeat(30) + '/x')).toBe(false);
  });
});
