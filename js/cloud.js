import { serverUrl } from './server-config.js';
import { deserialize, serialize } from './payroll.js';
import { casUpdate, createWriteQueue } from './sync.js';

const recordId = 'main0000000000a';
const sdkUrl = 'https://cdn.jsdelivr.net/npm/pocketbase@0.29.0/dist/pocketbase.es.mjs';
const retryDelay = 3000;
const unavailable = () => Object.assign(new Error('Cloud unavailable'), { code: 'unavailable' });
let account;
let session;
let callbacks;
let sdk;
let auth = null;
const authListeners = new Set();

export function loadSdk() {
  return sdk ??= import(sdkUrl);
}

export function onAuthChange(listener) {
  authListeners.add(listener);
  listener(auth);
  return () => authListeners.delete(listener);
}

function publishAuth(value) {
  auth = value;
  for (const listener of authListeners) listener(value);
}

export function isConfigured() {
  return Boolean(serverUrl.trim());
}

export async function startCloud(handlers) {
  callbacks = handlers;
  const { default: PocketBase, BaseAuthStore } = await loadSdk();
  account = new PocketBase(serverUrl);
  account.authStore.onChange((token, record) => {
    if (session && session.id === record?.id && session.token === token) return;
    const previous = session;
    session = null;
    if (previous) {
      previous.queue.clear();
      clearTimeout(previous.retry);
      clearTimeout(previous.expiry);
      previous.controller.abort();
      previous.client.realtime.unsubscribe().catch(() => {});
      removeCache(previous);
    }
    if (!record || !account.authStore.isValid) {
      if (token) return account.authStore.clear();
      if (auth) publishAuth(null);
      callbacks.onUser(null);
      callbacks.onStatus('signed-out');
      return;
    }

    const authStore = new BaseAuthStore();
    authStore.save(token, record);
    const client = new PocketBase(serverUrl, authStore);
    client.autoCancellation(false);
    const current = {
      id: record.id, token, client, records: client.collection('payroll'),
      cacheKey: `salary-pocketbase:${serverUrl}:${record.id}`,
      version: -1, connected: false, ready: false, controller: new AbortController(),
    };
    current.queue = createWriteQueue({ run: updater => transact(current, updater) });
    session = current;
    publishAuth({ id: record.id, token, record });
    callbacks.onUser({ email: record.email });
    try {
      const cached = JSON.parse(localStorage.getItem(current.cacheKey));
      if (cached && Number.isSafeInteger(cached.version) && cached.version >= 0) {
        const state = deserialize(serialize(cached.state));
        current.version = cached.version;
        current.ready = true;
        callbacks.onState(state, { fromCache: true, version: cached.version });
      }
    } catch {
      // A missing or unreadable cache can be replaced by the next server response.
    }
    checkExpiry(current);
    recover(current);
  }, true);

  window.addEventListener('online', () => recover(session));
  window.addEventListener('offline', () => markOffline(session));
}

function checkExpiry(current) {
  if (session !== current) return;
  if (!current.client.authStore.isValid) {
    account.authStore.clear();
    return;
  }
  current.expiry = setTimeout(() => checkExpiry(current), 3000);
}

export async function signIn(identity, password) {
  try {
    await account.collection('users').authWithPassword(identity, password);
  } catch (error) {
    throw new Error(error.status
      ? '아이디와 비밀번호를 확인한 뒤 다시 시도하세요.'
      : '서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요.');
  }
}

export async function signOut() {
  account.authStore.clear();
}

function removeCache(current) {
  try {
    localStorage.removeItem(current.cacheKey);
  } catch {
    // Storage may be unavailable.
  }
}

function publish(current, record) {
  if (session !== current || record.version < current.version) return;
  current.version = record.version;
  current.ready = true;
  try {
    localStorage.setItem(current.cacheKey, JSON.stringify({ state: record.state, version: record.version }));
  } catch {
    // Synchronization can continue without a local cache.
  }
  callbacks.onState(record.state, { fromCache: false, version: record.version });
}

export function isCloudOffline() {
  return !session?.connected || !navigator.onLine;
}

function status(current) {
  if (!current || session !== current) return;
  const count = current.queue.size();
  if (!current.connected || !navigator.onLine) callbacks.onStatus('offline', count);
  else if (count || current.replacement) callbacks.onStatus('saving');
  else callbacks.onStatus('saved');
}

