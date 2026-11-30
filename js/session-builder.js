import { store, todayISO } from './store.js';
import { getTodayContext } from './planner.js';

// ============================================================
// UTILITAIRES
// ============================================================

export function shuffle(array) {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function stripMarkdown(text) {
  return String(text).replace(/\*\*|__/g, '').trim();
}

// Coupe un texte sans casser une formule $...$
function safeCut(text, max) {
  if (text.length <= max) return text;
  let cut = text.slice(0, max);
  if ((cut.match(/\$/g) || []).length % 2 === 1) {
    cut = cut.slice(0, cut.lastIndexOf('$'));
  }
  return `${cut.trim()}…`;
}

// Cherche le premier « : » hors formule mathématique : « Théorème de Rolle : si… »
function splitAtFirstColon(text) {
  let inMath = false;
  for (let i = 0; i < text.length && i < 140; i++) {
    const ch = text[i];
    if (ch === '$') inMath = !inMath;
    else if (ch === ':' && !inMath && i >= 3) {
      return { head: stripMarkdown(text.slice(0, i)), body: text.slice(i + 1).trim() };
    }
  }
  return null;
}

const EXO_STATUS_RANK = { failed: 0, partial: 1, todo: 2, success: 3 };

function exoRank(exo) {
  const prog = store.getExerciseProgress(exo.id);
  return EXO_STATUS_RANK[prog.dernierStatut] ?? 2;
}

function isExoDue(exo, today) {
  const prog = store.getExerciseProgress(exo.id);
  return Boolean(prog.nextReviewDate && prog.nextReviewDate <= today);
}

function allNotionEntries() {
  const list = [];
  for (const domaine of store.programme.domaines || []) {
    for (const chapitre of domaine.chapitres) {
      for (const notion of chapitre.notions) {
        list.push({ notion, chapitre, domaine });
      }
    }
  }
  return list;
}

// ============================================================
// CARTES THÉORÈMES / DÉFINITIONS
// ============================================================

// ------------------------------------------------------------------
// Cartes « à trous » : on montre l'énoncé avec la partie à retrouver masquée
// (conclusion d'un théorème, second membre d'une égalité, contenu d'une définition),
// pour qu'il n'y ait jamais d'ambiguïté sur ce qui est demandé.
// ------------------------------------------------------------------

const THEOREM_MARKERS = [/\balors\b/i, /\bsi et seulement si\b/i, /\bssi\b/i, /\bon a\b/i, /\bdonc\b/i, /\bv[ée]rifie(?:nt)?\b/i];
const DEFINITION_MARKERS = [/\bsi et seulement si\b/i, /\bssi\b/i, /\bd[ée]signe(?:nt)?\b/i, /\bappelle(?:nt)?\b/i, /\b(?:est|sont)\b/i];
const MATH_OPERATORS = ['\\Longleftrightarrow', '\\Leftrightarrow', '\\iff', '\\Longrightarrow', '\\Rightarrow', '\\implies'];

// Découpe un texte en segments « texte » / « formule » ($...$ ou $$...$$)
function segmentize(text) {
  const re = /\$\$[\s\S]+?\$\$|\$[^$]+?\$/g;
  const segs = [];
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) segs.push({ type: 'text', raw: text.slice(last, m.index) });
    const raw = m[0];
    const delim = raw.startsWith('$$') ? '$$' : '$';
    segs.push({ type: 'math', raw, delim, content: raw.slice(delim.length, raw.length - delim.length) });
    last = m.index + raw.length;
  }
  if (last < text.length) segs.push({ type: 'text', raw: text.slice(last) });
  return segs;
}

// Premier « = » ou « ⇔ / ⇒ » situé hors accolades (donc pas dans \sum_{k=0}^n)
function findMathOperator(content) {
  let depth = 0;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === '\\') {
      if (content[i + 1] === '{' || content[i + 1] === '}') { i++; continue; }
      if (depth === 0) {
        for (const op of MATH_OPERATORS) {
          if (content.startsWith(op, i)) return { index: i, length: op.length };
        }
      }
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
    } else if (ch === '=' && depth === 0 && !(i > 0 && '<>!'.includes(content[i - 1]))) {
      return { index: i, length: 1 };
    }
  }
  return null;
}

