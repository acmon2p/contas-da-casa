// Dados INVENTADOS para a página de teste. Nada aqui é real.
import { addMonths, currentMonthId, lastDayOfMonth, proportionFromIncome, summarizeMonth } from './lib/calc';
import type { Month, Settings } from './lib/model';

export function demoData(): { settings: Settings; months: Month[] } {
  const people = {
    A: { grossSalary: 1_200_000, netFactor: 0.7, salariesPerYear: 13.3333, profitSharing: 2_400_000, profitSharingNetFactor: 0.8 },
    G: { grossSalary: 650_000, netFactor: 0.82, salariesPerYear: 13.3333, profitSharing: 0, profitSharingNetFactor: 0.8 },
  };
  const now = currentMonthId();
  const first = addMonths(now, -9);
  const settings: Settings = {
    names: { A: 'Alex', G: 'Gil' },
    bills: [
      { id: 'aluguel', name: 'Aluguel', active: true },
      { id: 'cartao', name: 'Cartão do casal', active: true },
      { id: 'luz', name: 'Luz', active: true },
      { id: 'gas', name: 'Gás', active: true },
      { id: 'internet', name: 'Internet', active: true },
    ],
    budget: [
      { id: 'investimentos', name: 'Investimentos', basisPoints: 2500 },
      { id: 'custos', name: 'Custos fixos', basisPoints: 3000 },
      { id: 'conforto', name: 'Conforto', basisPoints: 1500 },
      { id: 'metas', name: 'Metas', basisPoints: 1500 },
      { id: 'prazeres', name: 'Prazeres', basisPoints: 1500 },
      { id: 'conhecimento', name: 'Conhecimento', basisPoints: 0 },
    ],
    incomeHistory: [{ from: first, people }],
    emergencyMonths: 6,
    goals: [
      { id: 'g1', fiscalYear: Number(now.slice(0, 4)) - (Number(now.slice(5)) < 3 ? 1 : 0), name: 'Viagem de férias', cents: 1_200_000, spent: true },
      { id: 'g2', fiscalYear: Number(now.slice(0, 4)) - (Number(now.slice(5)) < 3 ? 1 : 0), name: 'Móveis da sala', cents: 900_000, spent: false },
    ],
    updatedAt: '',
  };
  const proportion = proportionFromIncome(people);
  const months: Month[] = [];
  for (let i = 0; i < 10; i++) {
    const id = addMonths(first, i);
    const last = i === 9;
    const wobble = (n: number) => Math.round(n * (1 + ((i * 37) % 11) / 100));
    const m: Month = {
      id,
      proportion,
      bills: {
        aluguel: { cents: 420_000 + i * 1_500, paidBy: 'A', comment: '' },
        cartao: { cents: wobble(260_000 + ((i * 53_000) % 120_000)), paidBy: 'A', comment: i === 7 ? 'Inclui presente de aniversário' : '' },
        luz: { cents: wobble(28_000 + ((i * 7_000) % 20_000)), paidBy: last ? null : 'G', comment: '' },
        gas: { cents: wobble(12_000), paidBy: 'G', comment: '' },
        internet: { cents: 9_990, paidBy: 'A', comment: '' },
      },
      oneOff: i === 6 ? [{ id: 'o1', name: 'Conserto do chuveiro', cents: 35_000, paidBy: 'G', comment: '' }] : [],
      deposits: last
        ? [{ id: `d${i}`, person: 'A', kind: 'investment', cents: 190_000, lump: false, comment: '', at: `${id}-05` }]
        : [
            { id: `da${i}`, person: 'A', kind: 'investment', cents: 190_000, lump: false, comment: '', at: `${id}-05` },
            { id: `dg${i}`, person: 'G', kind: 'investment', cents: 110_000, lump: false, comment: '', at: `${id}-06` },
          ],
      settlement: null,
      history: [],
      updatedAt: '',
    };
    if (i < 8) {
      const s = summarizeMonth(m, settings);
      m.settlement = { at: lastDayOfMonth(id), amountCents: s.amountCents, debtor: s.debtor };
      m.history.push({ at: lastDayOfMonth(id), type: 'settled', detail: 'Acerto feito' });
    }
    months.push(m);
  }
  return { settings, months };
}
