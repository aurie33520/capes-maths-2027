import { store } from '../store.js';
import { buildReflexQuiz, buildFlashDeck, buildTrapQuiz, applyCardResult } from '../session-builder.js';

// ------------------------------------------------------------------
// Mode Nomade : révisions sans papier ni crayon, utilisables à une main.
// L'état est conservé dans le module : si on change de page, on reprend où on s'était arrêté.
// ------------------------------------------------------------------

const MODES = {
  quiz: {
    icon: '🧠',
    label: 'Quel théorème utiliser ?',
    desc: 'Un énoncé, 4 choix : retrouve la bonne notion ou méthode.'
  },
  flash: {
    icon: '🃏',
    label: 'Théorèmes & définitions flash',
    desc: 'Rappel actif : devine l\'énoncé, révèle-le, auto-évalue-toi.'
  },
  pieges: {
    icon: '🪤',
    label: 'Chasse aux pièges',
    desc: 'Vrai ou faux ? Quantificateurs, séries, diagonalisation, topologie…'
  }
};

const COUNT_OPTIONS = [5, 10, 20];

let questionCount = 10;
let homeNotice = '';
let run = null; // { mode, items, index, answers[], startedAt, answered, choice, revealed, logged }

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

function plural(n, one, many) {
  return n > 1 ? many : one;
}

function buzz(ms = 20) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

function domainOfItem(item) {
  if (run.mode === 'flash') return item.domaineId;
  if (run.mode === 'quiz') {
    const exo = store.exercices.find(x => x.id === item.exoId);
    if (exo) return exo.domaineId;
  }
  return store.programme.domaines[0]?.id || 'algebre';
}

// ------------------------------------------------------------------
// POINT D'ENTRÉE
// ------------------------------------------------------------------
export function renderNomad(container, rerenderMath) {
  if (!run) {
    renderHome(container, rerenderMath);
  } else if (run.finished) {
    renderResult(container, rerenderMath);
  } else if (run.mode === 'quiz') {
    renderQuizScreen(container, rerenderMath);
  } else if (run.mode === 'flash') {
    renderFlashScreen(container, rerenderMath);
  } else {
    renderTrapScreen(container, rerenderMath);
  }
}

// ==================================================================
// ACCUEIL
// ==================================================================
function renderHome(container, rerenderMath) {
  const stats = store.getNomadStats();
  const dueCards = store.getDueFlashcardIds().length;

  const statsLine = stats.totalAnswers > 0
    ? `
      <div class="recap-stats" style="margin: 0.75rem 0 0;">
        <div class="recap-stat"><strong>${stats.serie}</strong><span class="small muted">${plural(stats.serie, 'jour', 'jours')} d'affilée</span></div>
        <div class="recap-stat"><strong>${stats.quizPercent ?? '–'}${stats.quizPercent !== null ? ' %' : ''}</strong><span class="small muted">réflexes</span></div>
        <div class="recap-stat"><strong>${stats.flashPercent ?? '–'}${stats.flashPercent !== null ? ' %' : ''}</strong><span class="small muted">cartes</span></div>
        <div class="recap-stat"><strong>${stats.piegesPercent ?? '–'}${stats.piegesPercent !== null ? ' %' : ''}</strong><span class="small muted">pièges</span></div>
      </div>`
    : '<p class="small muted">Lance une série : tes statistiques apparaîtront ici.</p>';

  container.innerHTML = `
    <div class="nomad-shell">
      <div>
        <h1 style="font-size: 1.5rem;">🚇 Mode Nomade</h1>
        <p class="muted small">Sans papier ni crayon, d'une seule main.</p>
      </div>

      ${homeNotice ? `<div class="nomad-feedback is-wrong">${homeNotice}</div>` : ''}

      <div class="nomad-modes">
        ${Object.entries(MODES).map(([key, m]) => `
          <button type="button" class="nomad-mode-btn" data-mode="${key}">
            <strong>${m.icon} ${m.label}</strong>
            <span>${m.desc}${key === 'flash' && dueCards > 0 ? ` <b style="color: var(--status-review);">• ${dueCards} ${plural(dueCards, 'carte due', 'cartes dues')}</b>` : ''}</span>
          </button>`).join('')}
      </div>

      <div class="row-between">
        <span class="small"><strong>Longueur de la série</strong></span>
        <div class="segmented" role="group" aria-label="Nombre de questions">
          ${COUNT_OPTIONS.map(n => `<button type="button" data-count="${n}" class="${questionCount === n ? 'active' : ''}">${n}</button>`).join('')}
        </div>
      </div>

      <div class="card" style="margin-bottom: 0;">
        <strong>Mes statistiques</strong>
        ${statsLine}
      </div>
    </div>
  `;

  container.querySelectorAll('[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => startRun(btn.dataset.mode, container, rerenderMath));
  });
  container.querySelectorAll('[data-count]').forEach(btn => {
    btn.addEventListener('click', () => {
      questionCount = Number(btn.dataset.count);
      renderNomad(container, rerenderMath);
    });
  });

  rerenderMath();
}

