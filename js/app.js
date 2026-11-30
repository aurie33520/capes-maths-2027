import { store } from './store.js';
import { renderSyllabus } from './views/syllabus.js';
import { renderDashboard } from './views/dashboard.js';
import { renderSettings } from './views/settings.js';
import { renderExercises } from './views/exercises.js';
import { renderErrors } from './views/errors.js';
import { renderMockExam } from './views/mock-exam.js';
import { renderNomad } from './views/nomad.js';
import { handleAuthRedirect, startSync } from './sync.js';

// Rendu KaTeX : à appeler après tout rendu DOM contenant des formules
function renderMath(container) {
  if (window.renderMathInElement) {
    window.renderMathInElement(container, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false }
      ],
      throwOnError: false
    });
  }
}

// Table des routes : route -> fonction de rendu (container, mathCallback)
const ROUTES = {
  dashboard: renderDashboard,
  nomade: renderNomad,
  programme: renderSyllabus,
  exercices: renderExercises,
  erreurs: renderErrors,
  sujets: renderMockExam,
  parametres: renderSettings
};

function renderLoadError(container) {
  container.innerHTML = `
    <div class="card" style="border-left: 4px solid var(--status-review);">
      <h2 style="font-size: 1.1rem; margin-bottom: 0.5rem;">Données du programme introuvables</h2>
      <p style="color: var(--text-muted); margin-bottom: 1rem;">
        Impossible de charger <code>data/programme.json</code> ou <code>data/exercices.json</code>
        (${store.loadError}). Vérifie ta connexion ou que l'application a déjà été ouverte une fois en ligne.
      </p>
      <button type="button" class="btn-primary" id="btn-reload">Réessayer</button>
    </div>
  `;
  document.getElementById('btn-reload').addEventListener('click', () => window.location.reload());
}

function router() {
  const requested = window.location.hash.slice(1);
  const route = ROUTES[requested] ? requested : 'dashboard';
  const viewContainer = document.getElementById('app-view');

  // Libère les ressources de la vue précédente (minuteurs de séance, etc.)
  if (typeof store.viewCleanup === 'function') {
    try { store.viewCleanup(); } catch (err) { console.warn('Nettoyage de vue :', err); }
  }
  store.viewCleanup = null;

  document.body.dataset.route = route;
  document.querySelectorAll('.nav-link').forEach(link => {
    const active = link.dataset.route === route;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  if (store.loadError) {
    renderLoadError(viewContainer);
    return;
  }

  const mathCallback = () => renderMath(viewContainer);
  ROUTES[route](viewContainer, mathCallback);
  window.scrollTo(0, 0);
}

async function bootstrap() {
  // Retour de la connexion Google : à traiter avant le routeur (les jetons sont dans le hash)
  await handleAuthRedirect();
  await store.init();
  router();
  startSync();
}

window.addEventListener('hashchange', router);

// Après une synchro qui a modifié les données locales : on rafraîchit l'accueil ou les réglages,
// sauf si une séance chronométrée est en cours (store.viewCleanup actif)
window.addEventListener('capes:sync-applied', () => {
  const route = window.location.hash.slice(1) || 'dashboard';
  if ((route === 'dashboard' || route === 'parametres') && !store.viewCleanup) router();
});
window.addEventListener('DOMContentLoaded', bootstrap);