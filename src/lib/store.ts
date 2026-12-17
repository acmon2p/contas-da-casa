// Ligação com o banco (Firebase Firestore).
// Os dados ficam em households/<código>/meta/settings e households/<código>/months/<AAAA-MM>.
import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  persistentSingleTabManager,
  runTransaction,
  setDoc,
  type Firestore,
} from 'firebase/firestore';
import { firebaseConfig } from '../firebase-config';
import type { Month, Settings } from './model';
import { sanitizeMonth, sanitizeSettings } from './sanitize';

let app: FirebaseApp | null = null;
let db: Firestore | null = null;

function database(): Firestore {
  if (!db) {
    app = initializeApp(firebaseConfig);
    // Cache persistente: lançamentos feitos com sinal ruim ficam na fila, mesmo fechando o app.
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentSingleTabManager({}) }) });
  }
  return db;
}

export type OpenResult = { ok: true } | { ok: false; reason: 'not-found' | 'denied' | 'offline' | 'error' };

/** Só aceita o código se já existirem dados nele (código errado não abre um app vazio). */
export async function checkHousehold(code: string): Promise<OpenResult> {
  const ref = doc(database(), 'households', code, 'meta', 'settings');
  try {
    const snap = await getDocFromServer(ref);
    return snap.exists() ? { ok: true } : { ok: false, reason: 'not-found' };
  } catch (err) {
    const codeName = (err as { code?: string }).code ?? '';
    if (codeName === 'permission-denied') return { ok: false, reason: 'denied' };
    if (codeName === 'unavailable') {
      // Sem internet: aceita se o aparelho já tem os dados guardados.
      const cached = await getDoc(ref).catch(() => null);
      return cached?.exists() ? { ok: true } : { ok: false, reason: 'offline' };
    }
    return { ok: false, reason: 'error' };
  }
}

export function watchSettings(code: string, onData: (s: Settings) => void, onError: (e: Error) => void): () => void {
  return onSnapshot(
    doc(database(), 'households', code, 'meta', 'settings'),
    (snap) => onData(sanitizeSettings(snap.data())),
    onError,
  );
}

export function watchMonths(code: string, onData: (m: Month[]) => void, onError: (e: Error) => void): () => void {
  return onSnapshot(
    collection(database(), 'households', code, 'months'),
    (snap) => {
      const months: Month[] = [];
      snap.forEach((d) => {
        const m = sanitizeMonth(d.id, d.data());
        if (m) months.push(m);
      });
      months.sort((a, b) => a.id.localeCompare(b.id));
      onData(months);
    },
    onError,
  );
}

export async function saveSettings(code: string, settings: Settings): Promise<void> {
  await setDoc(doc(database(), 'households', code, 'meta', 'settings'), { ...settings, updatedAt: new Date().toISOString() });
}

/**
 * Muda um mês relendo o dado do banco antes de gravar,
 * porque o outro celular pode ter mudado alguma coisa nesse meio tempo.
 */
export async function updateMonth(code: string, id: string, change: (current: Month | null) => Month): Promise<void> {
  const ref = doc(database(), 'households', code, 'months', id);
  await runTransaction(database(), async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists() ? sanitizeMonth(id, snap.data()) : null;
    const next = change(current);
    tx.set(ref, { ...next, updatedAt: new Date().toISOString() });
  });
}
