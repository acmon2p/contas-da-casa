// Face ID como trava a mais ao abrir o app. Funciona só neste aparelho:
// o código secreto continua sendo a chave dos dados.
const KEY = 'contas-faceid';

function b64(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
function fromB64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export async function faceIdAvailable(): Promise<boolean> {
  try {
    return !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

export function faceIdEnabled(): boolean {
  return !!localStorage.getItem(KEY);
}

export async function enableFaceId(): Promise<boolean> {
  try {
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: random(32),
        rp: { name: 'Contas da Casa', id: location.hostname },
        user: { id: random(16), name: 'contas-da-casa', displayName: 'Contas da Casa' },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
    if (!cred) return false;
    localStorage.setItem(KEY, b64(cred.rawId));
    return true;
  } catch {
    return false;
  }
}

export function disableFaceId(): void {
  localStorage.removeItem(KEY);
}

// Só um pedido de Face ID por vez: um novo cancela o anterior (que pode ter ficado parado).
let pending: AbortController | null = null;

export async function verifyFaceId(): Promise<boolean> {
  const id = localStorage.getItem(KEY);
  if (!id) return true;
  pending?.abort();
  const ctrl = new AbortController();
  pending = ctrl;
  try {
    const result = await navigator.credentials.get({
      signal: ctrl.signal,
      publicKey: {
        challenge: random(32),
        rpId: location.hostname,
        allowCredentials: [{ type: 'public-key', id: fromB64(id) }],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    return !!result;
  } catch {
    return false;
  }
}
