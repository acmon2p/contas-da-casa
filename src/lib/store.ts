// Ligação com o banco (Firebase Firestore).
// Os dados ficam em households/<código>/meta/settings e households/<código>/months/<AAAA-MM>.
import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocFromServer,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  persistentSingleTabManager,
  setDoc,
  updateDoc,
  arrayUnion,
  deleteField,
  FieldPath,
  type DocumentReference,
  type Firestore,
} from 'firebase/firestore';
import { firebaseConfig } from '../firebase-config';
import type { Month, Settings } from './model';
import type { DataSource, SyncState } from './source';
import { diffRecord } from './diff';
import { sanitizeMonth, sanitizeSettings } from './sanitize';

let app: FirebaseApp | null = null;
let db: Firestore | null = null;

function database(): Firestore {
  if (!db) {
    app = initializeApp(firebaseConfig);
    // Cache persistente: lançamentos feitos com sinal ruim ficam na fila, mesmo fechando o app.
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentSingleTabManager({}) }) });
    // Só nos testes automáticos: usa um banco de mentira no computador, nunca o de verdade.
    const emulator = import.meta.env.VITE_EMULATOR as string | undefined;
    if (emulator) connectFirestoreEmulator(db, emulator.split(':')[0]!, Number(emulator.split(':')[1]));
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

/** Grava só o que mudou. Não espera o banco responder: sem internet, fica na fila do aparelho. */
function writeChanges(ref: DocumentReference, before: Record<string, unknown> | null, after: Record<string, unknown>, appendable: readonly string[]): Promise<void> | null {
  const stamp = new Date().toISOString();
  if (!before) return setDoc(ref, { ...after, updatedAt: stamp }, { merge: true });
  const changes = diffRecord(before, after, appendable, ['updatedAt']);
  if (!changes.length) return null;
  const pairs: unknown[] = [];
  for (const c of changes) {
    pairs.push(new FieldPath(...c.path));
    pairs.push(c.kind === 'set' ? c.value : c.kind === 'delete' ? deleteField() : arrayUnion(...c.items));
  }
  pairs.push('updatedAt', stamp);
  const [first, value, ...rest] = pairs as [FieldPath, unknown, ...unknown[]];
  return updateDoc(ref, first, value, ...rest);
}

/** Fonte de dados no Firestore para um código. */
export function firestoreSource(code: string): DataSource {
  const settingsRef = () => doc(database(), 'households', code, 'meta', 'settings');
  const monthsRef = () => collection(database(), 'households', code, 'months');
  // Última versão conhecida no aparelho (já com as mudanças ainda não enviadas).
  let lastSettings: Settings | null = null;
  let settingsExists = false;
  const lastMonths = new Map<string, Month>();

  // Fila de envio: quantas gravações ainda não chegaram ao banco.
  let queued = 0;
  let pendingDocs = { settings: false, months: 0 };
  let known = { settings: false, months: false };
  let lastError: Error | null = null;
  const syncListeners = new Set<(s: SyncState) => void>();
  // Quantas mudanças estão na fila, guardado no aparelho para continuar certo depois de fechar o app.
  const QUEUE_KEY = 'contas-fila';
  const saved = () => Number(localStorage.getItem(QUEUE_KEY) ?? 0) || 0;
  const emitSync = () => {
    const docs = (pendingDocs.settings ? 1 : 0) + pendingDocs.months;
    const ready = known.settings && known.months;
    if (ready && queued === 0 && docs === 0) localStorage.removeItem(QUEUE_KEY);
    const pending = !ready || docs > 0 ? Math.max(queued, docs, saved()) : queued;
    const state: SyncState = { pending, error: lastError };
    syncListeners.forEach((l) => l(state));
  };
  const track = (p: Promise<void> | null) => {
    if (!p) return;
    queued++;
    localStorage.setItem(QUEUE_KEY, String(Math.max(saved() + 1, queued)));
    emitSync();
    p.then(
      () => {
        queued--;
        emitSync();
      },
      (err: Error) => {
        queued--;
        lastError = err;
        emitSync();
      },
    );
  };

  return {
    watchSettings(onData, onError) {
      return onSnapshot(
        settingsRef(),
        (snap) => {
          lastSettings = sanitizeSettings(snap.data());
          settingsExists = snap.exists();
          onData(structuredClone(lastSettings));
        },
        onError,
      );
    },
    watchMonths(onData, onError) {
      return onSnapshot(
        monthsRef(),
        (snap) => {
          const months: Month[] = [];
          lastMonths.clear();
          snap.forEach((d) => {
            const m = sanitizeMonth(d.id, d.data());
            if (m) {
              months.push(m);
              lastMonths.set(m.id, structuredClone(m));
            }
          });
          months.sort((a, b) => a.id.localeCompare(b.id));
          onData(months);
        },
        onError,
      );
    },
    watchSync(onState) {
      syncListeners.add(onState);
      // Contagem que sobrevive a fechar o app: registros com mudanças ainda não enviadas.
      const stopMonths = onSnapshot(monthsRef(), { includeMetadataChanges: true }, (snap) => {
        pendingDocs.months = snap.docs.filter((d) => d.metadata.hasPendingWrites).length;
        known.months = true;
        emitSync();
      }, () => undefined);
      const stopSettings = onSnapshot(settingsRef(), { includeMetadataChanges: true }, (snap) => {
        pendingDocs.settings = snap.metadata.hasPendingWrites;
        known.settings = true;
        emitSync();
      }, () => undefined);
      queueMicrotask(emitSync);
      return () => {
        syncListeners.delete(onState);
        stopMonths();
        stopSettings();
      };
    },
    async saveSettings(change) {
      const before = lastSettings ? structuredClone(lastSettings) : sanitizeSettings(undefined);
      const after = change(structuredClone(before));
      track(writeChanges(settingsRef(), settingsExists ? (before as unknown as Record<string, unknown>) : null, after as unknown as Record<string, unknown>, []));
    },
    async updateMonth(id, change) {
      const ref = doc(database(), 'households', code, 'months', id);
      const before = lastMonths.get(id) ?? null;
      const after = change(before ? structuredClone(before) : null);
      track(writeChanges(ref, before as unknown as Record<string, unknown> | null, after as unknown as Record<string, unknown>, ['deposits', 'history']));
    },
  };
}

/** Primeira importação: grava os ajustes e os meses de uma vez. */
export async function writeInitialData(code: string, settings: Settings, months: Month[]): Promise<void> {
  await setDoc(doc(database(), 'households', code, 'meta', 'settings'), settings);
  for (const m of months) await setDoc(doc(database(), 'households', code, 'months', m.id), m);
}
