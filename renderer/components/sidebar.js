import { el } from '../dom.js';
import { setState } from '../store.js';
import { openExternal } from '../api.js';
import { showToast } from './toast.js';
import { DEFAULT_MODELS, VERTEBRA_MODELS, modelLabel } from '../data/models.js';
import { studyName } from '../data/labels.js';
import { sidebarText } from '../data/batch.js';
import { VERSION_LABEL } from '../data/version.js';
import { changePerformance, cancelProcessing, refreshProcessors } from '../processing.js';
import { progressTitle, progressDetail, processorChoices, processorNote } from '../data/processing.js';
import { demoToggleAvailable, demoStudiesShown, setDemoStudiesShown } from '../demo-studies.js';

const DOCS_URL = 'https://github.com/Feches/Spine-Contour#readme';

const MARK_SVG = '<svg width="26" height="22" viewBox="0 0 26 22"><path d="M 8 4 H 18 C 20.5 4 22 5.5 22 8 Q 20.6 11 22 14 C 22 16.5 20.5 18 18 18 H 8 C 5.5 18 4 16.5 4 14 Q 5.4 11 4 8 C 4 5.5 5.5 4 8 4 Z" fill="var(--accent)"></path><path d="M 7 1 H 19 C 22.5 1 25 3 25 6.5 Q 23.4 11 25 15.5 C 25 19 22.5 21 19 21 H 7 C 3.5 21 1 19 1 15.5 Q 2.6 11 1 6.5 C 1 3 3.5 1 7 1 Z" fill="none" stroke="var(--accent)" stroke-width="1.4"></path></svg>';

const CHEVRON_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6 L8 12 L14 18"></path></svg>';

const ICONS = {
  workspace: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7 C3.5 5.6 4.6 5 5.5 5 H9.5 L11.5 7.5 H18.5 C19.6 7.5 20.5 8.4 20.5 9.5 V17 C20.5 18.1 19.6 19 18.5 19 H5.5 C4.4 19 3.5 18.1 3.5 17 Z"></path></svg>',
  studies: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="4" width="14" height="4" rx="2"></rect><rect x="5" y="10" width="14" height="4" rx="2"></rect><rect x="5" y="16" width="14" height="4" rx="2"></rect></svg>',
  settings: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 8 H19.5"></path><circle cx="9.5" cy="8" r="2.6" fill="var(--well)"></circle><path d="M4 16 H19.5"></path><circle cx="15" cy="16" r="2.6" fill="var(--well)"></circle></svg>',
  docs: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5.5 C10 4 6.8 4 4.5 5 V18.5 C6.8 17.5 10 17.5 12 19 C14 17.5 17.2 17.5 19.5 18.5 V5 C17.2 4 14 4 12 5.5 Z"></path><path d="M12 5.5 V19"></path></svg>',
  // (Model training tab) a rising curve with its end point.
  training: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5 H20"></path><path d="M4.5 16 C9 15.5 11 11.5 13.5 9 C15 7.5 16.5 6.8 18 6.5"></path><circle cx="18.6" cy="6.4" r="1.9" fill="var(--well)"></circle></svg>',
  // The collapsed sidebar's open-study button (2026-09-12): one film, not the list's three bars.
  study: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3.5" width="14" height="17" rx="2"></rect><path d="M8.5 8.5 H15.5"></path><path d="M8.5 12 H15.5"></path><path d="M8.5 15.5 H12.5"></path></svg>',
};

function modelsBlock(state) {
  const choice = state.models || DEFAULT_MODELS;
  const vertebraChoice = el('div', { class: 'model-choice', role: 'group', 'aria-label': 'L1 to L5 model' },
    ...VERTEBRA_MODELS.map((model) => el('button', {
      type: 'button',
      class: 'model-choice-btn',
      disabled: Boolean(state.running || state.batch),
      'aria-pressed': choice.vertebrae === model.id ? 'true' : 'false',
      onClick: () => setState((current) => ({ models: { ...current.models, vertebrae: model.id } })),
    }, model.label)));
  const fixed = (label) => el('span', { class: 'model-fixed' }, label);
  return el('div', { class: 'sidebar-models' },
    el('div', { class: 'eyebrow' }, 'MODELS'),
    el('div', { class: 'sidebar-models-row' }, el('div', { class: 'sidebar-models-label' }, 'L1–L5'), vertebraChoice),
    el('div', { class: 'sidebar-models-row' }, el('div', { class: 'sidebar-models-label' }, 'FEMORAL HEADS'), fixed(modelLabel('femoral', choice.femoral) ?? '—')),
    el('div', { class: 'sidebar-models-row' }, el('div', { class: 'sidebar-models-label' }, 'S1 ENDPLATE'), fixed(modelLabel('s1', choice.s1) ?? '—')),
  );
}

