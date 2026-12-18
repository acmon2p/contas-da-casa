// De onde vêm os dados: o banco de verdade ou uma memória com dados inventados (página de teste).
import type { Month, Settings } from './model';

export interface DataSource {
  watchSettings(onData: (s: Settings) => void, onError: (e: Error) => void): () => void;
  watchMonths(onData: (m: Month[]) => void, onError: (e: Error) => void): () => void;
  saveSettings(change: (current: Settings) => Settings): Promise<void>;
  updateMonth(id: string, change: (current: Month | null) => Month): Promise<void>;
}

/** Fonte em memória, usada na página de teste. Nada sai do aparelho. */
export function memorySource(initialSettings: Settings, initialMonths: Month[]): DataSource {
  let settings = structuredClone(initialSettings);
  const months = new Map(initialMonths.map((m) => [m.id, structuredClone(m)]));
  const settingsListeners = new Set<(s: Settings) => void>();
  const monthListeners = new Set<(m: Month[]) => void>();
  const sorted = () => [...months.values()].sort((a, b) => a.id.localeCompare(b.id)).map((m) => structuredClone(m));
  const emit = () => {
    settingsListeners.forEach((l) => l(structuredClone(settings)));
    const list = sorted();
    monthListeners.forEach((l) => l(list));
  };
  return {
    watchSettings(onData) {
      settingsListeners.add(onData);
      queueMicrotask(() => onData(structuredClone(settings)));
      return () => settingsListeners.delete(onData);
    },
    watchMonths(onData) {
      monthListeners.add(onData);
      queueMicrotask(() => onData(sorted()));
      return () => monthListeners.delete(onData);
    },
    async saveSettings(change) {
      settings = { ...change(structuredClone(settings)), updatedAt: new Date().toISOString() };
      emit();
    },
    async updateMonth(id, change) {
      const current = months.get(id);
      months.set(id, { ...change(current ? structuredClone(current) : null), updatedAt: new Date().toISOString() });
      emit();
    },
  };
}
