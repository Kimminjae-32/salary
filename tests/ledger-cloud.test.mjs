import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createLedgerStore } from '../js/ledger-cloud.js';

const cacheKey = 'ledger-pocketbase:test:user';
const makeEntry = (id, amount = 1000) => ({
  id: String(id).padStart(15, '0'), date: '2026-12-13', amount, category: 'uncategorized00', memo: '',
});
const first = makeEntry(1);
const second = makeEntry(2);
const third = makeEntry(3);

function setup(t, entries = []) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const records = {
    ledger_entries: new Map(entries.map(entry => [entry.id, entry])),
    ledger_categories: new Map(),
  };
  const listeners = new Map();
  const subscribe = name => async (_, listener) => {
    listeners.set(name, listener);
    return () => listeners.delete(name);
  };
  const fake = {
    fail: () => {},
    emit: (name, event) => listeners.get(name)?.(event),
    records: records.ledger_entries,
  };
  const client = {
    collection(name) {
      const items = records[name];
      return {
        async getFullList() {
          fake.fail('list');
          return [...items.values()];
        },
        async update(id, data) {
          fake.fail('update', id);
          if (!items.has(id)) throw { status: 404 };
          items.set(id, data);
          return data;
        },
        async create(data) {
          fake.fail('create', data.id);
          assert.equal(items.has(data.id), false);
          items.set(data.id, data);
          fake.fail('afterCreate', data.id);
          return data;
        },
        async delete(id) {
          fake.fail('delete', id);
          if (!items.delete(id)) throw { status: 404 };
        },
        subscribe: subscribe(name),
      };
    },
    realtime: { subscribe: subscribe('PB_CONNECT') },
  };
  fake.makeStore = (onChange = () => {}) => {
    const store = createLedgerStore({ client, storage, cacheKey, onChange, retryMs: 5 });
    t.after(() => store.stop());
    return store;
  };
  fake.storage = storage;
  fake.retry = async () => {
    t.mock.timers.tick(5);
    await setImmediate();
  };
  return fake;
}

test('start shows cache before server', async t => {
  const fake = setup(t, [second]);
  fake.storage.setItem(cacheKey + ':cache', JSON.stringify({ entries: [first], categories: [] }));
  const changes = [];
  const store = fake.makeStore(() => changes.push(store.snapshot().entries));
  const started = store.start();
  assert.deepEqual(changes[0], [first]);
  await started;
  assert.deepEqual(store.snapshot().entries, [second]);
});

test('pending survives a new store on the same storage', async t => {
  const fake = setup(t);
  const store = fake.makeStore();
  await store.start();
  fake.fail = () => { throw {}; };
  store.saveEntry(first);
  await setImmediate();
  assert.equal(store.snapshot().pendingCount, 1);
  store.stop();
  const reopened = fake.makeStore();
  await reopened.start();
  assert.deepEqual(reopened.snapshot().entries, [first]);
  assert.equal(reopened.snapshot().pendingCount, 1);
  fake.fail = () => {};
  await fake.retry();
  assert.equal(reopened.snapshot().pendingCount, 0);
  assert.deepEqual([...fake.records.values()], [first]);
});

test('upsert retried after lost response creates one record', async t => {
  const fake = setup(t);
  const store = fake.makeStore();
  await store.start();
  fake.fail = method => { if (method === 'afterCreate') throw {}; };
  store.saveEntry(first);
  await setImmediate();
  assert.equal(store.snapshot().pendingCount, 1);
  await fake.retry();
  assert.deepEqual([...fake.records.values()], [first]);
  assert.equal(store.snapshot().pendingCount, 0);
});

test('delete of missing record succeeds', async t => {
  const store = setup(t).makeStore();
  await store.start();
  store.deleteEntry(first.id);
  await setImmediate();
  assert.equal(store.snapshot().pendingCount, 0);
});

test('400 drops only the rejected op', async t => {
  const fake = setup(t);
  const store = fake.makeStore();
  await store.start();
  fake.fail = (_, id) => {
    if (id === first.id) throw { status: 400, response: { data: { amount: { code: 'validation_max_number_constraint' } } } };
  };
  store.saveEntry(first);
  store.saveEntry(second);
  await setImmediate();
  assert.deepEqual([...fake.records.values()], [second]);
  assert.equal(store.snapshot().error, '서버가 거절한 지출이 있습니다');
  assert.equal(store.snapshot().pendingCount, 0);
});

test('400 without field errors keeps pending', async t => {
  // PocketBase also answers 400 when a create rule rejects the request (e.g. a revoked token).
  const fake = setup(t);
  const store = fake.makeStore();
  await store.start();
  fake.fail = () => { throw { status: 400, response: { data: {} } }; };
  store.saveEntry(first);
  await setImmediate();
  assert.equal(store.snapshot().pendingCount, 1);
  assert.equal(fake.records.size, 0);
});

test('401 keeps pending', async t => {
  const fake = setup(t);
  const store = fake.makeStore();
  await store.start();
  fake.fail = () => { throw { status: 401 }; };
  store.saveEntry(first);
  await setImmediate();
  assert.equal(store.snapshot().pendingCount, 1);
});

test('stop keeps pending, clear removes it', async t => {
  const fake = setup(t);
  const store = fake.makeStore();
  await store.start();
  fake.fail = () => { throw {}; };
  store.saveEntry(first);
  store.stop();
  assert.ok(fake.storage.getItem(cacheKey + ':pending'));
  store.clear();
  await setImmediate();
  assert.equal(fake.storage.getItem(cacheKey + ':cache'), null);
  assert.equal(fake.storage.getItem(cacheKey + ':pending'), null);
});

test('realtime update does not override pending edit', async t => {
  const fake = setup(t, [first]);
  const store = fake.makeStore();
  await store.start();
  fake.fail = () => { throw {}; };
  const edited = { ...first, amount: 2000 };
  store.saveEntry(edited);
  fake.emit('ledger_entries', { action: 'update', record: { ...first, amount: 3000 } });
  assert.deepEqual(store.snapshot().entries, [edited]);
});

test('empty categories fall back to defaults', async t => {
  const store = setup(t).makeStore();
  await store.start();
  assert.equal(store.snapshot().categories.length, 13);
});

test('replaceAll deletes entries missing from file', async t => {
  const fake = setup(t, [first, second, third]);
  const store = fake.makeStore();
  await store.start();
  const incoming = { categories: [], entries: [first] };
  assert.equal(await store.replaceAll(incoming), true);
  assert.deepEqual([...fake.records.values()], [first]);
  fake.fail = () => { throw {}; };
  store.saveEntry(second);
  await setImmediate();
  assert.equal(await store.replaceAll(incoming), false);
});