// Retourne { prefix, answer } ou null si aucun découpage fiable n'est trouvé
function buildCloze(body, kind) {
  const segs = segmentize(body);
  const markers = kind === 'theoreme' ? THEOREM_MARKERS : DEFINITION_MARKERS;

  // 1) Mot-clé dans le texte (« alors », « si et seulement si », « est »…)
  for (const re of markers) {
    let offset = 0;
    for (const seg of segs) {
      if (seg.type === 'text') {
        const m = re.exec(seg.raw);
        if (m) {
          const cut = offset + m.index + m[0].length;
          const prefix = body.slice(0, cut).trim();
          const answer = body.slice(cut).replace(/^[\s,:;]+/, '').trim();
          if (prefix.length >= 12 && answer.length >= 3) return { prefix, answer };
        }
      }
      offset += seg.raw.length;
    }
  }

  // 2) Opérateur dans une formule : on masque le second membre
  let offset = 0;
  for (const seg of segs) {
    if (seg.type === 'math') {
      const op = findMathOperator(seg.content);
      if (op) {
        const lhs = seg.content.slice(0, op.index + op.length);
        const rhs = seg.content.slice(op.index + op.length);
        if (lhs.trim().length >= 3 && rhs.trim().length >= 1) {
          return {
            prefix: `${body.slice(0, offset)}${seg.delim}${lhs}${seg.delim}`.trim(),
            answer: `${seg.delim}${rhs.trim()}${seg.delim}${body.slice(offset + seg.raw.length)}`.trim()
          };
        }
      }
    }
    offset += seg.raw.length;
  }
  return null;
}

// Carte : { id, kind, kindLabel, notionId, notionTitre, chapitreId, chapitreTitre, domaineId,
//           title, front, frontHTML, answer, cloze, consigne, back }
export function makeCard(kind, text, index, entry) {
  const clean = String(text).trim();
  const label = kind === 'theoreme' ? 'Théorème' : 'Définition';

  // « Distributivité : $a(b+c)=ab+ac$ » -> titre « Distributivité » + corps de l'énoncé
  let head = null;
  let body = clean;
  const split = splitAtFirstColon(clean);
  if (split && split.head.length >= 3 && split.head.length <= 80 && split.body.length >= 10) {
    head = split.head;
    body = split.body;
  }

  const cloze = buildCloze(body, kind);
  const title = head || entry.notion.titre;

  return {
    id: `${entry.notion.id}|${kind === 'theoreme' ? 't' : 'd'}|${index}`,
    kind,
    kindLabel: label,
    notionId: entry.notion.id,
    notionTitre: entry.notion.titre,
    chapitreId: entry.chapitre.id,
    chapitreTitre: entry.chapitre.titre,
    domaineId: entry.domaine.id,
    title,
    front: title,
    cloze: Boolean(cloze),
    frontHTML: cloze ? `${cloze.prefix} <span class="cloze">[ … ]</span>` : null,
    answer: cloze ? cloze.answer : null,
    consigne: cloze
      ? 'Complète de tête la partie masquée.'
      : (kind === 'theoreme'
        ? 'Énonce de mémoire ce théorème : hypothèses ET conclusion.'
        : 'Énonce de mémoire cette définition complète.'),
    back: clean
  };
}

