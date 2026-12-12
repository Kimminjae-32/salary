import { emptyState } from './payroll.js';

export function isEmptyState(state) {
  return state.employees.length === 0
    && Object.keys(state.drafts).length === 0
    && Object.keys(state.months).length === 0;
}

export function initialAction({ cloudState, localState }) {
  if (cloudState !== null) return 'use-cloud';
  return localState && !isEmptyState(localState) ? 'offer-migrate' : 'start-empty';
}

export function applyUpdater(latest, updater) {
  return updater(latest ?? emptyState());
}

export function createWriteQueue({ run }) {
  const entries = [];
  let active;

  function clear() {
    for (const entry of entries.splice(0)) entry.resolve(false);
  }

  async function replay() {
    while (entries.length) {
      const entry = entries[0];
      try {
        await run(entry.updater);
      } catch (error) {
        if (error.code === 'permission-denied') clear();
        throw error;
      }
      if (entries[0] !== entry) return;
      entries.shift();
      entry.resolve(true);
    }
  }

  return {
    enqueue(updater) {
      return new Promise(resolve => entries.push({ updater, resolve }));
    },
    drain() {
      active ??= Promise.resolve().then(replay).finally(() => { active = undefined; });
      return active;
    },
    size: () => entries.length,
    clear,
  };
}

export function debounce(fn, ms) {
  let timer;
  let pending;

  function cancel() {
    clearTimeout(timer);
    pending = undefined;
  }

  function flush() {
    const args = pending;
    cancel();
    if (args) fn(...args);
  }

  return {
    call(...args) {
      cancel();
      pending = args;
      timer = setTimeout(flush, ms);
    },
    flush,
    cancel,
  };
}


export async function casUpdate({ read, write, updater, maxRetries = 5 }) {
  for (let retries = 0; ; retries += 1) {
    const latest = await read();
    try {
      return await write({ state: applyUpdater(latest.state, updater), version: latest.version + 1 });
    } catch (error) {
      if (error.status !== 409 || retries >= maxRetries) throw error;
    }
  }
}