function startRun(mode, container, rerenderMath) {
  let items = [];
  if (mode === 'quiz') items = buildReflexQuiz({ count: questionCount });
  else if (mode === 'flash') items = buildFlashDeck({ count: questionCount });
  else items = buildTrapQuiz({ count: questionCount });

  if (items.length === 0) {
    homeNotice = mode === 'quiz'
      ? 'Pas assez d\'exercices avec notions associées pour générer ce quiz.'
      : 'Aucun contenu disponible pour ce mode pour le moment.';
    renderNomad(container, rerenderMath);
    return;
  }

  homeNotice = '';
  run = {
    mode,
    items,
    index: 0,
    answers: [],        // { item, correct }
    startedAt: Date.now(),
    answered: false,
    choice: null,
    revealed: false,
    finished: false,
    logged: false
  };
  renderNomad(container, rerenderMath);
  window.scrollTo(0, 0);
}

// ==================================================================
// ÉLÉMENTS COMMUNS
// ==================================================================
function topbarHTML() {
  const total = run.items.length;
  const done = run.answers.length;
  const score = run.answers.filter(a => a.correct).length;
  return `
    <div class="nomad-topbar">
      <button type="button" class="nomad-quit" id="btn-nomad-quit" aria-label="Quitter la série">✕</button>
      <div class="nomad-progress">
        <div class="progress-track" style="margin-top: 0;"><div class="progress-fill" style="width: ${Math.round((done / total) * 100)}%"></div></div>
      </div>
      <span class="small"><strong>${Math.min(run.index + 1, total)}/${total}</strong> • ✔ ${score}</span>
    </div>
  `;
}

function bindCommon(container, rerenderMath) {
  document.getElementById('btn-nomad-quit').addEventListener('click', () => {
    if (run.answers.length === 0) {
      run = null;
    } else if (window.confirm('Terminer la série maintenant et voir le bilan ?')) {
      run.finished = true;
    } else {
      return;
    }
    renderNomad(container, rerenderMath);
    window.scrollTo(0, 0);
  });
}

function goNext(container, rerenderMath) {
  run.index++;
  run.answered = false;
  run.choice = null;
  run.revealed = false;
  if (run.index >= run.items.length) run.finished = true;
  renderNomad(container, rerenderMath);
  window.scrollTo(0, 0);
}

function nextBarHTML() {
  const isLast = run.index === run.items.length - 1;
  return `
    <div class="nomad-action-bar">
      <button type="button" class="btn-primary btn-wide" id="btn-nomad-next">${isLast ? 'Voir le bilan' : 'Suivant'}</button>
    </div>
  `;
}

// ==================================================================
// MODE 1 — QCM RÉFLEXE
// ==================================================================
function renderQuizScreen(container, rerenderMath) {
  const q = run.items[run.index];
  const answered = run.answered;

  const optionsHTML = q.options.map((opt, i) => {
    let cls = '';
    if (answered) {
      if (opt.correct) cls = 'correct';
      else if (run.choice === i) cls = 'wrong';
      else cls = 'dim';
    }
    return `<button type="button" class="nomad-option ${cls}" data-opt="${i}" ${answered ? 'disabled' : ''}>${opt.label}</button>`;
  }).join('');

  const chosenCorrect = answered && q.options[run.choice]?.correct;
  const feedbackHTML = answered ? `
    <div class="nomad-feedback ${chosenCorrect ? 'is-correct' : 'is-wrong'}">
      <h3>${chosenCorrect ? '✅ Bien vu !' : '❌ Pas tout à fait'}</h3>
      ${chosenCorrect ? '' : `<p>Il fallait penser à : <strong>${q.correctLabel}</strong></p>`}
      <p class="small muted">Chapitre : ${q.chapitreTitre}</p>
      ${q.indice ? `<p style="margin-top: 0.5rem;">💡 <strong>Premier indice :</strong> ${q.indice}</p>` : ''}
      ${q.methodes.length ? `<p style="margin-top: 0.5rem;"><strong>🧭 Points clés de la méthode</strong></p><ul>${q.methodes.map(m => `<li>${m}</li>`).join('')}</ul>` : ''}
      <p style="margin-top: 0.5rem;"><button type="button" class="link-btn small" id="btn-open-exo">Ouvrir l'exercice complet</button></p>
    </div>` : '';

  container.innerHTML = `
    <div class="nomad-shell">
      ${topbarHTML()}
      <div class="nomad-question">
        <span class="nomad-q-label">Quelle notion ou méthode mobiliser ?</span>
        ${q.enonce}
      </div>
      <div class="nomad-options">${optionsHTML}</div>
      ${feedbackHTML}
      ${answered ? nextBarHTML() : ''}
    </div>
  `;

  bindCommon(container, rerenderMath);

  container.querySelectorAll('[data-opt]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.opt);
      const correct = Boolean(q.options[idx].correct);
      run.choice = idx;
      run.answered = true;
      run.answers.push({ item: q, correct });
      store.recordNomadResult('quiz', correct);
      if (!correct) buzz(40);
      renderQuizScreen(container, rerenderMath);
    });
  });

  const next = document.getElementById('btn-nomad-next');
  if (next) next.addEventListener('click', () => goNext(container, rerenderMath));

  const open = document.getElementById('btn-open-exo');
  if (open) open.addEventListener('click', () => store.navigate('exercices', { type: 'exercise', id: q.exoId }));

  rerenderMath();
}

