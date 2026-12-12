import test from 'node:test';
import assert from 'node:assert/strict';
import { addEmployee, emptyState, setHours } from '../js/payroll.js';
import { applyUpdater, createWriteQueue, debounce, initialAction, isEmptyState } from '../js/sync.js';

const add = state => addEmployee(state, { name: 'Alex', hourlyWage: 10000 });

test('initial action prefers cloud, offers migration, or starts empty', () => {
  const localState = add(emptyState());
  assert.equal(initialAction({ cloudState: emptyState(), localState }), 'use-cloud');
  assert.equal(initialAction({ cloudState: null, localState }), 'offer-migrate');
  assert.equal(initialAction({ cloudState: null, localState: emptyState() }), 'start-empty');
  assert.equal(initialAction({ cloudState: null, localState: null }), 'start-empty');
  assert.equal(isEmptyState({ ...emptyState(), drafts: { '2026-12': {} } }), false);
  assert.equal(isEmptyState({ ...emptyState(), months: { '2026-12': {} } }), false);
});

test('updaters create missing state and preserve concurrent employee additions', () => {
  const first = applyUpdater(null, add);
  assert.equal(first.employees.length, 1);
  const latest = add(first);
  const id = first.employees[0].id;
  const updated = applyUpdater(latest, state => setHours(state, '2026-12', id, 1.5));
  assert.deepEqual(updated.employees, latest.employees);
  assert.equal(updated.drafts['2026-12'][id], 1.5);
});

test('debounce runs the latest call, flushes immediately, and cancels', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const pending = debounce((...args) => calls.push(args), 500);
  pending.call('old');
  mock.timers.tick(400);
  pending.call('new', 2);
  mock.timers.tick(499);
  assert.deepEqual(calls, []);
  mock.timers.tick(1);
  pending.call('flush');
  pending.flush();
  pending.call('cancel');
  pending.cancel();
  mock.timers.tick(500);
  assert.deepEqual(calls, [['new', 2], ['flush']]);
});

test('queue retries unavailable writes in order against the latest state', async () => {
  const first = add(emptyState());
  const id = first.employees[0].id;
  let latest = first;
  let available = false;
  const queue = createWriteQueue({
    async run(updater) {
      if (!available) throw Object.assign(new Error('Offline'), { code: 'unavailable' });
      latest = applyUpdater(latest, updater);
    },
  });
  const earlier = queue.enqueue(state => setHours(state, '2026-12', id, 1));
  const later = queue.enqueue(state => setHours(state, '2026-12', id, 2));
  await assert.rejects(queue.drain(), { code: 'unavailable' });
  assert.equal(queue.size(), 2);
  latest = add(latest);
  const other = latest.employees[1];
  available = true;
  await Promise.all([queue.drain(), queue.drain()]);
  assert.deepEqual(await Promise.all([earlier, later]), [true, true]);
  assert.equal(queue.size(), 0);
  assert.equal(latest.drafts['2026-12'][id], 2);
  assert.deepEqual(latest.employees[1], other);
});

test('permission denied clears the queue and settles every pending write', async () => {
  const queue = createWriteQueue({
    async run() {
      throw Object.assign(new Error('Denied'), { code: 'permission-denied' });
    },
  });
  const first = queue.enqueue(add);
  const second = queue.enqueue(add);
  await assert.rejects(queue.drain(), { code: 'permission-denied' });
  assert.equal(queue.size(), 0);
  assert.deepEqual(await Promise.all([first, second]), [false, false]);
});
