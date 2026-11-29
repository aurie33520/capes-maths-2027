import { store, todayISO, parseISODate, addDaysISO, daysBetween } from './store.js';
 
// ------------------------------------------------------------------
// Rétro-planning guidé : 1er décembre 2026 -> 28 février 2027 (13 semaines)
// Semaine n = 7 jours à partir du 1er décembre (la semaine 13 est tronquée au 28/02).
// Décembre = semaines 1 à 5, Janvier = 6 à 9, Février = 10 à 13.
// ------------------------------------------------------------------
 
export const PLAN_START = '2026-12-01';
export const PLAN_END = '2027-02-28';
export const WEEKS_COUNT = 13;
 
const MONTH_META = {
  '2026-12': { key: 'dec', label: 'Décembre 2026', objectifLabel: 'Décembre' },
  '2027-01': { key: 'jan', label: 'Janvier 2027', objectifLabel: 'Janvier' },
  '2027-02': { key: 'fev', label: 'Février 2027', objectifLabel: 'Février' }
};
 
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
 
export const PLAN_MODES = {
  sequentiel: 'Ordre du programme (Algèbre → Analyse → Géométrie / Probabilités…)',
  alternance: 'Alternance équilibrée entre les domaines'
};
 
// Une notion est « passée » dès qu'elle est En cours ou Maîtrisée
export function isSeenStatus(statut) {
  return statut === 'progress' || statut === 'mastered';
}
 
// ------------------------------------------------------------------
// Dates & libellés
// ------------------------------------------------------------------
 
function dayLabel(d) {
  return d === 1 ? '1er' : String(d);
}
 
export function formatDateShort(iso) {
  const d = parseISODate(iso);
  return `${dayLabel(d.getDate())} ${MONTHS_SHORT[d.getMonth()]}`;
}
 
// Ex. « 8 au 14 déc. 2026 » ou « 29 déc. au 4 janv. 2027 »
export function formatRange(startISO, endISO) {
  const a = parseISODate(startISO);
  const b = parseISODate(endISO);
  const yearB = b.getFullYear();
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) {
    return `${dayLabel(a.getDate())} au ${dayLabel(b.getDate())} ${MONTHS_SHORT[b.getMonth()]} ${yearB}`;
  }
  const yearPart = a.getFullYear() !== yearB ? ` ${a.getFullYear()}` : '';
  return `${dayLabel(a.getDate())} ${MONTHS_SHORT[a.getMonth()]}${yearPart} au ${dayLabel(b.getDate())} ${MONTHS_SHORT[b.getMonth()]} ${yearB}`;
}
 
export function getWeekDates(weekNumber) {
  const start = addDaysISO(PLAN_START, 7 * (weekNumber - 1));
  const rawEnd = addDaysISO(start, 6);
  return { startDate: start, endDate: rawEnd > PLAN_END ? PLAN_END : rawEnd };
}
 
function monthOf(startDate) {
  return MONTH_META[startDate.slice(0, 7)] || MONTH_META['2027-02'];
}
 
// Position dans le planning à une date donnée.
// phase : 'before' (avant le 01/12) | 'during' | 'after' (après le 28/02).
// `week` est toujours borné à 1..13 pour que le guidage reste utilisable.
export function getPosition(today = todayISO()) {
  if (today < PLAN_START) {
    return { phase: 'before', week: 1, dayIndex: 0, daysToStart: daysBetween(today, PLAN_START), daysLeft: daysBetween(today, PLAN_END) };
  }
  if (today > PLAN_END) {
    return { phase: 'after', week: WEEKS_COUNT, dayIndex: 6, daysToStart: 0, daysLeft: 0 };
  }
  const elapsed = daysBetween(PLAN_START, today);
  return {
    phase: 'during',
    week: Math.min(WEEKS_COUNT, Math.floor(elapsed / 7) + 1),
    dayIndex: elapsed % 7,
    daysToStart: 0,
    daysLeft: daysBetween(today, PLAN_END)
  };
}
 
// ------------------------------------------------------------------
// Ordonnancement des notions
// ------------------------------------------------------------------
 
