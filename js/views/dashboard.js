import { store, todayISO, ERROR_CAUSES } from '../store.js';
import {
  getTodayContext, getMonths, getWeekCompletion, recalculateSchedule, resetSchedule,
  setPlanMode, PLAN_MODES, formatRange, formatDateShort, WEEKS_COUNT
} from '../planner.js';
import { getSyncStatus } from '../sync.js';
import { buildExpressSession, finishExpressSession, applyCardResult, renderCardFace, EXPRESS_DURATIONS } from '../session-builder.js';

// ------------------------------------------------------------------
// Constantes d'affichage
// ------------------------------------------------------------------
const STATUS = {
  todo: { label: 'À découvrir', cls: 'badge-todo' },
  progress: { label: 'En cours', cls: 'badge-progress' },
  review: { label: 'À revoir', cls: 'badge-review' },
  mastered: { label: 'Maîtrisé', cls: 'badge-mastered' }
};

const PACE_ICON = { ahead: '🚀', ontrack: '✅', late: '⚠️' };

const EXPRESS_SUMMARY = {
  15: '3 cartes + 1 exercice',
  30: '4 cartes + 2 exercices',
  45: '5 cartes + 3 exercices'
};
const EXPRESS_ICON = { 15: '⚡', 30: '🎯', 45: '🔥' };

const STEP_ROLE_TITLE = {
  court: 'Exercice court',
  reprise: 'Reprise d\'un exercice',
  application: 'Exercice d\'application',
  erreur: 'Reprise d\'une erreur',
  progressif: 'Exercice progressif'
};

// ------------------------------------------------------------------
// État du module (conservé quand on change de page : on reprend la séance)
// ------------------------------------------------------------------
let run = null;            // séance express en cours
let selectedTileId = null; // tuile sélectionnée dans la matrice
let homeNotice = '';