// ==================================================================
// MODE 2 — THÉORÈMES & DÉFINITIONS FLASH
// ==================================================================
function renderFlashScreen(container, rerenderMath) {
  const card = run.items[run.index];

  container.innerHTML = `
    <div class="nomad-shell">
      ${topbarHTML()}
      <div class="flip-card">
        <span class="flip-kind">${card.kindLabel} • ${esc(card.chapitreTitre)}</span>
        <div class="flip-front">${card.front}</div>
        ${card.amorce ? `<div class="flip-amorce">${card.amorce}</div>` : ''}
        <p class="small muted" style="margin-top: 0.5rem;">Notion : ${card.notionTitre}</p>
        ${run.revealed ? `<div class="flip-back">${card.back}</div>` : ''}
      </div>

      <div class="nomad-action-bar">
        ${run.revealed ? `
          <div class="self-eval">
            <button type="button" class="btn-eval eval-no" data-flash-eval="no">❌ À revoir demain</button>
            <button type="button" class="btn-eval eval-yes" data-flash-eval="yes">✅ Maîtrisé</button>
          </div>`
          : '<button type="button" class="btn-primary btn-wide" id="btn-flash-reveal">Révéler l\'énoncé exact</button>'}
      </div>
    </div>
  `;

  bindCommon(container, rerenderMath);

  const reveal = document.getElementById('btn-flash-reveal');
  if (reveal) {
    reveal.addEventListener('click', () => {
      run.revealed = true;
      renderFlashScreen(container, rerenderMath);
    });
  }

  container.querySelectorAll('[data-flash-eval]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mastered = btn.dataset.flashEval === 'yes';
      run.answers.push({ item: card, correct: mastered });
      applyCardResult(card, mastered, 'nomade'); // met à jour la répétition espacée + les stats nomades
      goNext(container, rerenderMath);
    });
  });

  rerenderMath();
}

// ==================================================================
// MODE 3 — CHASSE AUX PIÈGES (VRAI / FAUX)
// ==================================================================
function renderTrapScreen(container, rerenderMath) {
  const t = run.items[run.index];
  const answered = run.answered;

  const optClass = (value) => {
    if (!answered) return '';
    if (t.vrai === value) return 'correct';
    return run.choice === value ? 'wrong' : 'dim';
  };

  const gotIt = answered && run.choice === t.vrai;
  const feedbackHTML = answered ? `
    <div class="nomad-feedback ${gotIt ? 'is-correct' : 'is-wrong'}">
      <h3>${gotIt ? '✅ Bien joué !' : '❌ Piège !'} — c'était ${t.vrai ? 'VRAI' : 'FAUX'}</h3>
      <p>${t.explication}</p>
    </div>` : '';

  container.innerHTML = `
    <div class="nomad-shell">
      ${topbarHTML()}
      <div class="nomad-question">
        <span class="nomad-q-label">${t.source === 'course' ? `Extrait de ton cours • ${esc(t.theme)} — cette phrase est-elle correcte ?` : `${esc(t.theme)} — vrai ou faux ?`}</span>
        ${t.texte}
      </div>

      <div class="nomad-vf">
        <button type="button" class="nomad-option ${optClass(true)}" data-vf="true" ${answered ? 'disabled' : ''}>✔ VRAI</button>
        <button type="button" class="nomad-option ${optClass(false)}" data-vf="false" ${answered ? 'disabled' : ''}>✘ FAUX</button>
      </div>

      ${feedbackHTML}
      ${answered ? nextBarHTML() : ''}
    </div>
  `;

  bindCommon(container, rerenderMath);

  container.querySelectorAll('[data-vf]').forEach(btn => {
    btn.addEventListener('click', () => {
      const choice = btn.dataset.vf === 'true';
      const correct = choice === t.vrai;
      run.choice = choice;
      run.answered = true;
      run.answers.push({ item: t, correct });
      store.recordNomadResult('pieges', correct);
      if (!correct) buzz(40);
      renderTrapScreen(container, rerenderMath);
    });
  });

  const next = document.getElementById('btn-nomad-next');
  if (next) next.addEventListener('click', () => goNext(container, rerenderMath));

  rerenderMath();
}

