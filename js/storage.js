import { emptyState, serialize, deserialize } from './payroll.js';

export const storageKey = 'salary-app-v1';

// Returns { state, recovered }. When saved data cannot be read, the raw text is
// copied to a separate key so the next save cannot destroy it.
export function loadState(storage = globalThis.localStorage, now = () => new Date().toISOString()) {
  let saved = null;
  try {
    saved = storage.getItem(storageKey);
    if (saved === null) return { state: emptyState(), recovered: false };
    return { state: deserialize(saved), recovered: false };
  } catch {
    if (saved !== null) {
      try {
        storage.setItem(`${storageKey}-broken-${now()}`, saved);
      } catch {
        // Storage full or blocked: the original stays under storageKey until the next save.
      }
    }
    return { state: emptyState(), recovered: saved !== null };
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  storage.setItem(storageKey, serialize(state));
}