function performanceBlock(state) {
  const settings = state.performance;
  const busy = Boolean(state.running || state.batch);
  const threads = el('select', { 'aria-label': 'Low-memory CPU threads',
    disabled: busy || settings.mode !== 'low-memory',
    onChange: (event) => changePerformance({ cpuThreads: Number(event.target.value) }) },
    ...[1, 2, 3, 4].map((n) => el('option', { value: String(n) }, `${n} CPU thread${n === 1 ? '' : 's'}`)));
  threads.value = String(settings.cpuThreads);
  // CPU, or a GPU the backend listed (docs/gpu-processing.md). A Windows or GPU-vendor
  // graphics preference cannot move this work; only this choice does.
  const choices = processorChoices(state.processors, settings.processor);
  const processor = el('select', { 'aria-label': 'Processor', disabled: busy,
    title: choices.find((choice) => choice.id === settings.processor)?.label ?? '',
    onChange: (event) => changePerformance({ processor: event.target.value }) },
    ...choices.map((choice) => el('option', { value: choice.id }, choice.label)));
  processor.value = settings.processor;
  return el('div', { class: 'sidebar-models processing-settings' },
    el('div', { class: 'eyebrow' }, 'PROCESSING'),
    el('div', { class: 'model-choice', role: 'group', 'aria-label': 'Processing mode' },
      ...[['standard', 'Standard'], ['low-memory', 'Low memory']].map(([mode, label]) => el('button', {
        type: 'button', class: 'model-choice-btn', disabled: busy,
        'aria-pressed': settings.mode === mode ? 'true' : 'false',
        onClick: () => changePerformance({ mode }),
      }, label))),
    threads,
    el('p', { class: 'processing-note' }, settings.mode === 'low-memory'
      ? 'Uses less memory and allows longer processing. Keeps the same model resolution.'
      : 'Keeps models loaded for faster repeated processing.'),
    el('div', { class: 'sidebar-models-label' }, 'PROCESSOR'),
    processor,
    el('p', { class: 'processing-note' }, processorNote(state.processors, settings.processor)),
    el('div', { class: 'sidebar-models-label' }, 'CROP LOCALIZER'),
    el('div', { class: 'model-choice', role: 'group', 'aria-label': 'Crop localizer' },
      ...[[true, 'On'], [false, 'Off']].map(([cropLocalizer, label]) => el('button', {
        type: 'button', class: 'model-choice-btn', disabled: busy,
        'aria-pressed': settings.cropLocalizer === cropLocalizer ? 'true' : 'false',
        onClick: () => changePerformance({ cropLocalizer }),
      }, label))),
    el('p', { class: 'processing-note' },
      'Lumbar films: finds the lumbar region on the film. Turn off to process the supplied lumbar image. Auto and full-spine films always use the region detector.'),
    el('div', { class: 'sidebar-models-label' }, 'TOOLBAR REMOVAL'),
    el('div', { class: 'model-choice', role: 'group', 'aria-label': 'Toolbar removal' },
      ...[[true, 'On'], [false, 'Off']].map(([toolbarRemoval, label]) => el('button', {
        type: 'button', class: 'model-choice-btn', disabled: busy,
        'aria-pressed': settings.toolbarRemoval === toolbarRemoval ? 'true' : 'false',
        onClick: () => changePerformance({ toolbarRemoval }),
      }, label))),
    el('p', { class: 'processing-note' },
      'Quickly removes detected bottom PACS toolbars before segmentation. Keeps uncertain images unchanged and preserves the original for calibration.'));
}