// ==================================================================
// BILAN
// ==================================================================
function renderResult(container, rerenderMath) {
  const total = run.answers.length;
  const good = run.answers.filter(a => a.correct).length;
  const percent = total > 0 ? Math.round((good / total) * 100) : 0;
  const minutes = Math.min(45, Math.max(1, Math.round((Date.now() - run.startedAt) / 60000)));

  const message = percent >= 80
    ? 'Très solide ! Tes réflexes sont bien en place.'
    : percent >= 50
      ? 'Bon début : les erreurs d\'aujourd\'hui sont les points gagnés de demain.'
      : 'Série difficile, mais c\'est exactement ce qu\'il fallait repérer. Rejoue-la pour ancrer.';

  const missed = run.answers.filter(a => !a.correct).slice(0, 6);
  const missedHTML = missed.length === 0 ? '' : `
    <div class="card" style="margin-bottom: 0;">
      <strong>À retenir</strong>
      <ul style="padding-left: 1.1rem; margin-top: 0.5rem;">
        ${missed.map(({ item }) => {
          if (run.mode === 'quiz') return `<li style="margin-bottom: 0.4rem;">${esc(item.titre)} → <strong>${item.correctLabel}</strong></li>`;
          if (run.mode === 'flash') return `<li style="margin-bottom: 0.4rem;">${item.front} <span class="muted">(${item.notionTitre})</span></li>`;
          return `<li style="margin-bottom: 0.4rem;">${item.texte}<br><small class="muted">${item.vrai ? 'Vrai' : 'Faux'} — ${item.explication}</small></li>`;
        }).join('')}
      </ul>
    </div>`;

  container.innerHTML = `
    <div class="nomad-shell">
      <div class="card nomad-score" style="margin-bottom: 0;">
        <div style="font-size: 2.2rem;">${percent >= 80 ? '🏆' : percent >= 50 ? '👍' : '💪'}</div>
        <div class="recap-big">${good}/${total}</div>
        <p class="muted">${MODES[run.mode].label}</p>
        <p style="margin-top: 0.5rem; font-weight: 600;">${message}</p>
      </div>

      ${missedHTML}

      <div class="card" style="margin-bottom: 0;">
        <div class="row-between">
          <div>
            <strong>Compter ce temps dans ta semaine ?</strong>
            <p class="small muted">${minutes} min de révision nomade.</p>
          </div>
          ${run.logged
            ? '<span class="badge badge-mastered">✅ Enregistré</span>'
            : `<button type="button" class="btn-secondary" id="btn-log-nomad">+ ${minutes} min</button>`}
        </div>
      </div>

      <div class="nomad-action-bar">
        <div class="self-eval">
          <button type="button" class="btn-eval" id="btn-nomad-home">Accueil Nomade</button>
          <button type="button" class="btn-primary" id="btn-nomad-replay" style="min-height: 56px;">🔁 Rejouer</button>
        </div>
      </div>
    </div>
  `;

  const log = document.getElementById('btn-log-nomad');
  if (log) {
    log.addEventListener('click', () => {
      store.addSession(minutes, domainOfItem(run.answers[0]?.item || run.items[0]), `Mode Nomade — ${MODES[run.mode].label}`, 'nomade');
      run.logged = true;
      renderResult(container, rerenderMath);
    });
  }

  document.getElementById('btn-nomad-home').addEventListener('click', () => {
    run = null;
    renderNomad(container, rerenderMath);
    window.scrollTo(0, 0);
  });

  document.getElementById('btn-nomad-replay').addEventListener('click', () => {
    const mode = run.mode;
    run = null;
    startRun(mode, container, rerenderMath);
  });

  rerenderMath();
}