// Face d'une carte (utilisée par les séances express et le mode nomade)
export function renderCardFace(card, revealed) {
  const chapitre = String(card.chapitreTitre ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `
    <span class="flip-kind">${card.kindLabel} • ${chapitre}</span>
    <div class="flip-title">${card.title}</div>
    <div class="flip-consigne">${card.consigne}</div>
    ${card.frontHTML ? `<div class="flip-front">${card.frontHTML}</div>` : ''}
    ${revealed ? `
      <div class="flip-back">
        ${card.cloze ? `<div class="flip-answer-label">À retrouver</div><div class="flip-answer">${card.answer}</div><div class="flip-answer-label">Énoncé complet</div>` : ''}
        <div>${card.back}</div>
      </div>` : ''}
  `;
}

export function extractCards(entries = allNotionEntries()) {
  const cards = [];
  for (const entry of entries) {
    const { notion } = entry;
    (Array.isArray(notion.theoremes) ? notion.theoremes : []).forEach((t, i) => {
      if (typeof t === 'string' && t.trim().length > 10) cards.push(makeCard('theoreme', t, i, entry));
    });
    (Array.isArray(notion.definitions) ? notion.definitions : []).forEach((d, i) => {
      if (typeof d === 'string' && d.trim().length > 10) cards.push(makeCard('definition', d, i, entry));
    });
  }
  return cards;
}

// Choisit n cartes : d'abord celles dont la révision est due, puis les jamais vues,
// puis les plus anciennes ; au plus 2 cartes par notion lors du premier passage.
export function pickCards(cards, n, today = todayISO(), excludeIds = new Set()) {
  const pool = cards.filter(c => !excludeIds.has(c.id));
  const due = [];
  const fresh = [];
  const seen = [];

  for (const c of pool) {
    const prog = store.getFlashcardProgress(c.id);
    if (prog.nextReviewDate && prog.nextReviewDate <= today) due.push(c);
    else if (prog.tentatives === 0) fresh.push(c);
    else seen.push(c);
  }

  seen.sort((a, b) =>
    String(store.getFlashcardProgress(a.id).nextReviewDate).localeCompare(String(store.getFlashcardProgress(b.id).nextReviewDate))
  );

  const ordered = [...shuffle(due), ...shuffle(fresh), ...seen];
  const picked = [];
  const perNotion = new Map();

  for (const c of ordered) {
    if (picked.length >= n) break;
    const count = perNotion.get(c.notionId) || 0;
    if (count < 2) {
      picked.push(c);
      perNotion.set(c.notionId, count + 1);
    }
  }
  for (const c of ordered) {
    if (picked.length >= n) break;
    if (!picked.includes(c)) picked.push(c);
  }
  return picked;
}

// Sélection de cartes par paliers de priorité (le palier suivant ne sert qu'à compléter).
function pickCardsFromTiers(tiers, n, today) {
  const picked = [];
  const used = new Set();
  for (const entries of tiers) {
    if (picked.length >= n) break;
    const need = n - picked.length;
    const cards = pickCards(extractCards(entries), need, today, used);
    cards.forEach(c => { picked.push(c); used.add(c.id); });
  }
  return picked;
}

function seenEntries() {
  return allNotionEntries().filter(e => store.getNotionProgress(e.notion.id).statut !== 'todo');
}

function dueNotionEntries() {
  return store.getDueReviews().dueNotions.map(d => ({ notion: d.notion, chapitre: d.chapitre, domaine: d.domaine }));
}

function errorNotionEntries() {
  return store.getActiveErrors()
    .map(e => (e.notionId ? store.findNotionById(e.notionId) : null))
    .filter(Boolean)
    .map(f => ({ notion: f.notion, chapitre: f.chapitre, domaine: f.domaine }));
}

function uniqueEntries(list) {
  const seen = new Set();
  return list.filter(e => (seen.has(e.notion.id) ? false : seen.add(e.notion.id)));
}

// Paliers de notions selon la cible : 'semaine' (planning) ou 'revisions' (dues / erreurs)
function getCardTiers(ctx, target) {
  const week = ctx.weekEntries;
  const catchUp = ctx.catchUpEntries;
  const due = uniqueEntries([...dueNotionEntries(), ...errorNotionEntries()]);

  if (target === 'revisions') {
    return [due, week, catchUp, seenEntries(), allNotionEntries()];
  }
  return [uniqueEntries([...week]), catchUp, due, seenEntries(), allNotionEntries()];
}

// ============================================================
// EXERCICES : SÉLECTION
// ============================================================

function exoTiers(ctx) {
  const notionIds = new Set(ctx.weekEntries.map(e => e.notion.id));
  const chapitreIds = new Set(ctx.weekEntries.map(e => e.chapitre.id));
  const domaineIds = new Set(ctx.weekEntries.map(e => e.domaine.id));
  const all = store.exercices;

  return [
    all.filter(x => Array.isArray(x.notionIds) && x.notionIds.some(id => notionIds.has(id))),
    all.filter(x => chapitreIds.has(x.chapitreId)),
    all.filter(x => domaineIds.has(x.domaineId)),
    all
  ];
}

// Retourne n exercices du premier palier suffisamment fourni, triés par priorité de travail.
function pickExercises(tiers, n, { exclude = new Set(), maxMinutes = Infinity, sort = 'status', today = todayISO() } = {}) {
  const picked = [];
  const used = new Set(exclude);

  const sorter = (a, b) => {
    const dueDiff = Number(isExoDue(b, today)) - Number(isExoDue(a, today));
    if (dueDiff) return dueDiff;
    const rankDiff = exoRank(a) - exoRank(b);
    if (rankDiff) return rankDiff;
    return sort === 'short' ? a.dureeEstimeeMinutes - b.dureeEstimeeMinutes : Math.random() - 0.5;
  };

  for (const strict of [true, false]) {
    for (const tier of tiers) {
      if (picked.length >= n) break;
      const candidates = tier
        .filter(x => !used.has(x.id) && (!strict || (x.dureeEstimeeMinutes || 0) <= maxMinutes))
        .sort(sorter);
      for (const exo of candidates) {
        if (picked.length >= n) break;
        picked.push(exo);
        used.add(exo.id);
      }
    }
    if (picked.length >= n) break;
  }
  return picked;
}

// Exercice à reprendre : révision due > raté / partiel > exercice d'une erreur active.
function pickRetakeExercise(ctx, exclude) {
  const today = ctx.today;
  const { dueExercises } = store.getDueReviews();
  const due = dueExercises.map(d => d.exo).filter(x => !exclude.has(x.id));
  if (due.length) return shuffle(due)[0];

  const failed = store.exercices.filter(x => {
    const s = store.getExerciseProgress(x.id).dernierStatut;
    return (s === 'failed' || s === 'partial') && !exclude.has(x.id);
  });
  if (failed.length) return shuffle(failed)[0];

  return pickExercises(exoTiers(ctx), 1, { exclude, today })[0] || null;
}

// Exercice lié à une erreur active du carnet (avec l'erreur elle-même)
function pickErrorExercise(ctx, exclude) {
  for (const err of store.getActiveErrors()) {
    let exo = err.exoId ? store.exercices.find(x => x.id === err.exoId) : null;
    if (!exo && err.notionId) exo = store.getExercisesForNotion(err.notionId).find(x => !exclude.has(x.id));
    if (!exo && err.domaineId) exo = store.exercices.find(x => x.domaineId === err.domaineId && !exclude.has(x.id));
    if (exo && !exclude.has(exo.id)) return { exo, error: err };
  }
  const fallback = pickRetakeExercise(ctx, exclude);
  return fallback ? { exo: fallback, error: null } : null;
}

// ============================================================
// SÉANCES EXPRESS (15 / 30 / 45 min)
// ============================================================

export const EXPRESS_DURATIONS = [15, 30, 45];
const CARD_MINUTES = 2;

const SESSION_PLANS = {
  15: { cards: 3, steps: ['court'] },
  30: { cards: 4, steps: ['reprise', 'application'] },
  45: { cards: 5, steps: ['erreur', 'progressif', 'progressif'] }
};

const STEP_WEIGHTS = {
  court: 1,
  reprise: 1,
  application: 1.4,
  erreur: 0.8,
  progressif: 1.15
};

const STEP_LABELS = {
  court: 'Exercice court',
  reprise: 'Reprise d\'un exercice raté ou dû',
  application: 'Exercice d\'application',
  erreur: 'Reprise d\'une erreur',
  progressif: 'Exercice progressif'
};

export function buildExpressSession({ minutes = 15, target = store.getPreference('cibleSeance') || 'semaine', today = todayISO() } = {}) {
  const plan = SESSION_PLANS[minutes] || SESSION_PLANS[15];
  const ctx = getTodayContext(today);
  const warnings = [];
  const steps = [];

  // --- Cartes de cours ---
  const cards = pickCardsFromTiers(getCardTiers(ctx, target), plan.cards, today);
  if (cards.length < plan.cards) warnings.push('Peu de théorèmes ou définitions disponibles : la séance a été raccourcie.');
  cards.forEach((card, i) => {
    steps.push({ id: `card-${i}`, type: 'card', label: `${card.kindLabel} — ${card.notionTitre}`, minutes: CARD_MINUTES, card });
  });

  // --- Exercices ---
  const used = new Set();
  const exoSteps = [];
  const tiers = exoTiers(ctx);

  if (plan.steps.includes('court')) {
    const exo = pickExercises(tiers, 1, { maxMinutes: 15, sort: 'short', today })[0];
    if (exo) exoSteps.push({ role: 'court', exo });
  }

  if (plan.steps.includes('reprise')) {
    const exo = pickRetakeExercise(ctx, used);
    if (exo) { used.add(exo.id); exoSteps.push({ role: 'reprise', exo }); }
  }
  if (plan.steps.includes('application')) {
    const exo = pickExercises(tiers, 1, { exclude: used, maxMinutes: 20, today })[0];
    if (exo) { used.add(exo.id); exoSteps.push({ role: 'application', exo }); }
  }

  if (plan.steps.includes('erreur')) {
    const found = pickErrorExercise(ctx, used);
    if (found) {
      used.add(found.exo.id);
      exoSteps.push({ role: 'erreur', exo: found.exo, error: found.error });
    }
    const progressifs = pickExercises(tiers, 2, { exclude: used, maxMinutes: 18, today })
      .sort((a, b) => a.difficulte - b.difficulte);
    progressifs.forEach(exo => exoSteps.push({ role: 'progressif', exo }));
  }

  if (exoSteps.length < plan.steps.length) warnings.push('Moins d\'exercices disponibles que prévu pour cette séance.');

  // Répartition du temps restant selon les poids
  const cardsTime = cards.length * CARD_MINUTES;
  const remaining = Math.max(minutes - cardsTime, exoSteps.length * 5);
  const weightSum = exoSteps.reduce((acc, s) => acc + STEP_WEIGHTS[s.role], 0) || 1;
  let allocated = 0;

  exoSteps.forEach((s, i) => {
    const isLast = i === exoSteps.length - 1;
    const share = isLast ? remaining - allocated : Math.round((remaining * STEP_WEIGHTS[s.role]) / weightSum);
    allocated += share;
    steps.push({
      id: `exo-${i}`,
      type: 'exercise',
      role: s.role,
      label: `${STEP_LABELS[s.role]} — ${s.exo.titre}`,
      minutes: Math.max(3, share),
      exoId: s.exo.id,
      errorId: s.error ? s.error.id : null,
      errorDescription: s.error ? s.error.description : null
    });
  });

  const firstExo = exoSteps[0] ? exoSteps[0].exo : null;
  const domaineId = firstExo?.domaineId || cards[0]?.domaineId || store.programme.domaines[0]?.id || 'algebre';

  return {
    id: `express-${Date.now()}`,
    minutes,
    target,
    weekNumber: ctx.weekNumber,
    title: `Séance express ${minutes} min`,
    domaineId,
    steps,
    warnings
  };
}

// Résultat d'une carte (séance express ou mode nomade).
// source : 'express' | 'nomade' (seul le mode nomade alimente les statistiques nomades)
export function applyCardResult(card, mastered, source = 'express') {
  store.setFlashcardResult(card.id, mastered);

  // Un théorème oublié sur une notion « Maîtrisée » la fait repasser « À revoir »
  if (!mastered && store.getNotionProgress(card.notionId).statut === 'mastered') {
    store.setNotionStatus(card.notionId, 'review');
  }
  if (source === 'nomade') store.recordNomadResult('flash', mastered);
}

// Clôture : enregistre le temps réellement passé et renvoie le bilan.
// results : { cards: { [cardId]: boolean }, exercises: { [exoId]: 'success'|'partial'|'failed' } }
export function finishExpressSession(session, { elapsedSeconds = 0, results = { cards: {}, exercises: {} } } = {}) {
  const planned = session.minutes;
  const real = Math.max(1, Math.round(elapsedSeconds / 60));
  const minutesLogged = Math.min(real, planned * 2); // évite d'enregistrer une séance laissée ouverte

  store.addSession(minutesLogged, session.domaineId, `Séance express ${planned} min`, 'express');

  const cardValues = Object.values(results.cards || {});
  const exoValues = Object.values(results.exercises || {});
  const cardsMastered = cardValues.filter(Boolean).length;
  const exercisesSuccess = exoValues.filter(v => v === 'success').length;

  const total = cardValues.length + exoValues.length;
  const good = cardsMastered + exercisesSuccess + exoValues.filter(v => v === 'partial').length * 0.5;
  const ratio = total > 0 ? good / total : 0;

  let message;
  if (total === 0) message = 'Séance enregistrée : chaque minute compte, à demain !';
  else if (ratio >= 0.8) message = 'Excellente séance ! Les notions s\'installent, continue comme ça.';
  else if (ratio >= 0.5) message = 'Bonne séance. Ce que tu as raté reviendra demain en révision : c\'est exactement le but.';
  else message = 'Séance utile : repérer ce qui résiste est la moitié du travail. Ces points reviendront bientôt.';

  return {
    minutesLogged,
    plannedMinutes: planned,
    cardsReviewed: cardValues.length,
    cardsMastered,
    exercisesDone: exoValues.length,
    exercisesSuccess,
    weeklyMinutes: store.getWeeklyMinutes(),
    weeklyGoal: store.userState.objectifHebdoMinutes,
    message
  };
}

// ============================================================
// MODE NOMADE — GÉNÉRATEURS DE QUIZ
// ============================================================

// --- Mode 2 : théorèmes & définitions flash ---
export function buildFlashDeck({ count = 10, source = 'auto', today = todayISO() } = {}) {
  const ctx = getTodayContext(today);
  const target = source === 'due' ? 'revisions' : 'semaine';
  return pickCardsFromTiers(getCardTiers(ctx, target), count, today);
}

// --- Mode 1 : « Quel théorème / quelle méthode utiliser ? » ---
export function buildReflexQuiz({ count = 10, today = todayISO() } = {}) {
  const ctx = getTodayContext(today);
  const entries = allNotionEntries();
  const weekChapters = new Set([...ctx.weekEntries, ...ctx.catchUpEntries].map(e => e.chapitre.id));

  // Palier 0 : chapitres de la semaine / rattrapage ; 1 : notions déjà vues ; 2 : le reste
  const tierOf = (exo) => {
    if (weekChapters.has(exo.chapitreId)) return 0;
    const seenAny = (exo.notionIds || []).some(id => store.getNotionProgress(id).statut !== 'todo');
    return seenAny ? 1 : 2;
  };

  const exos = store.exercices
    .filter(x => Array.isArray(x.notionIds) && x.notionIds.length > 0 && x.enonce)
    .map(x => ({ exo: x, tier: tierOf(x), rnd: Math.random() }))
    .sort((a, b) => a.tier - b.tier || exoRank(a.exo) - exoRank(b.exo) || a.rnd - b.rnd);

  const questions = [];

  for (const { exo } of exos) {
    if (questions.length >= count) break;

    const found = store.getNotionsForExercise(exo);
    if (found.length === 0) continue;

    const correct = found[0];
    const excludedChapters = new Set(found.map(f => f.chapitre.id));
    const excludedTitles = new Set(found.map(f => f.notion.titre.trim().toLowerCase()));

    const pickDistractors = (filterFn) => {
      const seenTitles = new Set(excludedTitles);
      return shuffle(entries.filter(filterFn)).filter(e => {
        const key = e.notion.titre.trim().toLowerCase();
        if (seenTitles.has(key)) return false;
        seenTitles.add(key);
        return true;
      });
    };

    let distractors = pickDistractors(e => e.domaine.id === correct.domaine.id && !excludedChapters.has(e.chapitre.id)).slice(0, 3);
    if (distractors.length < 3) {
      const already = new Set(distractors.map(d => d.notion.titre.trim().toLowerCase()));
      const extra = pickDistractors(e => e.domaine.id !== correct.domaine.id).filter(e => !already.has(e.notion.titre.trim().toLowerCase()));
      distractors = [...distractors, ...extra].slice(0, 3);
    }
    if (distractors.length < 3) continue;

    const options = shuffle([
      { id: correct.notion.id, label: correct.notion.titre, correct: true },
      ...distractors.map(d => ({ id: d.notion.id, label: d.notion.titre, correct: false }))
    ]);

    questions.push({
      id: `reflex-${exo.id}`,
      type: 'reflex',
      exoId: exo.id,
      titre: exo.titre,
      enonce: exo.enonce,
      options,
      correctLabel: correct.notion.titre,
      chapitreTitre: correct.chapitre.titre,
      indice: Array.isArray(exo.indices) && exo.indices.length ? exo.indices[0] : null,
      methodes: Array.isArray(correct.notion.methodes) ? correct.notion.methodes.slice(0, 3) : []
    });
  }
  return questions;
}

// --- Mode 3 : « Chasse aux pièges » (Vrai / Faux) ---

// Base intégrée de 30 affirmations classiques (18 fausses, 12 vraies).
const TRAP_BANK = [
  { theme: 'Séries', vrai: false, texte: String.raw`Si $(u_n)$ converge vers $0$, alors la série $\sum u_n$ converge.`, explication: String.raw`Faux : la série harmonique $\sum \frac{1}{n}$ diverge alors que $\frac{1}{n}\to 0$. Le fait que $u_n\to0$ n'est qu'une condition nécessaire de convergence.` },
  { theme: 'Séries', vrai: true, texte: String.raw`Si la série $\sum u_n$ converge, alors $u_n \to 0$.`, explication: String.raw`Vrai : $u_n = S_n - S_{n-1}$ avec $(S_n)$ convergente, donc $u_n \to 0$. C'est le critère de divergence grossière.` },
  { theme: 'Séries', vrai: true, texte: String.raw`Une série absolument convergente (à termes réels ou complexes) est convergente.`, explication: String.raw`Vrai : c'est une conséquence de la complétude de $\mathbb{R}$ (ou $\mathbb{C}$).` },
  { theme: 'Séries', vrai: false, texte: String.raw`Si la série $\sum u_n$ converge, alors $\sum |u_n|$ converge.`, explication: String.raw`Faux : $\sum \frac{(-1)^n}{n}$ converge (critère des séries alternées) mais n'est pas absolument convergente.` },
  { theme: 'Séries', vrai: false, texte: String.raw`Si $u_n \sim v_n$, alors les séries $\sum u_n$ et $\sum v_n$ sont de même nature.`, explication: String.raw`Faux sans hypothèse de signe : avec $u_n=\frac{(-1)^n}{\sqrt n}$ et $v_n=u_n+\frac1n$, on a $u_n\sim v_n$ mais $\sum u_n$ converge et $\sum v_n$ diverge. Le résultat est vrai si les termes sont de signe constant.` },
  { theme: 'Convergence de fonctions', vrai: false, texte: String.raw`Une limite simple d'une suite de fonctions continues sur $[0,1]$ est nécessairement continue.`, explication: String.raw`Faux : $f_n(x)=x^n$ converge simplement vers une fonction discontinue en $1$. Il faut la convergence uniforme.` },
  { theme: 'Convergence de fonctions', vrai: true, texte: String.raw`Si $(f_n)$ converge uniformément vers $f$ sur $I$ et que chaque $f_n$ est continue, alors $f$ est continue.`, explication: String.raw`Vrai : théorème de continuité de la limite uniforme (argument en $\varepsilon/3$).` },
  { theme: 'Convergence de fonctions', vrai: false, texte: String.raw`Si $(f_n)$ converge uniformément vers $f$ et que les $f_n$ sont dérivables, alors $(f_n')$ converge vers $f'$.`, explication: String.raw`Faux : $f_n(x)=\frac{\sin(nx)}{n}$ converge uniformément vers $0$, mais $f_n'(x)=\cos(nx)$ ne converge pas. Il faut la convergence uniforme des dérivées.` },
  { theme: 'Intégrales impropres', vrai: true, texte: String.raw`L'intégrale $\int_1^{+\infty} \frac{dt}{t^2}$ converge.`, explication: String.raw`Vrai : critère de Riemann en $+\infty$ ($\alpha = 2 > 1$), et $\int_1^{+\infty} t^{-2}\,dt = 1$.` },
  { theme: 'Intégrales impropres', vrai: false, texte: String.raw`Si $f$ est continue sur $[0,+\infty[$ et que $\int_0^{+\infty} f$ converge, alors $f(x)\to 0$ quand $x\to+\infty$.`, explication: String.raw`Faux : $\int_0^{+\infty}\sin(x^2)\,dx$ converge (intégrale de Fresnel) alors que $\sin(x^2)$ n'a pas de limite en $+\infty$. Pour les intégrales, contrairement à ce qu'on croit, la convergence n'impose pas $f\to0$ (c'est vrai si $f$ est en plus uniformément continue).` },
  { theme: 'Diagonalisation', vrai: false, texte: String.raw`Une matrice dont le polynôme caractéristique est scindé est diagonalisable.`, explication: String.raw`Faux : $\begin{pmatrix}1&1\\0&1\end{pmatrix}$ a pour polynôme caractéristique $(X-1)^2$ mais n'est pas diagonalisable. Scindé est nécessaire, pas suffisant.` },
  { theme: 'Diagonalisation', vrai: true, texte: String.raw`Une matrice de $M_n(\mathbb{K})$ ayant $n$ valeurs propres deux à deux distinctes dans $\mathbb{K}$ est diagonalisable.`, explication: String.raw`Vrai : les sous-espaces propres associés sont de dimension $\ge 1$ et en somme directe, donc leurs dimensions s'additionnent jusqu'à $n$.` },
  { theme: 'Diagonalisation', vrai: false, texte: String.raw`Toute matrice inversible est diagonalisable.`, explication: String.raw`Faux : $\begin{pmatrix}1&1\\0&1\end{pmatrix}$ est inversible et non diagonalisable. Inversible signifie $0$ non valeur propre, rien de plus.` },
  { theme: 'Diagonalisation', vrai: true, texte: String.raw`Toute matrice symétrique réelle est diagonalisable dans une base orthonormée.`, explication: String.raw`Vrai : théorème spectral.` },
  { theme: 'Diagonalisation', vrai: false, texte: String.raw`Toute matrice symétrique à coefficients complexes est diagonalisable.`, explication: String.raw`Faux : $A=\begin{pmatrix}1&i\\i&-1\end{pmatrix}$ est symétrique, non nulle, et vérifie $A^2=0$, donc elle est nilpotente non nulle et ne peut être diagonalisable. Le théorème spectral demande une matrice réelle (ou hermitienne).` },
  { theme: 'Topologie', vrai: false, texte: String.raw`Dans un espace métrique, toute partie fermée et bornée est compacte.`, explication: String.raw`Faux en dimension infinie : la boule unité fermée de $\ell^2$ (ou de $C([0,1])$ muni de la norme infinie) n'est pas compacte. C'est vrai en dimension finie (Borel–Lebesgue).` },
  { theme: 'Topologie', vrai: true, texte: String.raw`Dans $\mathbb{R}^n$, une partie est compacte si et seulement si elle est fermée et bornée.`, explication: String.raw`Vrai : théorème de Borel–Lebesgue en dimension finie.` },
  { theme: 'Topologie', vrai: false, texte: String.raw`Une intersection quelconque d'ouverts est un ouvert.`, explication: String.raw`Faux : $\bigcap_{n\ge1} \left]-\frac1n,\frac1n\right[ = \{0\}$ n'est pas ouvert. Seules les intersections finies conservent le caractère ouvert.` },
  { theme: 'Topologie', vrai: true, texte: String.raw`Une réunion quelconque d'ouverts est un ouvert.`, explication: String.raw`Vrai : c'est l'un des axiomes d'une topologie.` },
  { theme: 'Quantificateurs', vrai: false, texte: String.raw`Les assertions « $\forall x\in\mathbb{R},\ \exists y\in\mathbb{R},\ y>x$ » et « $\exists y\in\mathbb{R},\ \forall x\in\mathbb{R},\ y>x$ » sont équivalentes.`, explication: String.raw`Faux : la première est vraie (prendre $y=x+1$), la seconde est fausse (il n'existe pas de majorant de $\mathbb{R}$). L'ordre des quantificateurs compte.` },
  { theme: 'Quantificateurs', vrai: false, texte: String.raw`La négation de « $\forall x\in E,\ P(x)\Rightarrow Q(x)$ » est « $\exists x\in E,\ \text{non}\,P(x)\Rightarrow \text{non}\,Q(x)$ ».`, explication: String.raw`Faux : la négation est « $\exists x\in E,\ P(x)\ \text{et}\ \text{non}\,Q(x)$ », car la négation d'une implication est une conjonction.` },
  { theme: 'Dérivabilité', vrai: true, texte: String.raw`Une fonction dérivable en $a$ est continue en $a$.`, explication: String.raw`Vrai : $f(x)-f(a)=\frac{f(x)-f(a)}{x-a}(x-a)\to f'(a)\times 0 = 0$. La réciproque est fausse ($|x|$ en $0$).` },
  { theme: 'Dérivabilité', vrai: false, texte: String.raw`Une fonction dérivable sur $\mathbb{R}$ a nécessairement une dérivée continue.`, explication: String.raw`Faux : $f(x)=x^2\sin\left(\frac1x\right)$ (prolongée par $f(0)=0$) est dérivable sur $\mathbb{R}$ mais $f'$ n'est pas continue en $0$.` },
  { theme: 'Dérivabilité', vrai: false, texte: String.raw`Le théorème de Rolle s'applique à toute fonction continue sur $[a,b]$ vérifiant $f(a)=f(b)$.`, explication: String.raw`Faux : il faut aussi la dérivabilité sur $]a,b[$. Contre-exemple : $x\mapsto |x|$ sur $[-1,1]$.` },
  { theme: 'Groupes', vrai: true, texte: String.raw`Dans un groupe fini $G$, l'ordre de tout élément divise $|G|$.`, explication: String.raw`Vrai : conséquence du théorème de Lagrange (l'ordre de $x$ est celui du sous-groupe engendré par $x$).` },
  { theme: 'Groupes', vrai: false, texte: String.raw`Si $d$ divise $|G|$, alors le groupe fini $G$ possède un sous-groupe d'ordre $d$.`, explication: String.raw`Faux : $A_4$ est d'ordre $12$ et n'a aucun sous-groupe d'ordre $6$. La réciproque de Lagrange est fausse en général (elle est vraie pour $d$ premier, Cauchy, ou puissance de premier, Sylow).` },
  { theme: 'Anneaux', vrai: false, texte: String.raw`Dans un anneau commutatif, $ab=0$ implique $a=0$ ou $b=0$.`, explication: String.raw`Faux : dans $\mathbb{Z}/6\mathbb{Z}$, $\bar2\times\bar3=\bar0$. Cette propriété caractérise les anneaux intègres.` },
  { theme: 'Probabilités', vrai: true, texte: String.raw`Deux événements incompatibles de probabilités non nulles ne sont jamais indépendants.`, explication: String.raw`Vrai : $P(A\cap B)=0$ alors que $P(A)P(B)>0$.` },
  { theme: 'Probabilités', vrai: false, texte: String.raw`Si $\mathrm{Cov}(X,Y)=0$, alors les variables aléatoires $X$ et $Y$ sont indépendantes.`, explication: String.raw`Faux : si $X$ est symétrique (par exemple uniforme sur $\{-1,0,1\}$) et $Y=X^2$, alors $\mathrm{Cov}(X,Y)=0$ mais $Y$ est fonction de $X$. Non corrélées $\not\Rightarrow$ indépendantes.` }
];

const TRAP_KEYWORDS = /contre-exemple|réciproque|attention|hypoth|ne suffit pas|n'est pas|piège|faux/i;

// Affirmations tirées du cours (exemples & théorèmes qui parlent de contre-exemples, d'hypothèses…).
// Ce sont des phrases du cours : elles sont donc présentées comme « vraies ».
function extractCourseTraps() {
  const items = [];
  for (const { notion, chapitre } of allNotionEntries()) {
    const pool = [
      ...(Array.isArray(notion.exemples) ? notion.exemples : []),
      ...(Array.isArray(notion.theoremes) ? notion.theoremes : [])
    ];
    pool.forEach((text, i) => {
      if (typeof text !== 'string') return;
      const t = text.trim();
      if (t.length < 40 || t.length > 320 || !TRAP_KEYWORDS.test(t)) return;
      items.push({
        id: `course-${notion.id}-${i}`,
        source: 'course',
        theme: chapitre.titre,
        notionId: notion.id,
        texte: t,
        vrai: true,
        explication: `Extrait de ta fiche « ${notion.titre} ». Relis les hypothèses exactes de cet énoncé : c'est là que se cachent les pièges.`
      });
    });
  }
  return items;
}

// Série Vrai / Faux : environ moitié vraies, moitié fausses ; au plus 3 affirmations tirées du cours.
export function buildTrapQuiz({ count = 10 } = {}) {
  const course = shuffle(extractCourseTraps()).slice(0, Math.min(3, Math.floor(count / 3)));
  const bank = TRAP_BANK.map((t, i) => ({ ...t, id: `bank-${i + 1}`, source: 'bank' }));

  const needed = count - course.length;
  const targetFalse = Math.round(count / 2);
  const targetTrue = needed - targetFalse; // vraies de la banque = restant après les fausses

  const falses = shuffle(bank.filter(t => !t.vrai)).slice(0, targetFalse);
  const trues = shuffle(bank.filter(t => t.vrai)).slice(0, Math.max(0, targetTrue));
  let selection = [...falses, ...trues];

  // Complète si l'un des deux groupes était trop court
  if (selection.length < needed) {
    const used = new Set(selection.map(t => t.id));
    selection = [...selection, ...shuffle(bank.filter(t => !used.has(t.id))).slice(0, needed - selection.length)];
  }

  return shuffle([...selection, ...course]).slice(0, count);
}
