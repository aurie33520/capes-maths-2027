import { store, todayISO } from '../store.js';
import { PLAN_MODES, setPlanMode, resetSchedule, formatDateShort } from '../planner.js';
import { getSyncStatus, onSyncStatus, signInWithGoogle, signOut, syncNow } from '../sync.js';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Carte « Synchronisation entre appareils » (se redessine seule quand l'état de la synchro change)
function renderSyncCard() {
  const card = document.getElementById('sync-card');
  if (!card) return;
  const st = getSyncStatus();

  let body;
  if (!st.configured) {
    body = `
      <p style="font-size: 0.9rem; color: var(--text-muted);">
        Synchronisation non configurée. Renseigne <code>SUPABASE_URL</code> et <code>SUPABASE_ANON_KEY</code>
        dans <code>js/sync-config.js</code> (voir <code>supabase/schema.sql</code>).
      </p>`;
  } else if (!st.loggedIn) {
    body = `
      <p style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 1rem;">
        Connecte-toi avec Google pour retrouver ta progression sur tous tes appareils. Les données sont fusionnées :
        rien n'est écrasé, et l'application reste utilisable hors-ligne.
      </p>
      <button type="button" class="btn-primary" id="btn-google-login">Se connecter avec Google</button>`;
  } else {
    const when = st.lastSyncAt
      ? new Date(st.lastSyncAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      : 'jamais';
    const line = st.state === 'syncing' ? '⏳ Synchronisation en cours…'
      : st.state === 'offline' ? `📴 ${esc(st.error)}`
      : st.state === 'error' ? `⚠️ ${esc(st.error)}`
      : `✅ Dernière synchronisation : ${when}`;
    body = `
      <p style="font-size: 0.9rem; margin-bottom: 0.25rem;">Connectée : <strong>${esc(st.email || 'compte Google')}</strong></p>
      <p style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 1rem;">${line}</p>
      <div style="display: flex; flex-wrap: wrap; gap: 0.75rem;">
        <button type="button" class="btn-primary" id="btn-sync-now" ${st.state === 'syncing' ? 'disabled' : ''}>🔄 Synchroniser maintenant</button>
        <button type="button" class="btn-secondary" id="btn-google-logout">Se déconnecter</button>
      </div>`;
  }

  card.innerHTML = `<h2 style="font-size: 1.1rem; margin-bottom: 0.5rem;">☁️ Synchronisation entre appareils</h2>${body}
    ${st.configured && !st.loggedIn && st.error ? `<p style="font-size: 0.85rem; color: var(--status-review); margin-top: 0.75rem;">${esc(st.error)}</p>` : ''}`;

  const login = document.getElementById('btn-google-login');
  if (login) login.addEventListener('click', () => signInWithGoogle());
  const now = document.getElementById('btn-sync-now');
  if (now) now.addEventListener('click', () => syncNow());
  const logout = document.getElementById('btn-google-logout');
  if (logout) {
    logout.addEventListener('click', async () => {
      if (!window.confirm('Se déconnecter ? Les données restent sur cet appareil mais ne seront plus synchronisées.')) return;
      await signOut();
    });
  }
}

export function renderSettings(container) {
  // Évite d'empiler les abonnements si la vue est redessinée
  if (typeof store.viewCleanup === 'function') store.viewCleanup();

  const state = store.userState;
  const currentHours = (state.objectifHebdoMinutes / 60).toFixed(1).replace('.0', '');
  const planning = store.getPlanning();
  const target = store.getPreference('cibleSeance') || 'semaine';

  const summary = {
    sessions: state.sessions.length,
    notions: Object.values(state.maitriseNotions).filter(n => n.statut && n.statut !== 'todo').length,
    exercices: Object.keys(state.historiqueExercices).length,
    erreurs: state.erreurs.length,
    cartes: Object.keys(state.cartes || {}).length
  };

  container.innerHTML = `
    <div class="page-header">
      <h1>Données & Réglages</h1>
      <p>Configure ton rythme de travail et sauvegarde ta progression.</p>
    </div>

    <div class="card">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.5rem;">Objectif hebdomadaire</h2>
      <p style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 1rem;">
        Définis le volume horaire que tu vises chaque semaine (recommandé : 5h à 8h).
      </p>
      <div style="display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center;">
        <input type="number" id="weekly-goal-input" class="input-control" style="max-width: 120px; min-width: 0;"
               min="1" max="40" step="0.5" value="${currentHours}">
        <span>heures / semaine</span>
        <button id="save-goal-btn" class="btn-primary">Enregistrer</button>
      </div>
      <p id="goal-feedback" style="color: var(--status-mastered); font-size: 0.85rem; margin-top: 0.5rem; display: none;">
        Objectif mis à jour !
      </p>
    </div>

    <div class="card">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.5rem;">Planning guidé & séances</h2>
      <p style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 1rem;">
        Rétro-planning du 1er décembre 2026 au 28 février 2027 (13 semaines).
        ${planning.recalculeLe ? `Dernier recalcul : ${formatDateShort(planning.recalculeLe)}.` : 'Aucun recalcul effectué.'}
      </p>

      <div style="display: flex; flex-direction: column; gap: 0.9rem;">
        <div>
          <label for="set-plan-mode" style="display: block; font-weight: 600; margin-bottom: 0.4rem;">Ordre des chapitres</label>
          <select id="set-plan-mode" class="select-control" style="max-width: 100%;">
            ${Object.entries(PLAN_MODES).map(([key, label]) => `<option value="${key}" ${planning.mode === key ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>

        <div>
          <span style="display: block; font-weight: 600; margin-bottom: 0.4rem;">Contenu par défaut des séances express</span>
          <div class="segmented" role="group" aria-label="Contenu par défaut des séances">
            <button type="button" data-target="semaine" class="${target === 'semaine' ? 'active' : ''}">📅 Planning de la semaine</button>
            <button type="button" data-target="revisions" class="${target === 'revisions' ? 'active' : ''}">🔁 Révisions dues / Erreurs</button>
          </div>
        </div>

        ${planning.assignment ? `
          <div>
            <button type="button" class="btn-secondary" id="btn-reset-plan">Revenir au planning initial (annuler le recalcul)</button>
          </div>` : ''}
      </div>
      <p id="plan-feedback" style="color: var(--status-mastered); font-size: 0.85rem; margin-top: 0.5rem; display: none;">Réglage enregistré.</p>
    </div>

    <div class="card" id="sync-card"></div>

    <div class="card">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.5rem;">Sauvegarde et transfert (JSON)</h2>
      <p style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 1rem;">
        Tes données sont stockées localement dans ce navigateur. Exporte régulièrement un fichier de sauvegarde pour éviter toute perte ou pour transférer ton avancement sur un autre appareil.
      </p>

      <p style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 1rem;">
        Version des données : <strong>${state.version}</strong> •
        ${summary.notions} notion(s) suivie(s) • ${summary.exercices} exercice(s) tenté(s) •
        ${summary.sessions} séance(s) • ${summary.erreurs} erreur(s) • ${summary.cartes} carte(s) de rappel
      </p>

      <div style="display: flex; flex-wrap: wrap; gap: 1rem; align-items: center;">
        <button id="btn-export" class="btn-primary">⬇️ Exporter ma sauvegarde (.json)</button>

        <label class="btn-secondary" style="display: inline-block;">
          ⬆️ Importer une sauvegarde
          <input type="file" id="input-import" accept=".json,application/json" style="display: none;">
        </label>
      </div>
      <p id="import-feedback" style="font-size: 0.85rem; margin-top: 0.75rem;"></p>
    </div>

    <div class="card">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.5rem;">Application hors-ligne</h2>
      <p style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 1rem;">
        Si l'application ne semble pas à jour après une mise à jour des fichiers, vide le cache hors-ligne : tes données de progression ne sont pas touchées.
      </p>
      <button id="btn-refresh-cache" class="btn-secondary">🔄 Mettre à jour l'application</button>
      <p id="cache-feedback" style="font-size: 0.85rem; margin-top: 0.75rem;"></p>
    </div>

    <div class="card" style="border-color: #fecaca;">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.5rem; color: var(--status-review);">Zone sensible</h2>
      <p style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 1rem;">
        Efface toute ta progression (notions, exercices, séances, erreurs, cartes). Si la synchronisation est active, tes autres appareils s'alignent aussi à leur prochaine synchro. Pense à exporter une sauvegarde avant.
      </p>
      <button id="btn-reset-all" class="btn-secondary" style="color: var(--status-review);">🗑️ Effacer toutes mes données</button>
    </div>
  `;

  renderSyncCard();
  store.viewCleanup = onSyncStatus(() => renderSyncCard());

  const flash = (id) => {
    const el = document.getElementById(id);
    el.style.display = 'block';
    setTimeout(() => { el.style.display = 'none'; }, 2500);
  };

  // Objectif hebdo
  document.getElementById('save-goal-btn').addEventListener('click', () => {
    const hours = parseFloat(document.getElementById('weekly-goal-input').value);
    if (hours > 0) {
      store.setWeeklyGoal(Math.round(hours * 60));
      flash('goal-feedback');
    }
  });

  // Planning & préférences
  document.getElementById('set-plan-mode').addEventListener('change', (e) => {
    if (e.target.value === store.getPlanning().mode) return;
    if (!window.confirm('Changer l\'ordre des chapitres réinitialise le planning (et annule un éventuel recalcul). Continuer ?')) {
      e.target.value = store.getPlanning().mode;
      return;
    }
    setPlanMode(e.target.value);
    renderSettings(container);
  });

  container.querySelectorAll('[data-target]').forEach(btn => {
    btn.addEventListener('click', () => {
      store.setPreference('cibleSeance', btn.dataset.target);
      renderSettings(container);
    });
  });

  const btnResetPlan = document.getElementById('btn-reset-plan');
  if (btnResetPlan) {
    btnResetPlan.addEventListener('click', () => {
      if (!window.confirm('Annuler le recalcul et revenir au planning initial ?')) return;
      resetSchedule();
      renderSettings(container);
    });
  }

  // Export JSON
  document.getElementById('btn-export').addEventListener('click', () => {
    store.exportData();
  });

  // Import JSON
  document.getElementById('input-import').addEventListener('change', (e) => {
    const input = e.target;
    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const feedback = document.getElementById('import-feedback');
      try {
        store.importData(event.target.result);
        renderSettings(container); // rafraîchit les compteurs
        const fb = document.getElementById('import-feedback');
        fb.style.color = 'var(--status-mastered)';
        fb.textContent = 'Sauvegarde restaurée avec succès !';
      } catch (err) {
        feedback.style.color = 'var(--status-review)';
        feedback.textContent = 'Erreur : ' + err.message;
      }
      input.value = ''; // permet de réimporter le même fichier
    };
    reader.readAsText(file);
  });

  // Mise à jour du cache hors-ligne
  document.getElementById('btn-refresh-cache').addEventListener('click', async () => {
    const fb = document.getElementById('cache-feedback');
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.unregister()));
      }
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      fb.style.color = 'var(--status-mastered)';
      fb.textContent = 'Cache vidé : rechargement…';
      setTimeout(() => window.location.reload(), 600);
    } catch (err) {
      fb.style.color = 'var(--status-review)';
      fb.textContent = 'Impossible de vider le cache : ' + err.message;
    }
  });

  // Réinitialisation complète (double confirmation)
  document.getElementById('btn-reset-all').addEventListener('click', () => {
    if (!window.confirm('Effacer TOUTE ta progression ? Cette action est irréversible.')) return;
    const answer = window.prompt('Pour confirmer, tape EFFACER :');
    if (answer !== 'EFFACER') return;
    store.resetAll(); // état par défaut v2.0 + date de réinitialisation (propagée aux autres appareils)
    syncNow();
    renderSettings(container);
  });
}