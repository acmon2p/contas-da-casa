// Compara o antes e o depois de um registro e lista só o que mudou.
// Assim cada celular grava apenas os pedaços que alterou: se você lança a luz e a Gabriela
// lança o gás (mesmo sem internet), as duas mudanças ficam. Se os dois mudam o mesmo valor,
// vale o último que chegar ao banco.

export type Change =
  | { kind: 'set'; path: string[]; value: unknown }
  | { kind: 'delete'; path: string[] }
  /** Acrescenta itens a uma lista sem regravar a lista inteira (depósitos, histórico). */
  | { kind: 'append'; path: string[]; items: unknown[] };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * @param appendable listas (no primeiro nível) em que itens novos são só acrescentados.
 *   Se algum item foi tirado ou mudado, a lista é regravada inteira.
 * @param ignore campos do primeiro nível que não entram na comparação (ex.: updatedAt).
 */
export function diffRecord(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  appendable: readonly string[] = [],
  ignore: readonly string[] = [],
): Change[] {
  const out: Change[] = [];
  const walk = (a: unknown, b: unknown, path: string[]) => {
    if (same(a, b)) return;
    if (isPlainObject(a) && isPlainObject(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (path.length === 0 && ignore.includes(key)) continue;
        if (!(key in b) || b[key] === undefined) {
          if (key in a && a[key] !== undefined) out.push({ kind: 'delete', path: [...path, key] });
          continue;
        }
        walk(a[key], b[key], [...path, key]);
      }
      return;
    }
    if (path.length === 1 && appendable.includes(path[0]!) && Array.isArray(a) && Array.isArray(b)) {
      const kept = b.slice(0, a.length);
      if (b.length > a.length && same(kept, a)) {
        out.push({ kind: 'append', path, items: b.slice(a.length) });
        return;
      }
    }
    out.push({ kind: 'set', path, value: b });
  };
  walk(before, after, []);
  return out;
}