// Liste ordonnée { notion, chapitre, domaine } selon le mode choisi.
export function getOrderedNotions(mode = store.getPlanning().mode) {
  const domaines = store.programme.domaines || [];
  let chapters = [];
 
  if (mode === 'alternance') {
    const queues = domaines.map(d => d.chapitres.filter(c => c.notions.length > 0).map(c => ({ chapitre: c, domaine: d })));
    let remaining = true;
    while (remaining) {
      remaining = false;
      for (const q of queues) {
        if (q.length > 0) {
          chapters.push(q.shift());
          remaining = true;
        }
      }
    }
  } else {
    for (const d of domaines) {
      for (const c of d.chapitres) {
        if (c.notions.length > 0) chapters.push({ chapitre: c, domaine: d });
      }
    }
  }
 
  const list = [];
  for (const { chapitre, domaine } of chapters) {
    for (const notion of chapitre.notions) {
      list.push({ notion, chapitre, domaine });
    }
  }
  return list;
}
 
// Construit le planning complet : les notions (donc les chapitres, pondérés par leur nombre
// de notions) sont réparties équitablement sur les 13 semaines, un chapitre long pouvant
// s'étendre sur deux semaines consécutives.
export function buildSchedule() {
  const ordered = getOrderedNotions();
  const total = ordered.length;
  const custom = store.getPlanning().assignment || {};
 
  const weeks = Array.from({ length: WEEKS_COUNT }, (_, i) => {
    const number = i + 1;
    const dates = getWeekDates(number);
    const month = monthOf(dates.startDate);
    return {
      number,
      ...dates,
      monthKey: month.key,
      monthLabel: month.label,
      items: [],        // [{ domaine, chapitre, notions: [notion] }]
      notionIds: [],
      total: 0
    };
  });
 
  const byNotion = new Map();
 
  ordered.forEach((entry, index) => {
    const baseWeek = total > 0 ? Math.floor((index * WEEKS_COUNT) / total) + 1 : 1;
    const customWeek = Number(custom[entry.notion.id]);
    const weekNumber = Math.min(WEEKS_COUNT, Math.max(1, customWeek || baseWeek));
    const week = weeks[weekNumber - 1];
 
    let item = week.items.find(it => it.chapitre.id === entry.chapitre.id);
    if (!item) {
      item = { domaine: entry.domaine, chapitre: entry.chapitre, notions: [] };
      week.items.push(item);
    }
    item.notions.push(entry.notion);
    week.notionIds.push(entry.notion.id);
    week.total++;
    byNotion.set(entry.notion.id, weekNumber);
  });
 
  return { weeks, total, byNotion, mode: store.getPlanning().mode };
}
 
// ------------------------------------------------------------------
// Avancement
// ------------------------------------------------------------------
 
export function getWeekCompletion(week) {
  let seen = 0;
  let mastered = 0;
  for (const id of week.notionIds) {
    const statut = store.getNotionProgress(id).statut;
    if (isSeenStatus(statut)) seen++;
    if (statut === 'mastered') mastered++;
  }
  const total = week.total;
  return {
    total,
    seen,
    mastered,
    seenPercent: total > 0 ? Math.round((seen / total) * 100) : 0,
    masteredPercent: total > 0 ? Math.round((mastered / total) * 100) : 0
  };
}
 
// Notions des semaines précédentes qui ne sont ni « En cours » ni « Maîtrisées »,
// regroupées par chapitre -> badge « Rattrapage prioritaire ».
export function getCatchUp(schedule, currentWeek, phase = 'during') {
  if (phase === 'before') return [];
  const groups = new Map();
 
  for (const week of schedule.weeks) {
    if (week.number >= currentWeek) break;
    for (const item of week.items) {
      const missing = item.notions.filter(n => !isSeenStatus(store.getNotionProgress(n.id).statut));
      if (missing.length === 0) continue;
      const existing = groups.get(item.chapitre.id);
      if (existing) {
        existing.notions.push(...missing);
      } else {
        groups.set(item.chapitre.id, {
          domaine: item.domaine,
          chapitre: item.chapitre,
          notions: [...missing],
          weekNumber: week.number
        });
      }
    }
  }
  return [...groups.values()];
}
 
export function getMonths(schedule) {
  const months = [];
  for (const week of schedule.weeks) {
    let month = months.find(m => m.key === week.monthKey);
    if (!month) {
      const meta = Object.values(MONTH_META).find(m => m.key === week.monthKey);
      month = { key: week.monthKey, label: meta.label, objectifLabel: meta.objectifLabel, weeks: [], targetNotions: 0, targetPercent: 0 };
      months.push(month);
    }
    month.weeks.push(week);
  }
 
  // Objectif cumulé à la fin de chaque mois
  let cumulative = 0;
  for (const month of months) {
    cumulative += month.weeks.reduce((acc, w) => acc + w.total, 0);
    month.targetNotions = cumulative;
    month.targetPercent = schedule.total > 0 ? Math.round((cumulative / schedule.total) * 100) : 0;
  }
  return months;
}
 