// (2026-09-10, studies-table spec 9) DEMO STUDIES: Show / Hide, development builds only. Built
// only when the main process allowed demos at all, which it does for `!app.isPackaged`: an
// installed build never renders this block, and its main-process write refuses too. `busy` is the
// processing block's rule plus a bulk delete; `deletingStudies` is in SIDEBAR_KEYS for it.
function demoBlock(state) {
  if (!demoToggleAvailable()) return null;
  const busy = Boolean(state.running || state.batch || state.deletingStudies);
  const shown = demoStudiesShown(state);
  return el('div', { class: 'sidebar-models demo-settings' },
    el('div', { class: 'sidebar-models-label' }, 'DEMO STUDIES'),
    el('div', { class: 'model-choice', role: 'group', 'aria-label': 'Demo studies' },
      ...[[true, 'Show'], [false, 'Hide']].map(([value, label]) => el('button', {
        type: 'button', class: 'model-choice-btn', disabled: busy,
        'data-demo-toggle': value ? 'show' : 'hide',
        'aria-pressed': shown === value ? 'true' : 'false',
        onClick: () => { setDemoStudiesShown(value); },
      }, label))),
    el('p', { class: 'processing-note' },
      'The nine compiled-in studies, for trying the interface. Development builds only; an installed build never has them.'));
}

function processingBlock(state) {
  if (!state.running) return null;
  const progress = state.runStage;
  const study = state.studies.find((item) => item.id === state.running);
  return el('div', { class: 'sidebar-processing', role: 'status', 'aria-live': 'polite' },
    el('div', { class: 'eyebrow' }, study ? studyName(study) : 'PROCESSING'),
    el('div', { class: 'processing-stage' }, progressTitle(progress)),
    el('div', { class: 'processing-note' }, progressDetail(progress)),
    el('button', { type: 'button', class: 'btn btn-small', disabled: Boolean(progress?.cancelling) || progress?.stage === 'saving',
      onClick: cancelProcessing }, 'Cancel processing'));
}

// Keep the live region and cancel control mounted while counts/heartbeats change.
export function updateProcessing(sidebar, state) {
  const card = sidebar?.querySelector('.sidebar-processing');
  if (!card) return;
  card.querySelector('.processing-stage').textContent = progressTitle(state.runStage);
  card.querySelector('.processing-note').textContent = progressDetail(state.runStage);
  card.querySelector('button').disabled = Boolean(state.runStage?.cancelling) || state.runStage?.stage === 'saving';
}

function navRow({ icon, label, subLabel, active, collapsed, onClick }) {
  const children = [el('span', { class: 'nav-icon', 'aria-hidden': 'true', innerHTML: icon })];
  if (!collapsed) {
    const textParts = [el('div', { class: 'nav-label' }, label)];
    if (subLabel) textParts.push(el('div', { class: 'nav-sublabel' }, subLabel));
    children.push(el('div', { class: 'nav-text' }, ...textParts));
  }
  return el('button', {
    type: 'button',
    class: `nav-row${active ? ' nav-row-active' : ''}`,
    'aria-label': label,
    onClick,
  }, ...children);
}

function workspaceStatus(state) {
  if (!state.wsFolder) return 'NOT SET';
  return `${state.wsFiles.length} FILMS · ${state.wsCsvRows.length} ROWS`;
}

// The card is the sidebar's way back to the open study, so it is a real control, built like
// navRow above. It patches `screen` ONLY: openId does not change, so screens/studies.js's
// FRESH_VIEW reset does not apply and components/viewer.js re-applies the stored zoom/pan --
// the user returns to the view they left. No aria-label when expanded: the three children
// already name it, and one would hide the view/patient line from a screen reader. Collapsed
// (2026-09-12), the card is an icon-only button like the nav rows -- the 64px sidebar cannot hold
// a filename -- with the name in its title and its accessible name, so the way back survives.
function openStudyCard(state, collapsed) {
  if (!state.openId) return null;
  const study = state.studies.find((item) => item.id === state.openId);
  if (!study) return null;
  const onClick = () => setState({ screen: 'analysis' });
  if (collapsed) {
    return el('button', {
      type: 'button',
      class: 'sidebar-open-study sidebar-open-study-collapsed',
      title: `Open study: ${studyName(study)}`,
      'aria-label': `Open study: ${studyName(study)}`,
      onClick,
    }, el('span', { class: 'nav-icon', 'aria-hidden': 'true', innerHTML: ICONS.study }));
  }
  return el('button', {
    type: 'button',
    class: 'sidebar-open-study',
    onClick,
  },
    el('div', { class: 'eyebrow' }, 'OPEN STUDY'),
    el('div', { class: 'open-study-id' }, studyName(study)),
    el('div', { class: 'open-study-meta' }, `${study.view ?? 'Unknown'} · ${study.pt || '—'}`),
  );
}

