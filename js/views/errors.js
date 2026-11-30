import { store } from '../store.js';

// Types proposés à la saisie (les 4 premiers correspondent à la qualification rapide des exercices)
const ERROR_TYPES = [
  'Méthode inconnue',
  'Hypothèse oubliée / Rigueur',
  'Calcul',
  'Temps',
  'Oubli de théorème / hypothèse',
  'Raisonnement / Logique',
  'Rédaction / Rigueur',
  'Compréhension'
];

let filterType = 'all';
let filterDomain = 'all';
let showResolved = false;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderErrors(container, rerenderMath) {
  const errors = store.userState.erreurs;

  const filteredErrors = errors.filter(err => {
    if (!showResolved && err.resolved) return false;
    if (filterType !== 'all' && err.type !== filterType) return false;
    if (filterDomain !== 'all' && err.domaineId !== filterDomain) return false;
    return true;
  });

  const domainOptions = store.programme.domaines
    .map(d => `<option value="${d.id}">${d.titre}</option>`)
    .join('');

  // Les types déjà présents dans le carnet (anciens libellés compris) restent filtrables
  const knownTypes = [...new Set([...ERROR_TYPES, ...errors.map(e => e.type).filter(Boolean)])];

  // Répartition des erreurs actives par type
  const activeByType = {};
  errors.filter(e => !e.resolved).forEach(e => {
    activeByType[e.type] = (activeByType[e.type] || 0) + 1;
  });
  const summaryHTML = Object.keys(activeByType).length === 0 ? '' : `
    <div class="row" style="margin-bottom: 1rem; gap: 0.5rem;">
      ${Object.entries(activeByType)
        .sort((a, b) => b[1] - a[1])
        .map(([type, n]) => `<span class="badge badge-review">${esc(type)} : ${n}</span>`).join('')}
    </div>`;

  const listHTML = filteredErrors.map(err => {
    const domainObj = store.programme.domaines.find(d => d.id === err.domaineId);
    const exoObj = err.exoId ? store.exercices.find(e => e.id === err.exoId) : null;
    const notionObj = err.notionId ? store.findNotionById(err.notionId) : null;

    return `
      <div class="card" style="border-left: 4px solid ${err.resolved ? 'var(--status-mastered)' : 'var(--status-review)'}; opacity: ${err.resolved ? '0.75' : '1'};">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 0.5rem;">
          <div>
            <span class="chapter-domain-tag">
              ${domainObj ? domainObj.titre : esc(err.domaineId)} • ${esc(err.date)}
              ${exoObj ? ` • Exo : ${exoObj.titre}` : ''}
            </span>
            <span class="badge ${err.resolved ? 'badge-mastered' : 'badge-review'}" style="display: inline-block; margin-top: 0.25rem;">
              ${esc(err.type)}
            </span>
          </div>

          <div style="display: flex; gap: 0.5rem;">
            <button class="btn-secondary btn-toggle-err" data-id="${err.id}" style="padding: 0.35rem 0.7rem; font-size: 0.8rem;">
              ${err.resolved ? '↩️ Rouvrir' : '✅ Marquer résolue'}
            </button>
            <button class="btn-secondary btn-del-err" data-id="${err.id}" aria-label="Supprimer" style="padding: 0.35rem 0.6rem; font-size: 0.8rem; color: var(--status-review);">
              🗑️
            </button>
          </div>
        </div>

        <p style="margin-top: 0.75rem; white-space: pre-line;">${esc(err.description)}</p>

        ${(exoObj || notionObj) ? `
          <div class="row" style="margin-top: 0.75rem;">
            ${exoObj ? `<button type="button" class="btn-secondary btn-redo-exo" data-exo-id="${exoObj.id}" style="padding: 0.35rem 0.7rem; font-size: 0.82rem;">✍️ Refaire l'exercice</button>` : ''}
            ${notionObj ? `<button type="button" class="btn-secondary btn-see-notion" data-notion-id="${notionObj.notion.id}" style="padding: 0.35rem 0.7rem; font-size: 0.82rem;">📖 Revoir la leçon</button>` : ''}
          </div>` : ''}
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="page-header">
      <h1>Carnet d'erreurs</h1>
      <p>Capitalise sur tes blocages en exercices ou en annales pour ne plus perdre de points bêtement.</p>
    </div>

    ${summaryHTML}

    <!-- Formulaire d'ajout manuel (utile quand tu travailles sur papier) -->
    <details class="card" style="cursor: pointer;">
      <summary style="font-weight: 600; color: var(--primary);">+ Ajouter une erreur manuellement (annales, brouillon...)</summary>
      <form id="manual-error-form" style="margin-top: 1rem; display: flex; flex-direction: column; gap: 0.75rem; cursor: default;">
        <div style="display: flex; flex-wrap: wrap; gap: 0.75rem;">
          <select id="manual-err-domain" class="select-control">
            ${domainOptions}
          </select>
          <select id="manual-err-type" class="select-control">
            ${ERROR_TYPES.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
          </select>
        </div>
        <textarea id="manual-err-desc" class="notes-textarea" required
                  placeholder="Décris l'erreur commise et le réflexe à avoir la prochaine fois (tu peux utiliser $LaTeX$)..."></textarea>
        <div>
          <button type="submit" class="btn-primary">Enregistrer dans le carnet</button>
        </div>
      </form>
    </details>

    <!-- Filtres -->
    <div class="toolbar">
      <select id="filter-err-type" class="select-control">
        <option value="all" ${filterType === 'all' ? 'selected' : ''}>Tous les types d'erreurs</option>
        ${knownTypes.map(t => `<option value="${esc(t)}" ${filterType === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}
      </select>

      <select id="filter-err-domain" class="select-control">
        <option value="all" ${filterDomain === 'all' ? 'selected' : ''}>Tous les domaines</option>
        ${store.programme.domaines.map(d => `<option value="${d.id}" ${filterDomain === d.id ? 'selected' : ''}>${d.titre}</option>`).join('')}
      </select>

      <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
        <input type="checkbox" id="toggle-show-resolved" ${showResolved ? 'checked' : ''}>
        Afficher les erreurs déjà résolues
      </label>
    </div>

    <div>
      ${listHTML || '<p style="color: var(--text-muted);">Aucune erreur active à afficher.</p>'}
    </div>
  `;

  document.getElementById('manual-error-form').addEventListener('submit', (e) => {
    e.preventDefault();
    store.addError({
      domaineId: document.getElementById('manual-err-domain').value,
      type: document.getElementById('manual-err-type').value,
      description: document.getElementById('manual-err-desc').value.trim()
    });
    renderErrors(container, rerenderMath);
  });

  document.getElementById('filter-err-type').addEventListener('change', (e) => {
    filterType = e.target.value;
    renderErrors(container, rerenderMath);
  });

  document.getElementById('filter-err-domain').addEventListener('change', (e) => {
    filterDomain = e.target.value;
    renderErrors(container, rerenderMath);
  });

  document.getElementById('toggle-show-resolved').addEventListener('change', (e) => {
    showResolved = e.target.checked;
    renderErrors(container, rerenderMath);
  });

  container.querySelectorAll('.btn-toggle-err').forEach(btn => {
    btn.addEventListener('click', () => {
      store.toggleErrorResolved(btn.dataset.id);
      renderErrors(container, rerenderMath);
    });
  });

  container.querySelectorAll('.btn-del-err').forEach(btn => {
    btn.addEventListener('click', () => {
      store.deleteError(btn.dataset.id);
      renderErrors(container, rerenderMath);
    });
  });

  container.querySelectorAll('.btn-redo-exo').forEach(btn => {
    btn.addEventListener('click', () => {
      store.navigate('exercices', { type: 'exercise', id: btn.dataset.exoId });
    });
  });

  container.querySelectorAll('.btn-see-notion').forEach(btn => {
    btn.addEventListener('click', () => {
      store.navigate('programme', { type: 'notion', id: btn.dataset.notionId });
    });
  });

  rerenderMath();
}