// ------------------------------------------------------------------
// Utilitaires
// ------------------------------------------------------------------
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatHours(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h${m.toString().padStart(2, '0')}` : `${h}h`;
}

function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;
}

function plural(n, one, many) {
  return n > 1 ? many : one;
}

function stars(n) {
  const d = Math.max(0, Math.min(3, Number(n) || 0));
  return '★'.repeat(d) + '☆'.repeat(3 - d);
}

function statusBadge(statut) {
  const s = STATUS[statut] || STATUS.todo;
  return `<span class="badge ${s.cls}">${s.label}</span>`;
}

function isDue(prog, today) {
  return Boolean(prog.nextReviewDate && prog.nextReviewDate <= today);
}

// ------------------------------------------------------------------
// POINT D'ENTRÉE
// ------------------------------------------------------------------
export function renderDashboard(container, rerenderMath) {
  if (run) {
    renderRun(container, rerenderMath);
  } else {
    renderHome(container, rerenderMath);
  }
}

// ==================================================================
// ACCUEIL
// ==================================================================

function syncLineHTML() {
  const st = getSyncStatus();
  if (!st.configured) return '';
  if (!st.loggedIn) {
    return '<p class="small"><button type="button" class="link-btn" id="sync-login-link">☁️ Connecte-toi pour synchroniser tes appareils</button></p>';
  }
  const when = st.lastSyncAt
    ? new Date(st.lastSyncAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : null;
  if (st.state === 'syncing') return '<p class="small muted">☁️ Synchronisation…</p>';
  if (st.state === 'offline') return '<p class="small muted">☁️ Hors-ligne : synchronisation reportée</p>';
  if (st.state === 'error') return `<p class="small" style="color: var(--status-review);">☁️ Synchro : ${esc(st.error)}</p>`;
  return `<p class="small muted">☁️ ${when ? `Synchronisé à ${when}` : 'Synchronisation activée'}</p>`;
}

function heroHTML(ctx) {
  const { pace, month, week, catchUp, phase } = ctx;
  const isBefore = phase === 'before';

  const phaseNote = isBefore
    ? `<p class="small muted" style="margin-bottom: 0.75rem;">Le planning démarre le 1er décembre (dans ${ctx.daysToStart} ${plural(ctx.daysToStart, 'jour', 'jours')}). Voici la semaine 1 en avant-première.</p>`
    : phase === 'after'
      ? `<p class="small muted" style="margin-bottom: 0.75rem;">Le planning s'est terminé le 28 février 2027. Utilise les séances express pour consolider.</p>`
      : '';

  const paceLabel = isBefore && pace.status !== 'ahead' ? 'Avant le démarrage' : pace.label;
  const paceClass = isBefore && pace.status !== 'ahead' ? 'ontrack' : pace.status;
  const paceIcon = isBefore && pace.status !== 'ahead' ? '🗓️' : PACE_ICON[pace.status];

  const weekNotionsHTML = week.items.length === 0
    ? '<p class="muted">Aucune notion prévue cette semaine.</p>'
    : week.items.map(item => `
        <div class="week-chapter">
          <div class="week-chapter-title">
            <span>${item.chapitre.titre}</span>
            <small class="muted">${item.domaine.titre}</small>
          </div>
          <ul class="week-notions">
            ${item.notions.map(n => `
              <li class="week-notion" data-open-notion="${n.id}">
                <span>${n.titre}</span>
                ${statusBadge(store.getNotionProgress(n.id).statut)}
              </li>`).join('')}
          </ul>
        </div>`).join('');

  const catchUpHTML = catchUp.length === 0 ? '' : `
    <h3 style="font-size: 1rem; margin: 1.25rem 0 0.5rem;">Rattrapage prioritaire</h3>
    ${catchUp.map(g => `
      <div class="week-chapter is-catchup">
        <div class="week-chapter-title">
          <span>${g.chapitre.titre}</span>
          <span class="badge badge-catchup">Rattrapage prioritaire • S${g.weekNumber}</span>
        </div>
        <ul class="week-notions">
          ${g.notions.map(n => `
            <li class="week-notion" data-open-notion="${n.id}">
              <span>${n.titre}</span>
              ${statusBadge(store.getNotionProgress(n.id).statut)}
            </li>`).join('')}
        </ul>
      </div>`).join('')}
  `;

  const recalcInfo = store.getPlanning().recalculeLe
    ? `<span class="small muted">Dernier recalcul : ${formatDateShort(store.getPlanning().recalculeLe)}</span>`
    : '';

  const comp = ctx.weekCompletion;

  return `
    <div class="card week-hero">
      <div class="week-hero-head">
        <div>
          <h2>Semaine ${ctx.weekNumber}/${WEEKS_COUNT}</h2>
          <span class="week-dates">${ctx.weekRangeLabel}</span>
        </div>
        <span class="pace-badge pace-${paceClass}">${paceIcon} ${paceLabel}</span>
      </div>

      ${phaseNote}

      <div class="month-goal">
        <span>Objectif ${month.objectifLabel} : <strong>${month.targetPercent} % du programme</strong></span>
        <span class="muted">Atteint aujourd'hui : ${pace.realPercent} % (${pace.real}/${pace.total} notions vues)</span>
      </div>

      <div class="pace-compare">
        <div class="kpi-card card" style="padding: 0.75rem 1rem; box-shadow: none;">
          <span class="kpi-label">Avancement réel</span>
          <div class="kpi-value">${pace.realPercent} %</div>
        </div>
        <div class="kpi-card card" style="padding: 0.75rem 1rem; box-shadow: none;">
          <span class="kpi-label">Attendu aujourd'hui</span>
          <div class="kpi-value">${pace.expectedPercent} %</div>
        </div>
      </div>

      <div style="margin: 1rem 0 0.25rem;" class="row-between small">
        <strong>À traiter cette semaine</strong>
        <span class="muted">${comp.seen}/${comp.total} notions vues</span>
      </div>
      <div class="week-bar" style="margin-bottom: 0.9rem;">
        <div class="week-bar-seen" style="width: ${comp.seenPercent}%"></div>
        <div class="week-bar-mastered" style="width: ${comp.masteredPercent}%"></div>
      </div>

      ${weekNotionsHTML}
      ${catchUpHTML}

      ${phase !== 'before' ? `
        <div class="row" style="margin-top: 1rem;">
          <button type="button" class="btn-secondary" id="btn-recalc">🔄 Recalculer le planning à partir d'aujourd'hui</button>
          ${recalcInfo}
        </div>` : ''}
    </div>
  `;
}

function expressLauncherHTML() {
  const target = store.getPreference('cibleSeance') || 'semaine';
  return `
    <div class="card express-launcher">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.25rem;">Lancer une séance guidée</h2>
      <p class="small muted">Un parcours chronométré, sans rien choisir : cartes de cours puis exercices.</p>
      ${homeNotice ? `<p class="small" style="color: var(--status-review); margin-top: 0.5rem;">${homeNotice}</p>` : ''}

      <div class="express-targets">
        <div class="segmented" role="group" aria-label="Contenu de la séance">
          <button type="button" data-target="semaine" class="${target === 'semaine' ? 'active' : ''}">📅 Planning de la semaine</button>
          <button type="button" data-target="revisions" class="${target === 'revisions' ? 'active' : ''}">🔁 Révisions dues / Erreurs</button>
        </div>
      </div>

      <div class="express-buttons">
        ${EXPRESS_DURATIONS.map(m => `
          <button type="button" class="btn-express" data-minutes="${m}">
            <span>${EXPRESS_ICON[m]} ${m} min</span>
            <small>${EXPRESS_SUMMARY[m]}</small>
          </button>`).join('')}
      </div>
    </div>
  `;
}

