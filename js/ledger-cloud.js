import { loadSdk, onAuthChange } from './cloud.js';
import { DEFAULT_CATEGORIES, UNCATEGORIZED, importOps, mergePending, queueOp } from './ledger.js';
import { serverUrl } from './server-config.js';

const categories = 'ledger_categories';
const entries = 'ledger_entries';
const collectionNames = [categories, entries];
const rejectedMessage = '서버가 거절한 지출이 있습니다';
// Only a 400 that names invalid fields means the data itself is bad. PocketBase also
// answers 400 with no field errors when a create rule rejects the request.
const invalidData = failure => failure.status === 400
  && Object.keys(failure.response?.data ?? {}).length > 0;
const categoryData = category => ({
  ...category, hidden: category.id === UNCATEGORIZED ? false : category.hidden,
});

export function createLedgerStore({ client, storage, cacheKey, onChange, retryMs = 3000 }) {
  const cache = cacheKey + ':cache';
  const queue = cacheKey + ':pending';
  const records = Object.fromEntries(collectionNames.map(name => [name, client.collection(name)]));
  const browser = globalThis.window;
  let data = { categories: [], entries: [] };
  let pending = {};
  let online = false;
  let loaded = false;
  let error = null;
  let active = null;

  function read(key) {
    try {
      return JSON.parse(storage.getItem(key));
    } catch {
      return null;
    }
  }

  function persistCache() {
    try {
      storage.setItem(cache, JSON.stringify(data));
    } catch {
      // The local queue can still be sent if the cache is too large to save.
    }
  }

  function snapshot() {
    const baseCategories = data.categories.length ? data.categories : DEFAULT_CATEGORIES;
    return {
      categories: mergePending(baseCategories, pending, categories),
      entries: mergePending(data.entries, pending, entries),
      pendingCount: Object.keys(pending).length,
      online, loaded, error,
    };
  }

  function apply(operation) {
    const field = operation.collection === entries ? 'entries' : 'categories';
    data[field] = mergePending(data[field], [operation], operation.collection);
  }

  function publish(operation, run) {
    apply(operation);
    run.changesDuringRead?.push(operation);
    persistCache();
  }

  function retry(run) {
    if (active !== run || run.blocked || run.timer !== undefined) return;
    run.timer = setTimeout(recover, retryMs);
  }

  function failed(run, failure) {
    online = false;
    if ([400, 401, 403].includes(failure.status)) {
      run.blocked = true;
      error = '서버에 저장하지 못했습니다. 다시 로그인하면 이어서 올립니다';
    }
    if (!failure.status || failure.status >= 500) retry(run);
    onChange();
  }

  async function send({ collection, id, op, data: payload }, signal) {
    const api = records[collection];
    if (op === 'delete') {
      try {
        await api.delete(id, { signal });
      } catch (failure) {
        if (failure.status !== 404) throw failure;
      }
      return;
    }
    try {
      return await api.update(id, payload, { signal });
    } catch (failure) {
      if (failure.status !== 404 || signal.aborted) throw failure;
      return api.create({ ...payload, id }, { signal });
    }
  }

  async function flush(run) {
    try {
      let success = true;
      while (active === run && online) {
        const [key, operation] = Object.entries(pending)[0] ?? [];
        if (!operation) return success;
        try {
          const record = await send(operation, run.controller.signal);
          if (active !== run) return false;
          publish({ ...operation, data: record ?? operation.data }, run);
        } catch (failure) {
          if (active !== run) return false;
          if (!invalidData(failure)) {
            failed(run, failure);
            return false;
          }
          error = rejectedMessage;
          success = false;
        }
        if (pending[key] === operation) {
          const remaining = { ...pending };
          delete remaining[key];
          try {
            storage.setItem(queue, JSON.stringify(remaining));
            pending = remaining;
          } catch {
            // Keep the persisted operation available for a later retry.
            failed(run, {});
            return false;
          }
        }
        onChange();
      }
      return false;
    } finally {
      run.sending = null;
    }
  }

  function drain(run) {
    if (active !== run || !online || run.blocked) return Promise.resolve(false);
    if (!Object.keys(pending).length) return Promise.resolve(true);
    run.sending ??= Promise.resolve().then(() => flush(run));
    return run.sending;
  }

  function receive(run, collection, { action, record }) {
    if (active !== run || !['create', 'update', 'delete'].includes(action)) return;
    publish({ collection, id: record.id, op: action === 'delete' ? 'delete' : 'upsert', data: record }, run);
    onChange();
  }

  function subscribe(run) {
    const subscriptions = [
      ...collectionNames.map(name => [name, () => records[name].subscribe('*', event => receive(run, name, event))]),
      ['PB_CONNECT', () => client.realtime.subscribe('PB_CONNECT', () => {
        if (active !== run) return;
        if (run.reading) return;
        void recover();
      })],
    ];
    for (const [name, connect] of subscriptions) {
      if (active !== run || run.subscriptions.has(name)) continue;
      run.subscriptions.set(name, null);
      Promise.resolve().then(() => {
        if (active === run) return connect();
      }).then(unsubscribe => {
        if (active === run) run.subscriptions.set(name, unsubscribe);
        else if (unsubscribe) release(unsubscribe);
      }).catch(() => {
        run.subscriptions.delete(name);
        retry(run);
      });
    }
  }

  async function recover() {
    const run = active;
    if (!run || run.blocked || run.reading) return;
    clearTimeout(run.timer);
    run.timer = undefined;
    run.reading = true;
    run.changesDuringRead = [];
    try {
      const [serverCategories, serverEntries] = await Promise.all(collectionNames.map(name =>
        records[name].getFullList({ signal: run.controller.signal })));
      if (active !== run || run.blocked) return;
      data = { categories: serverCategories, entries: serverEntries };
      for (const operation of run.changesDuringRead) apply(operation);
      persistCache();
      loaded = online = true;
      onChange();
      subscribe(run);
      void drain(run);
    } catch (failure) {
      if (active === run) failed(run, failure);
    } finally {
      run.changesDuringRead = null;
      run.reading = false;
    }
  }

  function start() {
    if (active) return;
    active = { controller: new AbortController(), subscriptions: new Map() };
    const cached = read(cache);
    data = {
      categories: Array.isArray(cached?.categories) ? cached.categories : [],
      entries: Array.isArray(cached?.entries) ? cached.entries : [],
    };
    pending = read(queue) ?? {};
    loaded = Boolean(cached);
    error = null;
    browser?.addEventListener('online', recover);
    onChange();
    return recover();
  }

  function release(unsubscribe) {
    Promise.resolve().then(unsubscribe).catch(() => {});
  }

  function stop() {
    if (!active) return;
    const run = active;
    active = null;
    online = false;
    run.controller.abort();
    clearTimeout(run.timer);
    browser?.removeEventListener('online', recover);
    for (const unsubscribe of run.subscriptions.values()) {
      if (unsubscribe) release(unsubscribe);
    }
  }

  function clear() {
    stop();
    storage.removeItem(cache);
    storage.removeItem(queue);
    data = { categories: [], entries: [] };
    pending = {};
    loaded = false;
    error = null;
    onChange();
  }

  function enqueue(operations) {
    const updated = operations.reduce(queueOp, pending);
    storage.setItem(queue, JSON.stringify(updated));
    pending = updated;
    onChange();
  }

  function save(operation) {
    enqueue([operation]);
    if (active) void drain(active);
  }

  return {
    start, snapshot, stop, clear,
    saveEntry(entry) {
      save({ collection: entries, id: entry.id, op: 'upsert', data: { ...entry } });
    },
    deleteEntry(id) {
      save({ collection: entries, id, op: 'delete' });
    },
    saveCategory(category) {
      save({ collection: categories, id: category.id, op: 'upsert', data: categoryData(category) });
    },
    async replaceAll({ categories, entries }) {
      const run = active;
      if (!run || !online || browser?.navigator.onLine === false) return false;
      const operations = importOps(snapshot(), { categories: categories.map(categoryData), entries });
      enqueue(operations);
      return await drain(run) && active === run;
    },
  };
}

let ledger = null;
let unsubscribeAuth;

export function startLedger({ onChange }) {
  unsubscribeAuth?.();
  let session;
  unsubscribeAuth = onAuthChange(auth => {
    session = auth;
    const previous = ledger;
    previous?.stop();
    ledger = null;
    if (previous) onChange();
    if (!auth) return;
    void loadSdk().then(({ default: PocketBase, BaseAuthStore }) => {
      if (session !== auth) return;
      const authStore = new BaseAuthStore();
      authStore.save(auth.token, auth.record);
      const client = new PocketBase(serverUrl, authStore);
      client.autoCancellation(false);
      ledger = createLedgerStore({
        client, storage: localStorage, cacheKey: `ledger-pocketbase:${serverUrl}:${auth.id}`, onChange,
      });
      return ledger.start();
    }).catch(() => {});
  });
  const unsubscribe = unsubscribeAuth;
  unsubscribeAuth = () => {
    session = null;
    unsubscribe();
  };
}

export function currentLedger() {
  return ledger;
}

export function clearLedger() {
  ledger?.clear();
}
