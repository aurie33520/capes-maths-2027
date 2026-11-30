import { store } from './store.js';
import { mergeStates, stableStringify } from './state-merge.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './sync-config.js';

// ------------------------------------------------------------------
// Synchronisation Supabase (connexion Google) — fetch pur, aucune bibliothèque.
// Principe : une ligne par utilisateur dans public.user_state ; à chaque synchro on
// FUSIONNE l'état local et l'état distant (cf. state-merge.js), puis on enregistre le résultat.
// L'application reste 100 % utilisable hors-ligne : la synchro reprend au retour du réseau.
// ------------------------------------------------------------------

const SESSION_KEY = 'capes_maths_2027_supabase_session';
const META_KEY = 'capes_maths_2027_sync_meta';
const DEBOUNCE_MS = 4000;

const BASE = String(SUPABASE_URL).replace(/\/+$/, '');

function readJSON(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

let status = { state: 'idle', error: null, lastSyncAt: (readJSON(META_KEY) || {}).lastSyncAt || null };
const statusListeners = new Set();

function setStatus(patch) {
  status = { ...status, ...patch };
  statusListeners.forEach(fn => { try { fn(getSyncStatus()); } catch { /* listener défaillant ignoré */ } });
}

export function isConfigured() {
  return /^https?:\/\//.test(BASE) && !BASE.includes('VOTRE') && String(SUPABASE_ANON_KEY).length > 30 && !String(SUPABASE_ANON_KEY).includes('VOTRE');
}

function readSession() {
  return readJSON(SESSION_KEY);
}

function writeSession({ access_token, refresh_token, expires_at, expires_in, user }) {
  const previous = readSession() || {};
  const session = {
    access_token,
    refresh_token,
    expires_at: Number(expires_at) || Math.floor(Date.now() / 1000) + (Number(expires_in) || 3600),
    user_id: user?.id || previous.user_id || null,
    email: user?.email || previous.email || null
  };
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* quota */ }
  return session;
}

export function isLoggedIn() {
  const s = readSession();
  return Boolean(s && s.refresh_token && s.user_id);
}

export function getSyncStatus() {
  const s = readSession();
  return { ...status, configured: isConfigured(), loggedIn: isLoggedIn(), email: s?.email || null };
}

export function onSyncStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

// ------------------------------------------------------------------
// HTTP
// ------------------------------------------------------------------
function frenchError(data, httpStatus) {
  const raw = (data && typeof data === 'object')
    ? (data.error_description || data.msg || data.message || data.error || '')
    : String(data || '');
  const code = data && typeof data === 'object' ? data.code : '';

  if (code === 'PGRST205' || code === '42P01' || /user_state/.test(raw) && /not find|does not exist/i.test(raw)) {
    return 'Table user_state introuvable : exécute supabase/schema.sql dans le SQL Editor de Supabase.';
  }
  if (/invalid api key/i.test(raw) || httpStatus === 401 && /apikey/i.test(raw)) return 'Clé Supabase invalide : vérifie js/sync-config.js.';
  if (/provider is not enabled|Unsupported provider/i.test(raw)) return 'Connexion Google non activée dans Supabase (Authentication > Providers).';
  if (/rate limit/i.test(raw)) return 'Trop de tentatives, réessaie dans quelques minutes.';
  return raw || `Erreur Supabase (${httpStatus}).`;
}

async function http(url, { method = 'GET', headers = {}, body } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw Object.assign(new Error('Pas de connexion réseau.'), { offline: true });
  }

  let data = null;
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    throw Object.assign(new Error(frenchError(data, res.status)), { status: res.status, data });
  }
  return data;
}