function dueHTML(dueNotions, dueExercises) {
  if (dueNotions.length + dueExercises.length === 0) {
    return `<p class="muted" style="font-size: 0.95rem;">Aucune révision programmée n'est en retard aujourd'hui. Tu peux avancer sur la semaine en cours !</p>`;
  }
  return `
    <ul class="notion-list" style="border-top: none;">
      ${dueNotions.map(item => `
        <li class="notion-item" style="padding-left: 0; padding-right: 0;" data-open-notion="${item.notion.id}">
          <div>
            <span class="chapter-domain-tag">Notion • ${item.domaineTitre}</span>
            <strong>${item.notion.titre}</strong>
          </div>
          <span class="badge badge-progress">À réviser</span>
        </li>`).join('')}
      ${dueExercises.map(item => `
        <li class="notion-item" style="padding-left: 0; padding-right: 0;" data-open-exo="${item.exo.id}">
          <div>
            <span class="chapter-domain-tag">Exercice • ${item.exo.type}</span>
            <strong>${item.exo.titre}</strong>
          </div>
          <span class="badge badge-review">À refaire</span>
        </li>`).join('')}
    </ul>
  `;
}

function matrixHTML(today) {
  const domainsHTML = store.programme.domaines.map(domaine => `
    <div class="matrix-domain">
      <h3>${domaine.titre}</h3>
      ${domaine.chapitres.map(chapitre => `
        <div class="matrix-chapter">
          <span class="matrix-chapter-title">${chapitre.titre}</span>
          <div class="matrix-grid">
            ${chapitre.notions.map(n => {
              const prog = store.getNotionProgress(n.id);
              const due = isDue(prog, today);
              const label = (STATUS[prog.statut] || STATUS.todo).label;
              return `<button type="button" class="tile status-${prog.statut} ${due ? 'is-due' : ''} ${selectedTileId === n.id ? 'is-selected' : ''}"
                        data-notion-id="${n.id}" title="${esc(n.titre)} — ${label}${due ? ' (révision due)' : ''}"
                        aria-label="${esc(n.titre)} — ${label}"></button>`;
            }).join('')}
          </div>
        </div>`).join('')}
    </div>`).join('');

  return `
    <details class="card" open id="matrix-details">
      <summary style="font-weight: 600; cursor: pointer; font-size: 1.05rem;">🧭 Matrice de maîtrise</summary>
      <div class="matrix-legend" style="margin-top: 0.75rem;">
        <span><i class="legend-swatch" style="background: var(--tile-todo)"></i> Non vu</span>
        <span><i class="legend-swatch" style="background: var(--tile-review)"></i> À revoir</span>
        <span><i class="legend-swatch" style="background: var(--tile-progress)"></i> En cours</span>
        <span><i class="legend-swatch" style="background: var(--tile-mastered)"></i> Maîtrisé</span>
        <span><i class="legend-swatch" style="background: #f59e0b; border-radius: 50%"></i> Révision due</span>
      </div>
      ${domainsHTML}
      <div id="tile-popover" class="tile-popover ${selectedTileId ? '' : 'hidden'}"></div>
    </details>
  `;
}