export function getCurrentMonth(schedule, weekNumber) {
  const months = getMonths(schedule);
  const week = schedule.weeks[weekNumber - 1];
  return months.find(m => m.key === week.monthKey) || months[0];
}
 
// Compare l'avancement réel (notions En cours + Maîtrisées) à l'avancement théorique du jour.
export function getPace(schedule, today = todayISO(), position = getPosition(today)) {
  const total = schedule.total;
  let expected = 0;
 
  if (position.phase === 'during') {
    for (const week of schedule.weeks) {
      if (week.number < position.week) expected += week.total;
    }
    const current = schedule.weeks[position.week - 1];
    expected += current.total * (position.dayIndex / 7);
  } else if (position.phase === 'after') {
    expected = total;
  }
  expected = Math.round(expected);
 
  let real = 0;
  for (const { notion } of getOrderedNotions()) {
    if (isSeenStatus(store.getNotionProgress(notion.id).statut)) real++;
  }
 
  const diff = real - expected;
  const TOLERANCE = 2;
  const status = diff > TOLERANCE ? 'ahead' : diff < -TOLERANCE ? 'late' : 'ontrack';
  const label = status === 'ahead'
    ? `En avance (+${diff} notion${diff > 1 ? 's' : ''})`
    : status === 'late'
      ? `En retard (${diff} notion${Math.abs(diff) > 1 ? 's' : ''})`
      : 'Dans les temps';
 
  return {
    total,
    expected,
    real,
    diff,
    status,
    label,
    expectedPercent: total > 0 ? Math.round((expected / total) * 100) : 0,
    realPercent: total > 0 ? Math.round((real / total) * 100) : 0
  };
}
 
// Contexte complet « aujourd'hui » : tout ce dont le tableau de bord et
// les séances express ont besoin pour guider sans que l'utilisateur ait à choisir.
export function getTodayContext(today = todayISO(), schedule = buildSchedule()) {
  const position = getPosition(today);
  const week = schedule.weeks[position.week - 1];
  const weekEntries = week.items.flatMap(it =>
    it.notions.map(notion => ({ notion, chapitre: it.chapitre, domaine: it.domaine }))
  );
  const catchUp = getCatchUp(schedule, position.week, position.phase);
  const catchUpEntries = catchUp.flatMap(g =>
    g.notions.map(notion => ({ notion, chapitre: g.chapitre, domaine: g.domaine }))
  );
 
  return {
    today,
    schedule,
    ...position,
    weekNumber: position.week,
    week,
    weekRangeLabel: formatRange(week.startDate, week.endDate),
    weekCompletion: getWeekCompletion(week),
    weekEntries,
    catchUp,
    catchUpEntries,
    month: getCurrentMonth(schedule, position.week),
    pace: getPace(schedule, today, position)
  };
}
 
// ------------------------------------------------------------------
// Replanification
// ------------------------------------------------------------------
 
// Redistribue les notions non passées (ni « En cours » ni « Maîtrisées ») de façon
// équitable sur les semaines restantes (semaine courante -> semaine 13).
// Les notions déjà passées des semaines écoulées restent où elles sont ; celles qui
// étaient prévues plus tard mais déjà travaillées sont rattachées à la semaine précédente.
export function recalculateSchedule(today = todayISO()) {
  const schedule = buildSchedule();
  const { week: k } = getPosition(today);
  const ordered = getOrderedNotions();
 
  const assignment = {};
  const unseen = [];
 
  for (const { notion } of ordered) {
    const statut = store.getNotionProgress(notion.id).statut;
    const plannedWeek = schedule.byNotion.get(notion.id) || 1;
 
    if (isSeenStatus(statut)) {
      if (plannedWeek < k || k === 1) assignment[notion.id] = plannedWeek;
      else assignment[notion.id] = k - 1;
    } else {
      unseen.push(notion.id);
    }
  }
 
  const remainingWeeks = WEEKS_COUNT - k + 1;
  unseen.forEach((id, index) => {
    assignment[id] = k + Math.floor((index * remainingWeeks) / unseen.length);
  });
 
  store.setPlanning({ assignment, recalculeLe: today });
  return { redistributed: unseen.length, fromWeek: k, weeksLeft: remainingWeeks };
}
 
export function resetSchedule() {
  store.setPlanning({ assignment: null, recalculeLe: null });
}
 
export function setPlanMode(mode) {
  if (!PLAN_MODES[mode]) return;
  // Changer l'ordre invalide un éventuel recalcul précédent
  store.setPlanning({ mode, assignment: null, recalculeLe: null });
}
 