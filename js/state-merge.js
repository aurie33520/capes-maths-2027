// Fusion de deux états de progression (appareil local / copie distante).
// Module pur (aucune dépendance) : la règle générale est « la modification la plus récente gagne ».

const toTime = (v) => {
  const t = v ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

const clone = (v) => structuredClone(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const max = (a, b) => Math.max(Number(a) || 0, Number(b) || 0);

// Sérialisation JSON à clés triées : comparaison fiable (jsonb réordonne les clés côté serveur)
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

// Fusionne deux dictionnaires { id: entrée } en gardant l'entrée la plus récente (égalité : local)
function mergeRecords(local, remote, getTime, combine) {
  const L = isObj(local) ? local : {};
  const R = isObj(remote) ? remote : {};
  const out = {};
  for (const key of new Set([...Object.keys(L), ...Object.keys(R)])) {
    const a = L[key];
    const b = R[key];
    let winner;
    if (a === undefined) winner = b;
    else if (b === undefined) winner = a;
    else winner = getTime(b) > getTime(a) ? b : a;
    out[key] = combine ? combine(winner, a, b) : winner;
  }
  return out;
}

export function mergeStates(local, remote) {
  const L = isObj(local) ? local : {};
  const R = isObj(remote) ? remote : {};

  // « Effacer toutes mes données » : la réinitialisation la plus récente l'emporte entièrement
  const lReset = toTime(L.resetAt);
  const rReset = toTime(R.resetAt);
  if (lReset > rReset) return clone(L);
  if (rReset > lReset) return clone(R);

  const keepMaxTentatives = (winner, a, b) => ({ ...winner, tentatives: max(a?.tentatives, b?.tentatives) });

  // --- Progression ---
  const maitriseNotions = mergeRecords(L.maitriseNotions, R.maitriseNotions, e => toTime(e.updatedAt));
  const historiqueExercices = mergeRecords(L.historiqueExercices, R.historiqueExercices, e => toTime(e.date), keepMaxTentatives);
  const cartes = mergeRecords(L.cartes, R.cartes, e => toTime(e.updatedAt), keepMaxTentatives);

  // --- Séances : union par identifiant ---
  const sessionsById = new Map();
  for (const s of [...(R.sessions || []), ...(L.sessions || [])]) sessionsById.set(s.id, s);
  const sessions = [...sessionsById.values()].sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || '')) || String(b.id).localeCompare(String(a.id))
  );

  // --- Carnet d'erreurs : union, plus récent gagnant, suppressions propagées (« pierres tombales ») ---
  const deleted = new Set([...(R.erreursSupprimees || []), ...(L.erreursSupprimees || [])]);
  const errTime = (e) => toTime(e.updatedAt) || toTime(e.date);
  const errById = new Map();
  for (const e of [...(L.erreurs || []), ...(R.erreurs || [])]) {
    const current = errById.get(e.id);
    if (!current || errTime(e) > errTime(current)) errById.set(e.id, e);
  }
  const erreurs = [...errById.values()]
    .filter(e => !deleted.has(e.id))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const erreursSupprimees = [...deleted].slice(-500);

  // --- Mode nomade : compteurs cumulés (maximum de chaque côté), série du côté le plus récent ---
  const LN = isObj(L.nomade) ? L.nomade : {};
  const RN = isObj(R.nomade) ? R.nomade : {};
  const remoteIsLater = String(RN.derniereDate || '') > String(LN.derniereDate || '');
  const lastSide = remoteIsLater ? RN : LN;
  const nomade = {
    quiz: { answered: max(LN.quiz?.answered, RN.quiz?.answered), correct: max(LN.quiz?.correct, RN.quiz?.correct) },
    flash: { reviewed: max(LN.flash?.reviewed, RN.flash?.reviewed), mastered: max(LN.flash?.mastered, RN.flash?.mastered) },
    pieges: { answered: max(LN.pieges?.answered, RN.pieges?.answered), correct: max(LN.pieges?.correct, RN.pieges?.correct) },
    derniereDate: lastSide.derniereDate || null,
    serie: Number(lastSide.serie) || 0
  };

  // --- Planning et réglages : la dernière modification gagne ---
  const planning = toTime(R.planning?.updatedAt) > toTime(L.planning?.updatedAt) ? R.planning : L.planning;
  const reglages = toTime(R.reglagesUpdatedAt) > toTime(L.reglagesUpdatedAt) ? R : L;
  const reglagesUpdatedAt = toTime(L.reglagesUpdatedAt) >= toTime(R.reglagesUpdatedAt)
    ? (L.reglagesUpdatedAt || null)
    : R.reglagesUpdatedAt;

  return clone({
    ...R,
    ...L,
    version: '2.0',
    objectifHebdoMinutes: reglages.objectifHebdoMinutes ?? L.objectifHebdoMinutes ?? R.objectifHebdoMinutes ?? 360,
    preferences: reglages.preferences || L.preferences || R.preferences || {},
    reglagesUpdatedAt,
    planning: planning || {},
    maitriseNotions,
    historiqueExercices,
    cartes,
    sessions,
    erreurs,
    erreursSupprimees,
    nomade,
    resetAt: L.resetAt || R.resetAt || null
  });
}