function roadmapHTML(ctx) {
  const months = getMonths(ctx.schedule);
  const monthsHTML = months.map(month => {
    const monthTotal = month.weeks.reduce((a, w) => a + w.total, 0);
    const monthSeen = month.weeks.reduce((a, w) => a + getWeekCompletion(w).seen, 0);
    const isCurrentMonth = month.key === ctx.month.key;

    const weeksHTML = month.weeks.map(week => {
      const comp = getWeekCompletion(week);
      const isCurrent = ctx.phase !== 'before' && week.number === ctx.weekNumber;
      const isPast = ctx.phase !== 'before' && week.number < ctx.weekNumber;
      return `
        <div class="roadmap-week ${isCurrent ? 'is-current' : ''} ${isPast ? 'is-past' : ''}">
          <div class="roadmap-week-head">
            <strong>Semaine ${week.number} — ${formatRange(week.startDate, week.endDate)} ${isCurrent ? '• en cours' : ''}</strong>
            <span class="muted">${comp.seen}/${comp.total} notions</span>
          </div>
          <ul class="roadmap-week-chapters">
            ${week.items.map(it => `<li>${it.chapitre.titre} <small>(${it.notions.length} ${plural(it.notions.length, 'notion', 'notions')})</small></li>`).join('') || '<li>—</li>'}
          </ul>
          <div class="week-bar" aria-label="Complétion de la semaine ${week.number} : ${comp.seenPercent} %">
            <div class="week-bar-seen" style="width: ${comp.seenPercent}%"></div>
            <div class="week-bar-mastered" style="width: ${comp.masteredPercent}%"></div>
          </div>
        </div>`;
    }).join('');

    return `
      <details class="roadmap-month" ${isCurrentMonth ? 'open' : ''}>
        <summary>
          <span class="roadmap-summary-title">${month.label}</span>
          <span class="small muted">${monthSeen}/${monthTotal} vues • objectif ${month.targetPercent} %</span>
        </summary>
        ${weeksHTML}
      </details>`;
  }).join('');

  const planning = store.getPlanning();
  return `
    <div class="card">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.25rem;">🗺️ Feuille de route — 13 semaines</h2>
      <p class="small muted" style="margin-bottom: 0.75rem;">Du 1er décembre 2026 au 28 février 2027. Barre bleue : notions vues ; verte : maîtrisées.</p>
      ${monthsHTML}
      <div class="row" style="margin-top: 0.75rem;">
        <label for="plan-mode" class="small"><strong>Ordre des chapitres</strong></label>
        <select id="plan-mode" class="select-control">
          ${Object.entries(PLAN_MODES).map(([key, label]) => `<option value="${key}" ${planning.mode === key ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        ${planning.assignment ? '<button type="button" class="btn-secondary" id="btn-reset-plan">Revenir au planning initial</button>' : ''}
      </div>
    </div>
  `;
}

function renderHome(container, rerenderMath) {
  const today = todayISO();
  const stats = store.getStats();
  const ctx = getTodayContext(today);
  const { dueNotions, dueExercises } = store.getDueReviews();
  const totalDue = dueNotions.length + dueExercises.length;
  const weeklyPercent = stats.weeklyGoal > 0 ? Math.min(100, Math.round((stats.weeklyMinutes / stats.weeklyGoal) * 100)) : 0;

  const domainOptions = store.programme.domaines
    .map(d => `<option value="${d.id}">${d.titre}</option>`)
    .join('');

  const domainsHTML = stats.domainStats.map(d => `
    <div style="margin-bottom: 1rem;">
      <div style="display: flex; justify-content: space-between; font-size: 0.9rem; font-weight: 500; gap: 0.5rem;">
        <span>${d.titre}</span>
        <span>${d.mastered} / ${d.total} (${d.percent}%)</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill success" style="width: ${d.percent}%"></div>
      </div>
    </div>
  `).join('');

  const nomad = stats.nomade;
  const nomadSub = nomad.totalAnswers > 0
    ? `${nomad.totalAnswers} réponses • série de ${nomad.serie} ${plural(nomad.serie, 'jour', 'jours')}`
    : 'Révise sans papier dans les transports';

  container.innerHTML = `
    <div class="page-header">
      <h1>Tableau de bord</h1>
      <p>Suivi guidé de ta préparation au CAPES externe 2027.</p>
      ${syncLineHTML()}
    </div>

    ${heroHTML(ctx)}
    ${expressLauncherHTML()}

    <div class="kpi-grid">
      <div class="card kpi-card">
        <span class="kpi-label">Objectif cette semaine</span>
        <div class="kpi-value">${formatHours(stats.weeklyMinutes)} <span style="font-size: 1rem; font-weight: 400; color: var(--text-muted);">/ ${formatHours(stats.weeklyGoal)}</span></div>
        <div class="progress-track"><div class="progress-fill" style="width: ${weeklyPercent}%"></div></div>
      </div>

      <div class="card kpi-card">
        <span class="kpi-label">Maîtrise du programme</span>
        <div class="kpi-value">${stats.globalPercent}%</div>
        <span class="kpi-sub">${stats.masteredNotions} maîtrisées • ${stats.progressNotions} en cours sur ${stats.totalNotions}</span>
      </div>

      <div class="card kpi-card">
        <span class="kpi-label">Révisions du jour</span>
        <div class="kpi-value">${totalDue}</div>
        <span class="kpi-sub">${stats.activeErrorsCount} ${plural(stats.activeErrorsCount, 'erreur active', 'erreurs actives')} dans le carnet</span>
      </div>

      <div class="card kpi-card" style="cursor: pointer;" id="kpi-nomad" role="button" tabindex="0">
        <span class="kpi-label">🚇 Mode Nomade</span>
        <div class="kpi-value" style="font-size: 1.2rem;">Réviser sans papier</div>
        <span class="kpi-sub">${nomadSub}</span>
      </div>
    </div>

    <div class="grid-auto">
      <div class="card">
        <h2 style="font-size: 1.1rem; margin-bottom: 0.75rem;">📅 Révisions dues aujourd'hui (répétition espacée)</h2>
        ${dueHTML(dueNotions, dueExercises)}
      </div>

      <div class="card">
        <h2 style="font-size: 1.1rem; margin-bottom: 1rem;">Avancement par domaine</h2>
        ${domainsHTML}
      </div>
    </div>

    ${matrixHTML(today)}
    ${roadmapHTML(ctx)}

    <div class="card">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.25rem;">Enregistrer une séance de travail</h2>
      <p style="font-size: 0.85rem; color: var(--text-muted);">Note le temps passé à réviser ou faire des exercices en dehors des séances guidées.</p>
      <form id="add-session-form" class="session-form">
        <select id="session-domain" class="select-control" required>${domainOptions}</select>
        <select id="session-duration" class="select-control">
          <option value="30">30 min</option>
          <option value="45">45 min</option>
          <option value="60" selected>1h00</option>
          <option value="90">1h30</option>
          <option value="120">2h00</option>
        </select>
        <input type="text" id="session-note" class="input-control" placeholder="Ex : Fiche groupes + 2 exercices">
        <button type="submit" class="btn-primary">+ Ajouter</button>
      </form>
    </div>
  `;

  bindHome(container, rerenderMath);
  if (selectedTileId) fillPopover(rerenderMath);
  rerenderMath();
}

function bindHome(container, rerenderMath) {
  const rerender = () => renderDashboard(container, rerenderMath);

  const syncLink = document.getElementById('sync-login-link');
  if (syncLink) syncLink.addEventListener('click', () => store.navigate('parametres'));

  // Accès direct aux notions / exercices
  container.querySelectorAll('[data-open-notion]').forEach(el => {
    el.addEventListener('click', () => {
      store.navigate('programme', { type: 'notion', id: el.dataset.openNotion });
    });
  });
  container.querySelectorAll('[data-open-exo]').forEach(el => {
    el.addEventListener('click', () => {
      store.navigate('exercices', { type: 'exercise', id: el.dataset.openExo });
    });
  });

  const kpiNomad = document.getElementById('kpi-nomad');
  const goNomad = () => store.navigate('nomade');
  kpiNomad.addEventListener('click', goNomad);
  kpiNomad.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goNomad(); } });

  // Planning
  const btnRecalc = document.getElementById('btn-recalc');
  if (btnRecalc) {
    btnRecalc.addEventListener('click', () => {
      if (!window.confirm('Redistribuer les notions non vues sur les semaines restantes jusqu\'au 28 février 2027 ?')) return;
      const res = recalculateSchedule();
      homeNotice = '';
      rerender();
      window.scrollTo(0, 0);
      console.info(`Planning recalculé : ${res.redistributed} notions sur ${res.weeksLeft} semaines.`);
    });
  }
  const btnReset = document.getElementById('btn-reset-plan');
  if (btnReset) {
    btnReset.addEventListener('click', () => {
      if (!window.confirm('Revenir au planning initial (annule le recalcul) ?')) return;
      resetSchedule();
      rerender();
    });
  }
  document.getElementById('plan-mode').addEventListener('change', (e) => {
    if (e.target.value === store.getPlanning().mode) return;
    if (!window.confirm('Changer l\'ordre des chapitres réinitialise le planning (et annule un éventuel recalcul). Continuer ?')) {
      e.target.value = store.getPlanning().mode;
      return;
    }
    setPlanMode(e.target.value);
    rerender();
  });

  // Séances express
  container.querySelectorAll('[data-target]').forEach(btn => {
    btn.addEventListener('click', () => {
      store.setPreference('cibleSeance', btn.dataset.target);
      rerender();
    });
  });
  container.querySelectorAll('[data-minutes]').forEach(btn => {
    btn.addEventListener('click', () => startSession(Number(btn.dataset.minutes), container, rerenderMath));
  });

  // Matrice
  container.querySelectorAll('.tile').forEach(tile => {
    tile.addEventListener('click', () => {
      selectedTileId = tile.dataset.notionId;
      container.querySelectorAll('.tile.is-selected').forEach(t => t.classList.remove('is-selected'));
      tile.classList.add('is-selected');
      fillPopover(rerenderMath);
    });
  });

  // Enregistrement manuel d'une séance
  document.getElementById('add-session-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const domain = document.getElementById('session-domain').value;
    const duration = document.getElementById('session-duration').value;
    const note = document.getElementById('session-note').value.trim();
    store.addSession(duration, domain, note);
    rerender();
  });
}

function fillPopover(rerenderMath) {
  const pop = document.getElementById('tile-popover');
  if (!pop) return;
  const found = selectedTileId ? store.findNotionById(selectedTileId) : null;
  if (!found) {
    pop.classList.add('hidden');
    return;
  }

  const { notion, chapitre, domaine } = found;
  const prog = store.getNotionProgress(notion.id);
  const due = isDue(prog, todayISO());
  const exos = store.getExercisesForNotion(notion.id);
  const rank = { failed: 0, partial: 1, todo: 2, success: 3 };
  const bestExo = [...exos].sort((a, b) =>
    (rank[store.getExerciseProgress(a.id).dernierStatut] ?? 2) - (rank[store.getExerciseProgress(b.id).dernierStatut] ?? 2)
  )[0];

  pop.classList.remove('hidden');
  pop.innerHTML = `
    <div class="row-between">
      <div>
        <span class="chapter-domain-tag">${domaine.titre} • ${chapitre.titre}</span>
        <strong>${notion.titre}</strong>
      </div>
      ${statusBadge(prog.statut)}
    </div>
    <p class="small muted" style="margin: 0.5rem 0;">
      ${prog.nextReviewDate
        ? `Prochaine révision : ${formatDateShort(prog.nextReviewDate)}${due ? ' — <strong style="color: var(--status-review)">due aujourd\'hui</strong>' : ''}`
        : 'Aucune révision programmée (notion non commencée).'}
    </p>
    <div class="row">
      <button type="button" class="btn-primary" id="pop-open-notion">📖 Ouvrir la fiche</button>
      <button type="button" class="btn-secondary" id="pop-open-exo" ${bestExo ? '' : 'disabled'}>
        ✍️ ${bestExo ? `Faire un exercice (${exos.length})` : 'Aucun exercice associé'}
      </button>
      <button type="button" class="btn-secondary" id="pop-close" aria-label="Fermer">✕</button>
    </div>
  `;

  document.getElementById('pop-open-notion').addEventListener('click', () => {
    store.navigate('programme', { type: 'notion', id: notion.id });
  });
  const btnExo = document.getElementById('pop-open-exo');
  if (bestExo) {
    btnExo.addEventListener('click', () => store.navigate('exercices', { type: 'exercise', id: bestExo.id }));
  }
  document.getElementById('pop-close').addEventListener('click', () => {
    selectedTileId = null;
    document.querySelectorAll('.tile.is-selected').forEach(t => t.classList.remove('is-selected'));
    pop.classList.add('hidden');
  });
  rerenderMath();
}

// ==================================================================
// SÉANCE EXPRESS GUIDÉE
// ==================================================================

function elapsedSeconds() {
  if (!run) return 0;
  return (run.accMs + (run.runStart ? Date.now() - run.runStart : 0)) / 1000;
}

function startTimer() {
  if (!run || run.timerId || run.phase !== 'running') return;
  run.runStart = Date.now();
  run.timerId = setInterval(() => {
    const el = document.getElementById('run-timer');
    if (el && run) el.textContent = formatClock(elapsedSeconds());
  }, 1000);
  // Le routeur appelle cette fonction quand on quitte le tableau de bord : on met le chrono en pause
  store.viewCleanup = pauseTimer;
}

function pauseTimer() {
  if (!run || !run.timerId) return;
  clearInterval(run.timerId);
  run.accMs += Date.now() - run.runStart;
  run.runStart = null;
  run.timerId = null;
}

function newUiState() {
  return { revealed: false, level: 0, evaluated: null, causeSaved: null };
}

function startSession(minutes, container, rerenderMath) {
  const session = buildExpressSession({ minutes, target: store.getPreference('cibleSeance') || 'semaine' });
  if (session.steps.length === 0) {
    homeNotice = 'Impossible de composer une séance : aucune carte ni aucun exercice disponible pour le moment.';
    renderDashboard(container, rerenderMath);
    return;
  }
  homeNotice = '';
  run = {
    session,
    index: 0,
    phase: 'running',
    accMs: 0,
    runStart: null,
    timerId: null,
    results: { cards: {}, exercises: {} },
    ui: newUiState(),
    recap: null
  };
  renderDashboard(container, rerenderMath);
  window.scrollTo(0, 0);
}

function advance(container, rerenderMath) {
  run.index++;
  run.ui = newUiState();
  if (run.index >= run.session.steps.length) {
    finishRun(container, rerenderMath);
  } else {
    renderDashboard(container, rerenderMath);
    window.scrollTo(0, 0);
  }
}

function finishRun(container, rerenderMath) {
  pauseTimer();
  run.recap = finishExpressSession(run.session, { elapsedSeconds: elapsedSeconds(), results: run.results });
  run.phase = 'recap';
  renderDashboard(container, rerenderMath);
  window.scrollTo(0, 0);
}

function hasProgress() {
  return Object.keys(run.results.cards).length + Object.keys(run.results.exercises).length > 0;
}

function renderRun(container, rerenderMath) {
  if (run.phase === 'recap') {
    renderRecap(container, rerenderMath);
    return;
  }

  const { session } = run;
  const step = session.steps[run.index];
  const total = session.steps.length;

  const dots = session.steps.map((_, i) =>
    `<span class="session-step-dot ${i < run.index ? 'done' : i === run.index ? 'current' : ''}"></span>`
  ).join('');

  container.innerHTML = `
    <div class="session-shell">
      <div class="session-topbar">
        <div class="row-between">
          <div>
            <strong>${session.title}</strong>
            <span class="small muted" style="display: block;">Étape ${run.index + 1}/${total} • ~${step.minutes} min</span>
          </div>
          <div class="row">
            <span class="timer-bar">⏱️ <span id="run-timer">${formatClock(elapsedSeconds())}</span> / ${session.minutes}:00</span>
            <button type="button" class="btn-secondary" id="btn-quit-run">${hasProgress() ? 'Terminer' : 'Quitter'}</button>
          </div>
        </div>
        <div class="session-steps">${dots}</div>
      </div>

      ${run.index === 0 && session.warnings.length ? `<p class="small muted" style="margin-bottom: 0.75rem;">ℹ️ ${session.warnings.join(' ')}</p>` : ''}

      <div id="step-body">
        ${step.type === 'card' ? cardStepHTML(step) : exerciseStepHTML(step)}
      </div>
    </div>
  `;

  startTimer();
  bindRun(container, rerenderMath, step);
  rerenderMath();
}

function cardStepHTML(step) {
  const { card } = step;
  return `
    <div class="flip-card">${renderCardFace(card, run.ui.revealed)}</div>

    ${run.ui.revealed ? `
      <div class="self-eval">
        <button type="button" class="btn-eval eval-no" data-card-eval="no">❌ À revoir demain</button>
        <button type="button" class="btn-eval eval-yes" data-card-eval="yes">✅ Maîtrisé</button>
      </div>`
      : `<button type="button" class="btn-primary btn-wide" id="btn-reveal">Révéler la réponse</button>`}

    <p style="text-align: center; margin-top: 0.75rem;"><button type="button" class="link-btn small" id="btn-skip">Passer cette étape</button></p>
  `;
}

function exerciseStepHTML(step) {
  const exo = store.exercices.find(x => x.id === step.exoId);
  if (!exo) {
    return `<div class="card"><p>Exercice introuvable.</p></div>
      <button type="button" class="btn-primary btn-wide" id="btn-skip">Étape suivante</button>`;
  }

  const hints = (Array.isArray(exo.indices) ? exo.indices : []).slice(0, 2).filter(Boolean);
  // Boutons séquentiels : Indice 1 → Indice 2 → Rédaction complète
  const levels = [
    ...hints.map((h, i) => ({ label: i === 0 ? '💡 Indice 1' : '🧭 Indice 2', content: h, cls: '' })),
    { label: '✅ Voir la rédaction complète', content: exo.correction, cls: 'btn-solution', solution: true }
  ];

  const buttonsHTML = levels.map((lvl, i) => `
    <button type="button" class="btn-hint ${lvl.cls}" data-hint-level="${i}" ${run.ui.level === i ? '' : 'disabled'}>${lvl.label}</button>
  `).join('');

  const revealedHTML = levels.slice(0, run.ui.level).map(lvl => lvl.solution
    ? `<div class="correction-box"><h3 style="color: #047857; margin-bottom: 0.5rem;">Rédaction complète</h3><div>${lvl.content}</div></div>`
    : `<div class="hint-box">${lvl.content}</div>`
  ).join('');

  const ev = run.ui.evaluated;
  const evalHTML = ev ? '' : `
    <div style="margin-top: 1rem;">
      <span class="small"><strong>Comment ça s'est passé ?</strong></span>
      <div class="self-eval" style="grid-template-columns: repeat(3, 1fr); margin-top: 0.4rem;">
        <button type="button" class="btn-eval eval-no" data-exo-eval="failed">❌ Échoué</button>
        <button type="button" class="btn-eval" data-exo-eval="partial" style="border-color: var(--status-progress);">⚠️ Partiel</button>
        <button type="button" class="btn-eval eval-yes" data-exo-eval="success">✅ Réussi</button>
      </div>
    </div>`;

  const causeHTML = ev === 'failed' ? `
    <div class="cause-prompt">
      <strong class="small">Pourquoi ? (un clic pour l'ajouter au carnet d'erreurs)</strong>
      <div class="cause-chips">
        ${ERROR_CAUSES.map(c => `<button type="button" class="cause-chip ${run.ui.causeSaved === c.id ? 'active' : ''}" data-cause="${c.id}">${c.label}</button>`).join('')}
      </div>
      ${run.ui.causeSaved ? '<p class="small" style="margin-top: 0.5rem;">✅ Ajouté au carnet d\'erreurs.</p>' : ''}
    </div>` : '';

  const isLast = run.index === run.session.steps.length - 1;

  return `
    <div class="card">
      <div class="row-between">
        <span class="chapter-domain-tag">${STEP_ROLE_TITLE[step.role] || 'Exercice'}</span>
        <span class="small muted">${stars(exo.difficulte)} • ~${exo.dureeEstimeeMinutes} min</span>
      </div>
      <h2 style="font-size: 1.15rem; margin: 0.25rem 0;">${exo.titre}</h2>
      ${step.errorDescription ? `<div class="hint-box small"><strong>Ton erreur passée :</strong> ${esc(step.errorDescription)}</div>` : ''}
      <div class="exo-statement">${exo.enonce}</div>

      <div class="hint-steps">${buttonsHTML}</div>
      ${revealedHTML}
      ${evalHTML}
      ${causeHTML}
    </div>

    ${ev ? `<button type="button" class="btn-primary btn-wide" id="btn-next">${isLast ? 'Terminer la séance' : 'Étape suivante'}</button>` : ''}
    ${ev ? '' : '<p style="text-align: center;"><button type="button" class="link-btn small" id="btn-skip">Passer cette étape</button></p>'}
  `;
}

function bindRun(container, rerenderMath, step) {
  const next = () => advance(container, rerenderMath);
  const rerender = () => renderDashboard(container, rerenderMath);

  document.getElementById('btn-quit-run').addEventListener('click', () => {
    if (hasProgress()) {
      finishRun(container, rerenderMath);
    } else {
      if (!window.confirm('Abandonner la séance ? Aucun temps ne sera enregistré.')) return;
      pauseTimer();
      store.viewCleanup = null;
      run = null;
      rerender();
    }
  });

  const skip = document.getElementById('btn-skip');
  if (skip) skip.addEventListener('click', next);

  const nextBtn = document.getElementById('btn-next');
  if (nextBtn) nextBtn.addEventListener('click', next);

  // --- Cartes ---
  const reveal = document.getElementById('btn-reveal');
  if (reveal) {
    reveal.addEventListener('click', () => {
      run.ui.revealed = true;
      rerender();
    });
  }
  container.querySelectorAll('[data-card-eval]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mastered = btn.dataset.cardEval === 'yes';
      run.results.cards[step.card.id] = mastered;
      applyCardResult(step.card, mastered, 'express');
      next();
    });
  });

  // --- Exercices ---
  container.querySelectorAll('[data-hint-level]').forEach(btn => {
    btn.addEventListener('click', () => {
      run.ui.level = Number(btn.dataset.hintLevel) + 1;
      rerender();
    });
  });
  container.querySelectorAll('[data-exo-eval]').forEach(btn => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.exoEval;
      run.results.exercises[step.exoId] = val;
      run.ui.evaluated = val;
      store.setExerciseResult(step.exoId, val);
      rerender();
    });
  });
  container.querySelectorAll('[data-cause]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (run.ui.causeSaved) return; // une seule entrée par exercice
      const exo = store.exercices.find(x => x.id === step.exoId);
      if (store.addQuickError(exo, btn.dataset.cause)) {
        run.ui.causeSaved = btn.dataset.cause;
        rerender();
      }
    });
  });
}

function renderRecap(container, rerenderMath) {
  const r = run.recap;
  const weeklyPercent = r.weeklyGoal > 0 ? Math.min(100, Math.round((r.weeklyMinutes / r.weeklyGoal) * 100)) : 0;

  container.innerHTML = `
    <div class="session-shell">
      <div class="card session-recap">
        <div style="font-size: 2.5rem;">🎉</div>
        <div class="recap-big">${r.minutesLogged} min</div>
        <p class="muted">enregistrées dans ton suivi (séance de ${r.plannedMinutes} min)</p>
        <p style="margin-top: 0.75rem; font-weight: 600;">${r.message}</p>

        <div class="recap-stats">
          <div class="recap-stat"><strong>${r.cardsMastered}/${r.cardsReviewed}</strong><span class="small muted">cartes maîtrisées</span></div>
          <div class="recap-stat"><strong>${r.exercisesSuccess}/${r.exercisesDone}</strong><span class="small muted">exercices réussis</span></div>
          <div class="recap-stat"><strong>${formatHours(r.weeklyMinutes)}</strong><span class="small muted">cette semaine</span></div>
        </div>

        <div class="small muted" style="text-align: left;">Objectif hebdomadaire : ${formatHours(r.weeklyMinutes)} / ${formatHours(r.weeklyGoal)}</div>
        <div class="progress-track" style="margin-bottom: 1.25rem;"><div class="progress-fill" style="width: ${weeklyPercent}%"></div></div>

        <button type="button" class="btn-primary btn-wide" id="btn-close-recap">Retour au tableau de bord</button>
      </div>
    </div>
  `;

  document.getElementById('btn-close-recap').addEventListener('click', () => {
    store.viewCleanup = null;
    run = null;
    renderDashboard(container, rerenderMath);
    window.scrollTo(0, 0);
  });

  rerenderMath();
}