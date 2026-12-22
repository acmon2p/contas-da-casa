import { describe, expect, it } from 'vitest';
import { diffRecord } from '../src/lib/diff';

describe('gravar só o que mudou', () => {
  const base = {
    id: '2026-12',
    bills: { luz: { cents: 100, paidBy: 'A', comment: '' }, gas: { cents: 50, paidBy: null, comment: '' } },
    deposits: [{ id: 'd1', cents: 10 }],
    history: [{ at: '1', type: 'deposit' }],
    oneOff: [] as unknown[],
    settlement: null as unknown,
    updatedAt: 'x',
  };
  it('sem mudança, nada a gravar (updatedAt não conta)', () => {
    expect(diffRecord(base, { ...structuredClone(base), updatedAt: 'y' }, ['deposits', 'history'], ['updatedAt'])).toEqual([]);
  });
  it('mudar a luz grava só bills.luz.cents', () => {
    const after = structuredClone(base);
    after.bills.luz.cents = 300;
    expect(diffRecord(base, after)).toEqual([{ kind: 'set', path: ['bills', 'luz', 'cents'], value: 300 }]);
  });
  it('depósito novo e histórico novo são acrescentados, sem regravar a lista', () => {
    const after = structuredClone(base);
    after.deposits.push({ id: 'd2', cents: 20 });
    after.history.push({ at: '2', type: 'deposit' });
    expect(diffRecord(base, after, ['deposits', 'history'])).toEqual([
      { kind: 'append', path: ['deposits'], items: [{ id: 'd2', cents: 20 }] },
      { kind: 'append', path: ['history'], items: [{ at: '2', type: 'deposit' }] },
    ]);
  });
  it('tirar um depósito regrava a lista inteira', () => {
    const after = structuredClone(base);
    after.deposits = [];
    expect(diffRecord(base, after, ['deposits'])).toEqual([{ kind: 'set', path: ['deposits'], value: [] }]);
  });
  it('conta nova vira um campo novo; campo removido é apagado', () => {
    const after = structuredClone(base) as typeof base & { wealth?: unknown };
    (after.bills as Record<string, unknown>).agua = { cents: 70, paidBy: null, comment: '' };
    delete (after.bills as Record<string, unknown>).gas;
    expect(diffRecord(base, after)).toEqual([
      { kind: 'delete', path: ['bills', 'gas'] },
      { kind: 'set', path: ['bills', 'agua'], value: { cents: 70, paidBy: null, comment: '' } },
    ]);
  });
  it('acerto: null para objeto grava o objeto inteiro', () => {
    const after = structuredClone(base);
    after.settlement = { at: '2026-12-31', amountCents: 5, debtor: 'G' };
    expect(diffRecord(base, after)).toEqual([{ kind: 'set', path: ['settlement'], value: { at: '2026-12-31', amountCents: 5, debtor: 'G' } }]);
  });
});