function checkSession(current) {
  if (session !== current) throw new Error('Session changed');
  if (!current.client.authStore.isValid) {
    account.authStore.clear();
    throw new Error('Session expired');
  }
  if (!navigator.onLine) throw unavailable();
}

async function request(current, run) {
  checkSession(current);
  try {
    const signal = AbortSignal.any([current.controller.signal, AbortSignal.timeout(5000)]);
    return await run(signal);
  } catch (error) {
    if (!error.status || error.status >= 500) throw unavailable();
    if (session === current && [401, 403, 404].includes(error.status)) {
      if (error.status === 404) {
        // PocketBase also returns 404 when a record rule rejects an invalid token.
        try {
          await current.client.collection('users').authRefresh();
          // A valid token with a missing record is a separate server error.
        } catch (authError) {
          if (!authError.status || authError.status >= 500) throw unavailable();
          if (session === current) account.authStore.clear();
        }
      } else {
        account.authStore.clear();
      }
    }
    throw error;
  }
}

const read = current => request(current, signal => current.records.getOne(recordId, { signal }));
const write = (current, data) => request(current, signal => current.records.update(recordId, data, { signal }));

function markOffline(current) {
  if (!current || session !== current) return;
  current.connected = false;
  status(current);
  current.retry ??= setTimeout(() => recover(current), retryDelay);
}

async function recover(current) {
  if (!current || session !== current || current.recovering) return;
  clearTimeout(current.retry);
  current.retry = undefined;
  current.recovering = true;
  try {
    const latest = await read(current);
    if (session !== current) return;
    current.connected = true;
    publish(current, latest);
    if (!current.subscribing && !current.client.realtime.isConnected) connectRealtime(current);
    status(current);
    drain(current);
  } catch (error) {
    if (session !== current) return;
    if (error.code !== 'unavailable') callbacks.onStatus('error');
    else markOffline(current);
  } finally {
    current.recovering = false;
  }
}

async function connectRealtime(current) {
  current.subscribing = true;
  const realtime = current.client.realtime;
  try {
    realtime.onDisconnect = undefined;
    await realtime.unsubscribe();
    if (session !== current) return;
    realtime.onDisconnect = () => markOffline(current);
    await Promise.all([
      realtime.subscribe('PB_CONNECT', () => recover(current)),
      current.records.subscribe(recordId, event => {
        if (event.action === 'update') publish(current, event.record);
      }),
    ]);
  } catch {
    markOffline(current);
  } finally {
    current.subscribing = false;
  }
}

async function transact(current, updater) {
  if (current.replacement) await current.replacement.catch(() => {});
  const record = await casUpdate({
    read: () => read(current),
    write: data => write(current, data),
    updater,
  });
  publish(current, record);
}

async function drain(current) {
  if (!current || session !== current || !current.connected || current.draining || !current.queue.size()) return;
  current.draining = true;
  try {
    await current.queue.drain();
  } catch (error) {
    if (session !== current) return;
    if (error.code === 'unavailable') markOffline(current);
    else {
      current.queue.clear();
      callbacks.onStatus('error');
      return;
    }
  } finally {
    current.draining = false;
  }
  status(current);
  if (current.connected && current.queue.size()) drain(current);
}

export async function updateCloud(updater) {
  const current = session;
  if (!current?.ready) return false;
  const confirmation = current.queue.enqueue(updater);
  status(current);
  drain(current);
  return confirmation;
}

export async function replaceCloud(state, { onlyIfMissing = false } = {}) {
  const current = session;
  if (!current?.ready) return false;
  if (isCloudOffline()) throw unavailable();
  if (current.queue.size()) await current.queue.drain();
  if (current.replacement) await current.replacement;
  checkSession(current);
  current.replacement = (async () => {
    if (onlyIfMissing) {
      const latest = await read(current);
      if (latest.version !== 0) {
        publish(current, latest);
        return false;
      }
    }
    const record = await write(current, onlyIfMissing ? { state, version: 1 } : { state, force: true });
    publish(current, record);
    return session === current;
  })();
  status(current);
  try {
    return await current.replacement;
  } catch (error) {
    if (error.code === 'unavailable') {
      markOffline(current);
      throw error;
    }
    return false;
  } finally {
    current.replacement = undefined;
    status(current);
  }
}
