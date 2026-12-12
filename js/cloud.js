import { firebaseConfig } from './firebase-config.js';
import { applyUpdater } from './sync.js';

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
    session = user && {
      user, allowed: false, lastState: null, metadata: null,
      writes: 0, tail: Promise.resolve(), denied: false,
    };
    onUser(user);
    if (!session) return;
    const current = session;
    updateStatus(current);
    unsubscribe = firestoreSdk.onSnapshot(reference, { includeMetadataChanges: true }, snapshot => {
      if (session !== current || current.denied) return;
      current.metadata = snapshot.metadata;
      updateStatus(current);
      // Firestore's received-document cache can be shared across users.
      if (!snapshot.metadata.fromCache) current.allowed = true;
      if (!current.allowed) return;
      current.lastState = snapshot.exists() ? snapshot.data().state : null;
      onState(current.lastState, { fromCache: snapshot.metadata.fromCache });
    }, error => handleError(current, error));
  }, () => onStatus('error'));

  window.addEventListener('offline', () => updateStatus(session));
  window.addEventListener('online', () => updateStatus(session));
  authSdk.getRedirectResult(auth).catch(() => onStatus('error'));
}

function isOffline(current) {
  return !navigator.onLine || current.metadata?.fromCache === true;
}

function updateStatus(current) {
  if (!current || session !== current || current.denied) return;
  if (isOffline(current)) reportStatus('offline');
  else if (!current.allowed || current.writes || current.metadata?.hasPendingWrites) reportStatus('saving');
  else reportStatus('saved');
}

function handleError(current, error) {
  if (session !== current) return;
  if (error.code === 'permission-denied') {
    current.allowed = false;
    current.denied = true;
    reportStatus('denied');
  } else {
    reportStatus('error');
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

async function write(operation) {
  const current = session;
  if (!current?.allowed) return false;
  current.writes += 1;
  updateStatus(current);
  let confirmation;
  const launch = current.tail.then(async () => {
    if (session !== current || !current.allowed) return;
    await operation(current, pending => { confirmation = pending; });
  });
  current.tail = launch.catch(() => {});
  let failure;
  try {
    await launch;
    if (confirmation) await confirmation;
    return session === current && current.allowed;
  } catch (error) {
    failure = error;
    return false;
  } finally {
    current.writes -= 1;
    if (failure) handleError(current, failure);
    else updateStatus(current);
  }
}

export function updateCloud(updater) {
  return write(async (current, confirm) => {
    const queueOffline = () => {
      const next = applyUpdater(current.lastState, updater);
      confirm(firestoreSdk.setDoc(reference, documentData(current, next)));
      current.lastState = next;
    };
    if (isOffline(current)) {
      queueOffline();
      return;
    }
    try {
      await firestoreSdk.runTransaction(reference.firestore, async transaction => {
        if (session !== current || !current.allowed) throw new Error('Session changed');
        const snapshot = await transaction.get(reference);
        if (session !== current || !current.allowed) throw new Error('Session changed');
        const latest = snapshot.exists() ? snapshot.data().state : null;
        transaction.set(reference, documentData(current, applyUpdater(latest, updater)));
      });
    } catch (error) {
      if (session !== current || !current.allowed || (error.code !== 'unavailable' && !isOffline(current))) throw error;
      if (error.code === 'permission-denied') throw error;
      queueOffline();
    }
  });
}

export function replaceCloud(state, { onlyIfMissing = false } = {}) {
  return write(async (current, confirm) => {
    if (onlyIfMissing) {
      // Migration must not replace a document another device just created.
      await firestoreSdk.runTransaction(reference.firestore, async transaction => {
        if (session !== current || !current.allowed) throw new Error('Session changed');
        const snapshot = await transaction.get(reference);
        if (session !== current || !current.allowed) throw new Error('Session changed');
        if (!snapshot.exists()) transaction.set(reference, documentData(current, state));
      });
      return;
    }
    confirm(firestoreSdk.setDoc(reference, documentData(current, state)));
    current.lastState = state;
  });
}
