import test from 'node:test';
import assert from 'node:assert/strict';
import { loadState, saveState, storageKey } from '../js/storage.js';
import { addEmployee, emptyState } from '../js/payroll.js';

function fakeStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test('starts empty when nothing is saved', () => {
  const result = loadState(fakeStorage());
  assert.deepEqual(result, { state: emptyState(), recovered: false });
});

test('round-trips saved state', () => {
  const storage = fakeStorage();
  const state = addEmployee(emptyState(), { name: '홍길동', hourlyWage: 10320 });
  saveState(state, storage);
  assert.deepEqual(loadState(storage), { state, recovered: false });
});

test('preserves unreadable saved data under a backup key', () => {
  const storage = fakeStorage({ [storageKey]: '{broken' });
  const result = loadState(storage, () => '2026-12-12T00:00:00.000Z');
  assert.equal(result.recovered, true);
  assert.deepEqual(result.state, emptyState());
  assert.equal(storage.map.get(`${storageKey}-broken-2026-12-12T00:00:00.000Z`), '{broken');
});
