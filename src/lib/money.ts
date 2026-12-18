// Dinheiro é sempre guardado em centavos (número inteiro).

/** Maior valor aceito em um campo: R$ 1.000.000,00. Serve para pegar erro de digitação. */
export const MAX_CENTS = 100_000_000;
/** Maior patrimônio aceito: R$ 100.000.000,00 (o patrimônio cresce muito mais que uma conta). */
export const MAX_WEALTH_CENTS = 10_000_000_000;

/**
 * Converte o que a pessoa digitou em centavos.
 * Aceita "1.500" (mil e quinhentos), "1.500,90", "25,9", "20+25,90", "R$ 10".
 * Devolve null se o texto não for um valor válido.
 */
export function parseMoney(input: string, max: number = MAX_CENTS): number | null {
  const text = input.replace(/R\$/gi, '').replace(/\s+/g, '');
  if (text === '') return null;
  const parts = text.split('+');
  let total = 0;
  for (const part of parts) {
    if (part === '') return null;
    const cents = parseSingle(part);
    if (cents === null) return null;
    total += cents;
  }
  if (total > max) return null;
  return total;
}

function parseSingle(part: string): number | null {
  // Formato brasileiro: ponto separa milhar, vírgula separa centavos.
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(part)) return null;
  const [intPart = '0', decPart = ''] = part.replace(/\./g, '').split(',');
  const reais = Number(intPart);
  const centavos = Number(decPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(reais)) return null;
  return reais * 100 + centavos;
}

const formatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** 123456 -> "R$ 1.234,56" */
export function formatMoney(cents: number): string {
  return formatter.format(cents / 100).replace(/\u00a0/g, ' ');
}

/** Converte um número em reais (vindo da planilha) em centavos, arredondando. */
export function reaisToCents(reais: number): number {
  return Math.round(reais * 100);
}
