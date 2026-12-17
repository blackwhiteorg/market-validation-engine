// Wiring between the site-creation wizard and template persistence (#519).
// The site is created once by the wizard; only the template save is retried, so
// retries can never create a duplicate site. `mve:site-created` is dispatched
// only after the template has been saved successfully.
import { persistCreatedSiteTemplate } from './template-persistence.js';

const saveError = (err) => ({
  code: err?.code || 'save_failed',
  message: err?.message || 'ذخیره قالب انجام نشد. دوباره تلاش کنید.',
  retryable: err?.retryable === true,
});

export function createSiteCreationFlow({ wizard, settingsApi, eventTarget = globalThis.window, onChange = () => {} } = {}) {
  if (!wizard || typeof wizard.submit !== 'function' || typeof wizard.getState !== 'function') throw new TypeError('wizard is required');
  if (!settingsApi || typeof settingsApi.saveTemplate !== 'function') throw new TypeError('settingsApi is required');
  if (!eventTarget || typeof eventTarget.dispatchEvent !== 'function') throw new TypeError('eventTarget.dispatchEvent is required');

  let saveState = { status: 'idle', error: null, site: null, savedSite: null };
  let inflight = null;
  const snapshot = () => ({
    ...saveState,
    error: saveState.error ? { ...saveState.error } : null,
    site: saveState.site ? { ...saveState.site } : null,
    savedSite: saveState.savedSite ? { ...saveState.savedSite } : null,
  });
  const emit = () => onChange(snapshot());

  function dispatchCreated(savedSite) {
    const event = typeof CustomEvent === 'function'
      ? new CustomEvent('mve:site-created', { detail: savedSite })
      : { type: 'mve:site-created', detail: savedSite };
    eventTarget.dispatchEvent(event);
  }

  async function persist(site) {
    saveState = { status: 'saving', error: null, site, savedSite: null };
    emit();
    try {
      const savedSite = await persistCreatedSiteTemplate({ site, api: settingsApi });
      saveState = { status: 'saved', error: null, site, savedSite };
      emit();
      dispatchCreated(savedSite);
      return savedSite;
    } catch (err) {
      saveState = { status: 'error', error: saveError(err), site, savedSite: null };
      emit();
      return null;
    }
  }

  function run(task) {
    if (inflight) return inflight;
    inflight = (async () => {
      try { return await task(); } finally { inflight = null; }
    })();
    return inflight;
  }

  return {
    getSaveState: snapshot,
    // Creates the site once, then persists the chosen template.
    submit() {
      return run(async () => {
        if (saveState.status === 'saved') return saveState.savedSite;
        if (saveState.site) return persist(saveState.site);
        const site = await wizard.submit();
        if (!site) return null;
        return persist(site);
      });
    },
    // Retries only the template save for the already-created site; never calls wizard.submit again.
    retrySave() {
      return run(async () => {
        if (!saveState.site || saveState.status === 'saved') return saveState.savedSite;
        return persist(saveState.site);
      });
    },
  };
}