export function render(state) {
  const collapsed = state.navCollapsed;

  const logoRow = el('div', { class: 'sidebar-logo-row' },
    el('span', { class: 'sidebar-mark', innerHTML: MARK_SVG }),
    collapsed ? null : el('div', { class: 'sidebar-wordmark' }, 'spine', el('span', { class: 'accent' }, 'contour')),
    el('button', {
      type: 'button',
      class: 'icon-btn sidebar-collapse',
      title: 'Collapse sidebar',
      'aria-label': collapsed ? 'Expand sidebar' : 'Collapse sidebar',
      onClick: () => setState((current) => ({ navCollapsed: !current.navCollapsed })),
    }, el('span', {
      class: `sidebar-chevron${collapsed ? ' sidebar-chevron-collapsed' : ''}`,
      'aria-hidden': 'true',
      innerHTML: CHEVRON_SVG,
    })),
  );

  const themeRow = state.settingsOpen && !collapsed
    ? el('div', { class: 'sidebar-theme-row' },
      el('div', { class: 'eyebrow' }, 'THEME'),
      el('div', { class: 'sidebar-spacer' }),
      el('button', {
        type: 'button',
        class: `theme-toggle${state.theme === 'dark' ? ' theme-toggle-dark' : ''}`,
        'aria-label': 'Toggle theme',
        'aria-pressed': state.theme === 'dark' ? 'true' : 'false',
        onClick: () => setState((current) => ({ theme: current.theme === 'light' ? 'dark' : 'light' })),
      }, el('div', { class: 'theme-toggle-knob' })),
    )
    : null;

  const nav = el('nav', { class: 'sidebar-nav' },
    navRow({
      icon: ICONS.workspace,
      label: 'Workspace',
      subLabel: workspaceStatus(state),
      active: state.screen === 'workspace',
      collapsed,
      onClick: () => setState({ screen: 'workspace' }),
    }),
    navRow({
      icon: ICONS.studies,
      label: 'Studies',
      // The running batch's count (batch spec 9), so it is visible from the Workspace and Analysis
      // screens; nothing while no batch runs. `batch` is in router.js's SIDEBAR_KEYS for this.
      subLabel: state.batch ? sidebarText(state.batch) : null,
      active: state.screen === 'studies',
      collapsed,
      onClick: () => setState({ screen: 'studies' }),
    }),
    navRow({
      icon: ICONS.workspace, label: 'Image calibration',
      active: state.screen === 'calibration', collapsed,
      onClick: () => setState({ screen: 'calibration' }),
    }),
    navRow({
      icon: ICONS.training, label: 'Model training',
      active: state.screen === 'training', collapsed,
      onClick: () => setState({ screen: 'training' }),
    }),
    navRow({
      icon: ICONS.settings,
      label: 'Settings',
      active: state.settingsOpen,
      collapsed,
      onClick: () => {
        if (!state.settingsOpen) refreshProcessors();
        setState((current) => ({ settingsOpen: !current.settingsOpen }));
      },
    }),
    themeRow,
    state.settingsOpen && !collapsed ? modelsBlock(state) : null,
    state.settingsOpen && !collapsed ? performanceBlock(state) : null,
    state.settingsOpen && !collapsed ? demoBlock(state) : null,
    !collapsed ? processingBlock(state) : null,
    navRow({
      icon: ICONS.docs,
      label: 'Documentation',
      collapsed,
      onClick: async () => {
        try {
          await openExternal(DOCS_URL);
        } catch (error) {
          showToast(`Could not open documentation: ${error.message}`);
        }
      },
    }),
    openStudyCard(state, collapsed),
  );

  const footer = collapsed
    ? null
    : el('div', { class: 'sidebar-footer' },
      el('div', { class: 'eyebrow' }, 'RESEARCH USE ONLY'),
      el('div', { class: 'eyebrow' }, VERSION_LABEL),
    );

  return el('aside', { class: `sidebar${collapsed ? ' sidebar-collapsed' : ''}` }, logoRow, nav, footer);
}
