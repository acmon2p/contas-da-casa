// Código secreto: é o endereço dos dados no banco (households/<código>).

export const MIN_CODE_LENGTH = 24;
const CODE_RE = /^[a-z0-9-]+$/;

/** Limpa o que foi colado no iPhone: tira espaços e troca travessões por hífen. */
export function normalizeCode(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-');
}

export function isValidCode(code: string): boolean {
  return code.length >= MIN_CODE_LENGTH && code.length <= 128 && CODE_RE.test(code);
}

/** Gera um código aleatório: 4 grupos de 8 letras/números separados por hífen. */
export function generateCode(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = random(new Uint8Array(32));
  let out = '';
  for (let i = 0; i < 32; i++) {
    if (i > 0 && i % 8 === 0) out += '-';
    out += alphabet[bytes[i]! % alphabet.length];
  }
  return out;
}
