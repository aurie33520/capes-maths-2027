export const STORAGE_KEY = 'capes_maths_2027_state';
export const STATE_VERSION = '2.0';

// ------------------------------------------------------------------
// Utilitaires de dates (en heure LOCALE, pour éviter le décalage UTC
// de toISOString() qui donnait la veille entre minuit et 1h/2h en France)
// ------------------------------------------------------------------
export function toISODate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayISO() {
  return toISODate(new Date());
}

// 'YYYY-MM-DD' -> Date locale à midi (évite les effets de changement d'heure)
export function parseISODate(str) {
  const [y, m, d] = String(str).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function addDaysISO(str, days) {
  const d = parseISODate(str);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function daysBetween(fromISO, toISO) {
  return Math.round((parseISODate(toISO) - parseISODate(fromISO)) / 86400000);
}

// ------------------------------------------------------------------
// Causes d'erreur rapides (qualification en un clic après un échec)
// ------------------------------------------------------------------
export const ERROR_CAUSES = [
  { id: 'methode', label: 'Méthode inconnue', type: 'Méthode inconnue', conseil: 'Relis la fiche « Méthodes » de la notion et refais l\'exercice sans regarder.' },
  { id: 'hypothese', label: 'Hypothèse oubliée / Rigueur', type: 'Hypothèse oubliée / Rigueur', conseil: 'Avant d\'appliquer un théorème, liste ses hypothèses et vérifie-les une par une.' },
  { id: 'calcul', label: 'Calcul', type: 'Calcul', conseil: 'Refais le calcul en posant chaque étape ; vérifie avec un cas particulier.' },
  { id: 'temps', label: 'Temps', type: 'Temps', conseil: 'Entraîne-toi avec un chronomètre et repère la question où tu as perdu du temps.' }
];

// ------------------------------------------------------------------
// État utilisateur par défaut (v2.0)
// ------------------------------------------------------------------
const defaultUserState = {
  version: STATE_VERSION,
  objectifHebdoMinutes: 360,
  sessions: [],             // [{ id, date, dureeMinutes, domaineId, note, source }]
  maitriseNotions: {},      // { [notionId]: { statut, notes, updatedAt, intervalDays, nextReviewDate } }
  historiqueExercices: {},  // { [exoId]: { tentatives, dernierStatut, date, intervalDays, nextReviewDate } }
  erreurs: [],              // [{ id, date, exoId, notionId, domaineId, type, description, resolved }]

  // --- Nouveautés v2.0 ---
  cartes: {},               // Répétition espacée des cartes théorèmes/définitions : { [cardId]: { statut, tentatives, updatedAt, intervalDays, nextReviewDate } }
  planning: {
    mode: 'sequentiel',     // 'sequentiel' (ordre du programme) | 'alternance' (alternance entre domaines)
    assignment: null,       // null = planning de base ; sinon { [notionId]: numéroDeSemaine } après « Recalculer »
    recalculeLe: null,      // date ISO du dernier recalcul
    updatedAt: null         // dernière modification (synchronisation entre appareils)
  },
  nomade: {
    quiz:   { answered: 0, correct: 0 },
    flash:  { reviewed: 0, mastered: 0 },
    pieges: { answered: 0, correct: 0 },
    derniereDate: null,
    serie: 0                // nombre de jours consécutifs d'utilisation du mode nomade
  },
  preferences: {
    cibleSeance: 'semaine'  // 'semaine' | 'revisions'
  },

  // --- Synchronisation entre appareils ---
  erreursSupprimees: [],    // identifiants d'erreurs supprimées (propagées aux autres appareils)
  reglagesUpdatedAt: null,  // dernière modification de l'objectif hebdo / des préférences
  resetAt: null             // date de la dernière réinitialisation complète
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Migration transparente v1.x -> v2.0 : on AJOUTE les nouvelles clés,
// on ne remplace jamais sessions / maitriseNotions / historiqueExercices / erreurs.
function migrateState(raw) {
  const base = structuredClone(defaultUserState);
  if (!isPlainObject(raw)) return base;

  const goal = Number(raw.objectifHebdoMinutes);
  const nomade = isPlainObject(raw.nomade) ? raw.nomade : {};

  return {
    ...base,
    ...raw,
    version: STATE_VERSION,
    objectifHebdoMinutes: goal > 0 ? goal : base.objectifHebdoMinutes,
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    maitriseNotions: isPlainObject(raw.maitriseNotions) ? raw.maitriseNotions : {},
    historiqueExercices: isPlainObject(raw.historiqueExercices) ? raw.historiqueExercices : {},
    erreurs: Array.isArray(raw.erreurs) ? raw.erreurs : [],
    erreursSupprimees: Array.isArray(raw.erreursSupprimees) ? raw.erreursSupprimees : [],
    cartes: isPlainObject(raw.cartes) ? raw.cartes : {},
    planning: { ...base.planning, ...(isPlainObject(raw.planning) ? raw.planning : {}) },
    nomade: {
      ...base.nomade,
      ...nomade,
      quiz: { ...base.nomade.quiz, ...(isPlainObject(nomade.quiz) ? nomade.quiz : {}) },
      flash: { ...base.nomade.flash, ...(isPlainObject(nomade.flash) ? nomade.flash : {}) },
      pieges: { ...base.nomade.pieges, ...(isPlainObject(nomade.pieges) ? nomade.pieges : {}) }
    },
    preferences: { ...base.preferences, ...(isPlainObject(raw.preferences) ? raw.preferences : {}) }
  };
}

// Calcul de la prochaine date de révision (Répétition espacée simplifiée type SM-2)
export function computeNextReview(status, currentInterval = 0) {
  let nextInterval = 1;
  if (status === 'review' || status === 'failed') {
    nextInterval = 1; // Revoir dès demain
  } else if (status === 'progress' || status === 'partial') {
    nextInterval = 3; // Revoir dans 3 jours
  } else if (status === 'mastered' || status === 'success') {
    if (currentInterval <= 1) nextInterval = 7;
    else if (currentInterval <= 7) nextInterval = 15;
    else nextInterval = Math.min(60, Math.round(currentInterval * 2));
  }

  return {
    intervalDays: nextInterval,
    nextReviewDate: addDaysISO(todayISO(), nextInterval)
  };
}

class Store {
  constructor() {
    this.programme = { domaines: [] };
    this.exercices = [];
    this.loadError = null;
    this.userState = this.loadUserState();
    this.pendingNavigation = null; // Ouvrir directement une notion ou un exercice depuis une autre vue
    this.viewCleanup = null;       // Fonction appelée par le routeur avant de quitter une vue (minuteurs…)
    this.listeners = new Set();    // Abonnés aux modifications (synchronisation)
  }

  async init() {
    try {
      const [progRes, exoRes] = await Promise.all([
        fetch('./data/programme.json'),
        fetch('./data/exercices.json')
      ]);
      if (!progRes.ok) throw new Error('Erreur chargement programme.json');
      if (!exoRes.ok) throw new Error('Erreur chargement exercices.json');

      this.programme = await progRes.json();
      const exoData = await exoRes.json();
      this.exercices = exoData.exercices || [];
      this.loadError = null;
    } catch (error) {
      this.loadError = error.message || String(error);
      console.error('Impossible de charger les données :', error);
    }
  }

  loadUserState() {
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch {
      return structuredClone(defaultUserState);
    }
    if (!saved) return structuredClone(defaultUserState);

    try {
      const parsed = JSON.parse(saved);
      const needsMigration = !parsed || parsed.version !== STATE_VERSION;

      if (needsMigration) {
        // Filet de sécurité : copie brute de l'ancienne version avant migration
        try {
          const backupKey = `${STORAGE_KEY}_backup_v${(parsed && parsed.version) || 'inconnue'}`;
          if (!localStorage.getItem(backupKey)) localStorage.setItem(backupKey, saved);
        } catch { /* quota : on continue sans sauvegarde */ }
      }

      const state = migrateState(parsed);
      if (needsMigration) {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* ignoré */ }
      }
      return state;
    } catch {
      return structuredClone(defaultUserState);
    }
  }

  saveUserState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.userState));
    } catch (err) {
      console.error('Sauvegarde locale impossible :', err);
    }
    this.listeners.forEach(fn => {
      try { fn(); } catch (err) { console.error(err); }
    });
  }

  // S'abonner aux modifications locales ; renvoie la fonction de désabonnement
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // Applique un état issu de la synchronisation : sauvegarde locale SANS déclencher de nouvelle synchro
  applyRemoteState(state) {
    this.userState = migrateState(state);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.userState));
    } catch (err) {
      console.error('Sauvegarde locale impossible :', err);
    }
  }

  // Réinitialisation complète : la date resetAt permet aux autres appareils de s'aligner à la synchro
  resetAll() {
    const fresh = structuredClone(defaultUserState);
    fresh.resetAt = new Date().toISOString();
    this.userState = fresh;
    this.saveUserState();
  }

  // --- NAVIGATION ENTRE VUES ---

  // Navigue vers une route, avec éventuellement une ouverture directe
  // (ex. { type: 'notion', id } ou { type: 'exercise', id }).
  navigate(route, pending = null) {
    this.pendingNavigation = pending;
    if (window.location.hash === `#${route}`) {
      window.dispatchEvent(new Event('hashchange')); // déjà sur la bonne route : on force le rendu
    } else {
      window.location.hash = route;
    }
  }

  // --- GESTION DES NOTIONS ---

  getNotionProgress(notionId) {
    return this.userState.maitriseNotions[notionId] || {
      statut: 'todo',
      notes: '',
      updatedAt: null,
      intervalDays: 0,
      nextReviewDate: null
    };
  }

  setNotionStatus(notionId, statut) {
    const current = this.getNotionProgress(notionId);
    const schedule = statut === 'todo'
      ? { intervalDays: 0, nextReviewDate: null }
      : computeNextReview(statut, current.intervalDays);

    this.userState.maitriseNotions[notionId] = {
      ...current,
      statut,
      updatedAt: new Date().toISOString(),
      ...schedule
    };
    this.saveUserState();
  }

  setNotionNotes(notionId, notes) {
    const current = this.getNotionProgress(notionId);
    this.userState.maitriseNotions[notionId] = {
      ...current,
      notes,
      updatedAt: new Date().toISOString()
    };
    this.saveUserState();
  }

  findNotionById(notionId) {
    for (const domaine of this.programme.domaines) {
      for (const chapitre of domaine.chapitres) {
        const notion = chapitre.notions.find(n => n.id === notionId);
        if (notion) {
          return { notion, chapitre, domaine };
        }
      }
    }
    return null;
  }

  findChapitreById(chapitreId) {
    for (const domaine of this.programme.domaines) {
      const chapitre = domaine.chapitres.find(c => c.id === chapitreId);
      if (chapitre) {
        return { chapitre, domaine };
      }
    }
    return null;
  }

  getNotionsForExercise(exo) {
    if (!exo || !Array.isArray(exo.notionIds)) return [];
    return exo.notionIds
      .map(id => this.findNotionById(id))
      .filter(Boolean);
  }

  getExercisesForNotion(notionId) {
    return this.exercices.filter(
      exo => Array.isArray(exo.notionIds) && exo.notionIds.includes(notionId)
    );
  }

  // --- GESTION DES EXERCICES ---

  getExerciseProgress(exoId) {
    return this.userState.historiqueExercices[exoId] || {
      tentatives: 0,
      dernierStatut: 'todo',
      date: null,
      intervalDays: 0,
      nextReviewDate: null
    };
  }

  setExerciseResult(exoId, statut) {
    const current = this.getExerciseProgress(exoId);
    const schedule = computeNextReview(statut, current.intervalDays);

    this.userState.historiqueExercices[exoId] = {
      tentatives: current.tentatives + 1,
      dernierStatut: statut,
      date: new Date().toISOString(),
      ...schedule
    };
    this.saveUserState();
  }

  // --- CARTES THÉORÈMES / DÉFINITIONS (répétition espacée) ---

  getFlashcardProgress(cardId) {
    return this.userState.cartes[cardId] || {
      statut: 'todo',
      tentatives: 0,
      updatedAt: null,
      intervalDays: 0,
      nextReviewDate: null
    };
  }

  setFlashcardResult(cardId, mastered) {
    const current = this.getFlashcardProgress(cardId);
    const statut = mastered ? 'mastered' : 'review';
    this.userState.cartes[cardId] = {
      statut,
      tentatives: current.tentatives + 1,
      updatedAt: new Date().toISOString(),
      ...computeNextReview(statut, current.intervalDays)
    };
    this.saveUserState();
  }

  isFlashcardDue(cardId, today = todayISO()) {
    const prog = this.userState.cartes[cardId];
    return Boolean(prog && prog.nextReviewDate && prog.nextReviewDate <= today);
  }

  getDueFlashcardIds(today = todayISO()) {
    return Object.keys(this.userState.cartes).filter(id => this.isFlashcardDue(id, today));
  }

  // --- CARNET D'ERREURS ---

  addError({ exoId = null, notionId = null, domaineId = 'algebre', type, description }) {
    this.userState.erreurs.unshift({
      id: `${Date.now()}${Math.floor(Math.random() * 1000)}`,
      date: todayISO(),
      exoId,
      notionId,
      domaineId,
      type,
      description,
      resolved: false,
      updatedAt: new Date().toISOString()
    });
    this.saveUserState();
  }

  // Qualification rapide : un clic sur une cause (cf. ERROR_CAUSES) crée l'entrée du carnet
  addQuickError(exo, causeId) {
    const cause = ERROR_CAUSES.find(c => c.id === causeId);
    if (!exo || !cause) return false;
    this.addError({
      exoId: exo.id,
      notionId: Array.isArray(exo.notionIds) && exo.notionIds.length ? exo.notionIds[0] : null,
      domaineId: exo.domaineId,
      type: cause.type,
      description: `Exercice « ${exo.titre} » échoué — cause : ${cause.label}.\nRéflexe : ${cause.conseil}`
    });
    return true;
  }

  getActiveErrors() {
    return this.userState.erreurs.filter(e => !e.resolved);
  }

  toggleErrorResolved(errorId) {
    const err = this.userState.erreurs.find(e => e.id === errorId);
    if (err) {
      err.resolved = !err.resolved;
      err.updatedAt = new Date().toISOString();
      this.saveUserState();
    }
  }

  deleteError(errorId) {
    this.userState.erreurs = this.userState.erreurs.filter(e => e.id !== errorId);
    this.userState.erreursSupprimees.push(errorId);
    this.saveUserState();
  }

  // --- RÉPÉTITION ESPACÉE : RÉVISIONS DUES AUJOURD'HUI ---

  getDueReviews() {
    const today = todayISO();
    const dueNotions = [];
    const dueExercises = [];

    for (const domaine of this.programme.domaines) {
      for (const chapitre of domaine.chapitres) {
        for (const notion of chapitre.notions) {
          const prog = this.getNotionProgress(notion.id);
          if (prog.nextReviewDate && prog.nextReviewDate <= today) {
            dueNotions.push({ notion, chapitre, domaine, chapitreTitre: chapitre.titre, domaineTitre: domaine.titre, prog });
          }
        }
      }
    }

    for (const exo of this.exercices) {
      const prog = this.getExerciseProgress(exo.id);
      if (prog.nextReviewDate && prog.nextReviewDate <= today) {
        dueExercises.push({ exo, prog });
      }
    }

    return { dueNotions, dueExercises };
  }

  // --- GESTION DU TEMPS DE TRAVAIL ---

  addSession(dureeMinutes, domaineId, note = '', source = 'manuel') {
    this.userState.sessions.unshift({
      id: `${Date.now()}${Math.floor(Math.random() * 1000)}`,
      date: todayISO(),
      dureeMinutes: Number(dureeMinutes),
      domaineId,
      note,
      source
    });
    this.saveUserState();
  }

  setWeeklyGoal(minutes) {
    this.userState.objectifHebdoMinutes = Number(minutes);
    this.userState.reglagesUpdatedAt = new Date().toISOString();
    this.saveUserState();
  }

  getWeeklyMinutes() {
    const now = new Date();
    const diffToMonday = now.getDay() === 0 ? 6 : now.getDay() - 1;
    const mondayISO = addDaysISO(toISODate(now), -diffToMonday);

    return this.userState.sessions
      .filter(s => s.date >= mondayISO)
      .reduce((acc, s) => acc + s.dureeMinutes, 0);
  }

  // --- PLANNING (préférences ; la logique est dans planner.js) ---

  getPlanning() {
    return this.userState.planning;
  }

  setPlanning(patch) {
    this.userState.planning = { ...this.userState.planning, ...patch, updatedAt: new Date().toISOString() };
    this.saveUserState();
  }

  getPreference(key) {
    return this.userState.preferences[key];
  }

  setPreference(key, value) {
    this.userState.preferences[key] = value;
    this.userState.reglagesUpdatedAt = new Date().toISOString();
    this.saveUserState();
  }

  // --- STATISTIQUES MODE NOMADE ---

  // mode : 'quiz' | 'flash' | 'pieges'
  recordNomadResult(mode, success) {
    const n = this.userState.nomade;
    if (mode === 'quiz') {
      n.quiz.answered++;
      if (success) n.quiz.correct++;
    } else if (mode === 'pieges') {
      n.pieges.answered++;
      if (success) n.pieges.correct++;
    } else if (mode === 'flash') {
      n.flash.reviewed++;
      if (success) n.flash.mastered++;
    } else {
      return;
    }

    const today = todayISO();
    if (n.derniereDate !== today) {
      n.serie = n.derniereDate === addDaysISO(today, -1) ? n.serie + 1 : 1;
      n.derniereDate = today;
    }
    this.saveUserState();
  }

  getNomadStats() {
    const n = this.userState.nomade;
    const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);
    return {
      ...n,
      quizPercent: pct(n.quiz.correct, n.quiz.answered),
      piegesPercent: pct(n.pieges.correct, n.pieges.answered),
      flashPercent: pct(n.flash.mastered, n.flash.reviewed),
      totalAnswers: n.quiz.answered + n.flash.reviewed + n.pieges.answered
    };
  }

  // --- CALCUL DES STATISTIQUES ---

  getStats() {
    let totalNotions = 0;
    let masteredNotions = 0;
    let progressNotions = 0;
    const priorityNotions = [];
    const domainStats = [];

    for (const domaine of this.programme.domaines) {
      let domTotal = 0;
      let domMastered = 0;

      for (const chapitre of domaine.chapitres) {
        for (const notion of chapitre.notions) {
          totalNotions++;
          domTotal++;
          const status = this.getNotionProgress(notion.id).statut;

          if (status === 'mastered') {
            masteredNotions++;
            domMastered++;
          } else if (status === 'progress') {
            progressNotions++;
          } else if (status === 'review') {
            priorityNotions.push({
              notion,
              chapitreTitre: chapitre.titre,
              domaineTitre: domaine.titre
            });
          }
        }
      }

      domainStats.push({
        id: domaine.id,
        titre: domaine.titre,
        total: domTotal,
        mastered: domMastered,
        percent: domTotal > 0 ? Math.round((domMastered / domTotal) * 100) : 0
      });
    }

    const totalMinutesAllTime = this.userState.sessions.reduce((acc, s) => acc + s.dureeMinutes, 0);
    const activeErrorsCount = this.userState.erreurs.filter(e => !e.resolved).length;

    return {
      totalNotions,
      masteredNotions,
      progressNotions,
      globalPercent: totalNotions > 0 ? Math.round((masteredNotions / totalNotions) * 100) : 0,
      domainStats,
      priorityNotions,
      weeklyMinutes: this.getWeeklyMinutes(),
      weeklyGoal: this.userState.objectifHebdoMinutes,
      totalMinutesAllTime,
      activeErrorsCount,
      nomade: this.getNomadStats()
    };
  }

  // --- EXPORT / IMPORT JSON ---

  exportData() {
    const dataStr = JSON.stringify(this.userState, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `capes-maths-sauvegarde-${todayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  importData(jsonString) {
    const parsed = JSON.parse(jsonString);
    if (!parsed || typeof parsed !== 'object' || !parsed.maitriseNotions) {
      throw new Error('Format de fichier invalide.');
    }
    // Les sauvegardes v1.1 sont migrées à la volée vers la v2.0
    this.userState = migrateState(parsed);
    this.saveUserState();
  }
}

export const store = new Store();