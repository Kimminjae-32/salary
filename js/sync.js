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