// Session valide (rafraîchie si le jeton expire dans moins d'une minute)
async function getValidSession() {
  const s = readSession();
  if (!s) throw new Error('Non connecté.');
  if (s.expires_at - 60 > Math.floor(Date.now() / 1000)) return s;

  try {
    const data = await http(`${BASE}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      body: { refresh_token: s.refresh_token }
    });
    return writeSession(data);
  } catch (err) {
    if (err.offline) throw err;
    if (err.status === 400 || err.status === 401) {
      localStorage.removeItem(SESSION_KEY);
      setStatus({ state: 'error', error: 'Session expirée : reconnecte-toi avec Google.' });
    }
    throw err;
  }
}

async function rest(path, { method = 'GET', body, prefer } = {}) {
  const s = await getValidSession();
  return http(`${BASE}/rest/v1/${path}`, {
    method,
    body,
    headers: { Authorization: `Bearer ${s.access_token}`, ...(prefer ? { Prefer: prefer } : {}) }
  });
}

// ------------------------------------------------------------------
// CONNEXION GOOGLE (flux implicite : les jetons reviennent dans le « # » de l'URL)
// ------------------------------------------------------------------
function redirectUrl() {
  return `${window.location.origin}${window.location.pathname}`;
}

export function signInWithGoogle() {
  if (!isConfigured()) return;
  if (navigator.onLine === false) {
    setStatus({ state: 'offline', error: 'Connexion impossible hors-ligne.' });
    return;
  }
  window.location.href = `${BASE}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectUrl())}`;
}

// À appeler AVANT le routeur : le retour de Google place les jetons dans le hash (#access_token=…),
// que le routeur par hash prendrait pour une route inconnue.
export async function handleAuthRedirect() {
  const hash = window.location.hash;
  if (!hash.includes('access_token=') && !hash.includes('error=')) return false;

  const params = new URLSearchParams(hash.replace(/^#/, ''));
  history.replaceState(null, '', `${window.location.pathname}${window.location.search}#parametres`);

  if (params.get('error')) {
    setStatus({ state: 'error', error: params.get('error_description') || params.get('error') });
    return false;
  }

  const access_token = params.get('access_token');
  const refresh_token = params.get('refresh_token');
  if (!access_token || !refresh_token) return false;

  try {
    const user = await http(`${BASE}/auth/v1/user`, { headers: { Authorization: `Bearer ${access_token}` } });
    writeSession({
      access_token,
      refresh_token,
      expires_at: params.get('expires_at'),
      expires_in: params.get('expires_in'),
      user: { id: user.id, email: user.email }
    });
    setStatus({ state: 'idle', error: null });
    return true;
  } catch (err) {
    setStatus({ state: err.offline ? 'offline' : 'error', error: err.message });
    return false;
  }
}

export async function signOut() {
  await syncNow(); // dernière synchro au mieux, avant de couper
  const s = readSession();
  try {
    if (s) await http(`${BASE}/auth/v1/logout`, { method: 'POST', headers: { Authorization: `Bearer ${s.access_token}` } });
  } catch { /* la déconnexion locale suffit */ }
  localStorage.removeItem(SESSION_KEY);
  setStatus({ state: 'idle', error: null });
}

// ------------------------------------------------------------------
// SYNCHRONISATION
// ------------------------------------------------------------------
async function fetchRemote(uid) {
  const rows = await rest(`user_state?user_id=eq.${encodeURIComponent(uid)}&select=data,revision`);
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

let inFlight = null;
let debounceTimer = null;

export function syncNow() {
  if (!isConfigured() || !isLoggedIn()) return Promise.resolve(false);
  if (inFlight) return inFlight;
  inFlight = doSync().finally(() => { inFlight = null; });
  return inFlight;
}

async function doSync() {
  clearTimeout(debounceTimer);
  setStatus({ state: 'syncing', error: null });

  try {
    const uid = readSession().user_id;
    let changedLocal = false;

    for (let attempt = 0; attempt < 4; attempt++) {
      const remote = await fetchRemote(uid);

      // Première synchro de ce compte : on envoie simplement l'état local
      if (!remote) {
        try {
          await rest('user_state', { method: 'POST', body: { user_id: uid, data: store.userState }, prefer: 'return=representation' });
          break;
        } catch (err) {
          if (err.status === 409) continue; // un autre appareil vient de créer la ligne
          throw err;
        }
      }

      // Fusion et application locale dans le même tour de boucle (aucune modification perdue)
      const merged = mergeStates(store.userState, remote.data);
      if (stableStringify(merged) !== stableStringify(store.userState)) {
        store.applyRemoteState(merged);
        changedLocal = true;
      }
      if (stableStringify(merged) === stableStringify(remote.data)) break; // rien à envoyer

      // Mise à jour conditionnelle : échoue (0 ligne) si un autre appareil a écrit entre-temps
      const updated = await rest(`user_state?user_id=eq.${encodeURIComponent(uid)}&revision=eq.${remote.revision}`, {
        method: 'PATCH',
        body: { data: merged },
        prefer: 'return=representation'
      });
      if (Array.isArray(updated) && updated.length > 0) break;
      if (attempt === 3) throw new Error('Conflit de synchronisation persistant : réessaie dans un instant.');
    }

    const lastSyncAt = new Date().toISOString();
    try { localStorage.setItem(META_KEY, JSON.stringify({ lastSyncAt })); } catch { /* quota */ }
    setStatus({ state: 'idle', error: null, lastSyncAt });
    if (changedLocal) window.dispatchEvent(new Event('capes:sync-applied'));
    return true;
  } catch (err) {
    if (err.offline) setStatus({ state: 'offline', error: 'Hors-ligne : synchronisation reportée.' });
    else setStatus({ state: 'error', error: err.message });
    return false;
  }
}

function scheduleSync() {
  if (!isConfigured() || !isLoggedIn()) return;
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => syncNow(), DEBOUNCE_MS);
}

let started = false;

// Branche la synchro automatique : au démarrage, après chaque modification (4 s de délai),
// au retour sur l'application, en quittant l'application et au retour du réseau.
export function startSync() {
  if (started) return;
  started = true;

  store.onChange(scheduleSync);
  document.addEventListener('visibilitychange', () => syncNow());
  window.addEventListener('online', () => syncNow());
  syncNow();
}