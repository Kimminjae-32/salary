import { emptyState, serialize, deserialize } from './payroll.js';

const key = 'salary-app-v1';

export function loadState() {
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? emptyState() : deserialize(saved);
  } catch {
    return emptyState();
  }
}

export function saveState(state) {
  localStorage.setItem(key, serialize(state));
}
