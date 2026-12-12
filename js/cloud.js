import { firebaseConfig } from './firebase-config.js';
import { applyUpdater, createWriteQueue } from './sync.js';

let auth;
let authSdk;
let firestoreSdk;
let reference;
let session;
let reportStatus;

export function isConfigured() {
  return Boolean(firebaseConfig.apiKey.trim());
}

export async function startCloud({ onUser, onState, onStatus }) {
  const [{ initializeApp }, authentication, firestore] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js'),
  ]);
  authSdk = authentication;
  firestoreSdk = firestore;
  const app = initializeApp(firebaseConfig);
  auth = authSdk.getAuth(app);
  const database = firestoreSdk.initializeFirestore(app, {
    localCache: firestoreSdk.persistentLocalCache({
      tabManager: firestoreSdk.persistentMultipleTabManager(),
    }),
  });
  reference = firestoreSdk.doc(database, 'payroll', 'main');
  reportStatus = onStatus;
  let unsubscribe;

  authSdk.onAuthStateChanged(auth, user => {
    unsubscribe?.();
    if (session) {
      clearTimeout(session.retry);
      session.queue.clear();
    }
    const current = user && { user, allowed: false, metadata: null, denied: false };
    if (current) current.queue = createWriteQueue({ run: updater => transact(current, updater) });
    session = current;
    onUser(user);
    if (!current) return;
    updateStatus(current);
    unsubscribe = firestoreSdk.onSnapshot(reference, { includeMetadataChanges: true }, snapshot => {
      if (session !== current || current.denied) return;
      current.metadata = snapshot.metadata;
      // Firestore's received-document cache can be shared across users.
      if (!snapshot.metadata.fromCache) current.allowed = true;
      updateStatus(current);
      if (!current.allowed) return;
      const state = snapshot.exists() ? snapshot.data().state : null;
      onState(state, { fromCache: snapshot.metadata.fromCache });
      if (!snapshot.metadata.fromCache) drain(current);
    }, error => handleError(current, error));
  }, () => onStatus('error'));

  window.addEventListener('offline', () => updateStatus(session));
  window.addEventListener('online', () => {
    updateStatus(session);
    drain(session);
  });
  authSdk.getRedirectResult(auth).catch(() => onStatus('error'));
}

function isOffline(current) {
  return !navigator.onLine || current.metadata?.fromCache === true;
}

export function isCloudOffline() {
  return !session?.allowed || isOffline(session) || Boolean(session.retry);
}

function updateStatus(current) {
  if (!current || session !== current || current.denied) return;
  const count = current.queue.size();
  if (count || isOffline(current)) reportStatus('offline', count);
  else if (!current.allowed || current.replacement || current.metadata?.hasPendingWrites) reportStatus('saving');
  else reportStatus('saved');
}

function handleError(current, error) {
  if (session !== current) return;
  if (error.code === 'permission-denied') {
    current.allowed = false;
    current.denied = true;
    clearTimeout(current.retry);
    current.queue.clear();
    reportStatus('denied');
  } else {
    reportStatus('error', current.queue.size());
  }
}

export async function signIn() {
  const provider = new authSdk.GoogleAuthProvider();
  try {
    await authSdk.signInWithPopup(auth, provider);
  } catch (error) {
    if (!['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(error.code)) throw error;
    await authSdk.signInWithRedirect(auth, provider);
  }
}

export async function signOut() {
  await authSdk.signOut(auth);
}

function documentData(current, state) {
  return { state, updatedAt: firestoreSdk.serverTimestamp(), updatedBy: current.user.email };
}

const unavailable = () => Object.assign(new Error('Cloud unavailable'), { code: 'unavailable' });

function checkSession(current) {
  if (session !== current || !current.allowed) throw new Error('Session changed');
}

async function transact(current, updater) {
  if (current.replacement) await current.replacement.catch(() => {});
  checkSession(current);
  if (isOffline(current)) throw unavailable();
  await firestoreSdk.runTransaction(reference.firestore, async transaction => {
    checkSession(current);
    const snapshot = await transaction.get(reference);
    checkSession(current);
    const latest = snapshot.exists() ? snapshot.data().state : null;
    transaction.set(reference, documentData(current, applyUpdater(latest, updater)));
  });
}

async function drain(current) {
  if (!current?.allowed || session !== current || isOffline(current) || current.draining || !current.queue.size()) return;
  clearTimeout(current.retry);
  current.retry = undefined;
  current.draining = true;
  let completed = false;
  try {
    await current.queue.drain();
    completed = true;
  } catch (error) {
    if (session !== current || !current.allowed) return;
    if (error.code === 'unavailable') {
      if (!isOffline(current)) current.retry = setTimeout(() => drain(current), 3000);
      updateStatus(current);
    } else {
      handleError(current, error);
    }
  } finally {
    current.draining = false;
    if (completed) {
      updateStatus(current);
      if (current.queue.size()) drain(current);
    }
  }
}

export async function updateCloud(updater) {
  const current = session;
  if (!current?.allowed) return false;
  const confirmation = current.queue.enqueue(updater);
  updateStatus(current);
  if (!current.retry) drain(current);
  const success = await confirmation;
  updateStatus(current);
  return success;
}

export async function replaceCloud(state, { onlyIfMissing = false } = {}) {
  const current = session;
  if (!current?.allowed) return false;
  if (isCloudOffline()) throw unavailable();
  try {
    if (current.queue.size()) await current.queue.drain();
    if (current.replacement) await current.replacement;
    checkSession(current);
    if (isCloudOffline()) throw unavailable();
    if (onlyIfMissing) {
      // Migration must not replace a document another device just created.
      current.replacement = firestoreSdk.runTransaction(reference.firestore, async transaction => {
        checkSession(current);
        const snapshot = await transaction.get(reference);
        checkSession(current);
        if (!snapshot.exists()) transaction.set(reference, documentData(current, state));
      });
    } else {
      current.replacement = firestoreSdk.setDoc(reference, documentData(current, state));
    }
    updateStatus(current);
    try {
      await current.replacement;
      return session === current && current.allowed;
    } finally {
      current.replacement = undefined;
      updateStatus(current);
    }
  } catch (error) {
    if (error.code === 'unavailable') throw error;
    handleError(current, error);
    return false;
  }
}
