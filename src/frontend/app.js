import { FLAGS, NUMERIC, DEFAULT_FLAGS, DEFAULT_TRACES } from '../shared/columns.js';
import { buildDossier } from '../shared/dossier.js';
import { esc } from '../shared/escape.js';
import { parseFilename, resolveDate } from '../shared/filename.js';
import { dateKey, frClock, frClockMs, frDate, frDuration, frNum, parseFrDate } from '../shared/format.js';
import { absoluteTimes, parseCsv } from '../shared/parse.js';
import { interpretationHtml } from '../shared/markdown.js';
import { localInterpretation, reportHtml, reportMarkdown, reportModel } from '../shared/report.js';
import { analyse, checksFor } from '../shared/rules.js';
import { buildSessions } from '../shared/sessions.js';
import { combineTotals, summarize } from '../shared/stats.js';
import { AI_PRESETS, DEFAULT_THRESHOLDS, THRESHOLD_FIELDS } from '../shared/thresholds.js';
import { PAD_L, PAD_R, drawChart, hitIndex } from './charts.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const TITLES = {
  import: 'Import',
  analyse: 'Analyse d’un fichier',
  session: 'Session',
  rapport: 'Rapport',
  bibliotheque: 'Bibliothèque',
  reglages: 'Réglages',
};

const NAV = [
  ['import', 'upload'],
  ['analyse', 'activity'],
  ['session', 'layers'],
  ['rapport', 'report'],
  ['bibliotheque', 'database'],
  ['reglages', 'sliders'],
];

const state = {
  screen: 'import',
  settings: null,
  keys: {},
  modelLists: {},
  monthTokens: 0,
  library: [],
  savedReports: [],
  files: [],
  sessions: [],
  proposals: [],
  activeId: null,
  activeSessionId: null,
  scope: 'fichier',
  traces: new Set(DEFAULT_TRACES),
  flagLanes: new Set(DEFAULT_FLAGS),
  cache: null,
  cacheKey: '',
  view: { i0: 0, i1: 1 },
  cursor: null,
  pressing: false,
  dragX: 0,
  dragMoved: 0,
  status: 'Prêt.',
  report: null,
  dossierText: '',
  ai: { running: false, text: '', model: '', scope: '', error: '' },
  chat: [],
  libQuery: '',
  includeSample: false,
};

function setStatus(text) {
  state.status = text;
  if ($('status')) $('status').textContent = text;
}

function eventTargetElement(event) {
  const target = event.target;
  return target instanceof Element ? target : target?.parentElement || null;
}

function hasKey(provider = state.settings.ai.provider) {
  return !!(provider && state.keys[provider]);
}

function fileById(id) {
  return state.files.find((file) => file.id === id) || null;
}

function currentFile() {
  return fileById(state.activeId) || state.files.find((file) => file.parsed?.ok) || null;
}

function currentSession() {
  return state.sessions.find((session) => session.id === state.activeSessionId) || state.sessions[0] || null;
}

function sessionKey(date) {
  return date ? `${date.y}-${date.m}-${date.d}` : '';
}

function decorate(file) {
  if (!file.parsed?.ok || !file.parsed.n) {
    file.n = file.parsed?.n || 0;
    file.abs = [];
    file.stats = null;
    file.analysis = { alerts: [], events: [], level: 'bon' };
    file.startClock = 0;
    file.endClock = 0;
    file.crossesMidnight = false;
    return;
  }
  file.n = file.parsed.n;
  file.abs = absoluteTimes(file.parsed.timeMs, file.date);
  file.stats = summarize(file.parsed, file.abs);
  file.analysis = analyse(file.parsed, file.abs, state.settings.thresholds);
  file.startClock = file.parsed.timeMs[0];
  const last = file.parsed.timeMs[file.n - 1];
  file.crossesMidnight = last + 1000 < file.startClock;
  file.endClock = last;
  state.cacheKey = '';
}

function refreshSessions() {
  const ready = state.files.filter((file) => file.parsed?.ok && file.n > 0).map((file) => ({
    id: file.id,
    date: file.date,
    n: file.n,
    startClock: file.startClock,
    endClock: file.endClock,
    crossesMidnight: file.crossesMidnight,
    abs: file.abs,
  }));
  const built = buildSessions(ready, {
    gapMinutes: state.settings.thresholds.gapMinutes,
    mergedKeys: state.settings.mergedDates,
  });
  state.sessions = built.sessions;
  state.proposals = built.proposals;
  if (!state.sessions.some((session) => session.id === state.activeSessionId)) {
    const withActive = state.sessions.find((session) => session.fileIds.includes(state.activeId));
    state.activeSessionId = (withActive || state.sessions[0])?.id || null;
  }
}

async function persistSettings() {
  const result = await tiny.api.call('saveSettings', { settings: state.settings });
  state.settings = result.settings;
}

function applyResolvedDate(file, resolved) {
  file.date = resolved.date;
  file.dateSource = resolved.source;
  file.dateMemoryKey = resolved.key;
  file.candidates = resolved.candidates;
}

async function ingestPaths(paths) {
  if (!paths?.length) return;
  const expanded = [];
  for (const path of paths) {
    try {
      const listed = await tiny.api.call('listCsv', { path });
      expanded.push(...listed.paths);
    } catch {
      expanded.push(path);
    }
  }
  const unique = [...new Set(expanded)];
  let done = 0;
  for (const path of unique) {
    done += 1;
    setStatus(`Lecture ${done}/${unique.length}…`);
    try {
      const loaded = await tiny.api.call('loadCsv', { path });
      const parsedName = parseFilename(loaded.name);
      const resolved = resolveDate(parsedName, loaded.mtimeMs, state.settings.dateChoices);
      const known = state.library.find((row) => row.path === path);
      const file = {
        id: path,
        path,
        name: loaded.name,
        size: loaded.size,
        mtimeMs: loaded.mtimeMs,
        notes: known?.notes || '',
        selected: true,
        parsed: parseCsv(loaded.text),
      };
      applyResolvedDate(file, resolved);
      decorate(file);
      const index = state.files.findIndex((item) => item.id === path);
      if (index >= 0) state.files[index] = file;
      else state.files.push(file);
      state.activeId = path;
      await tiny.api.call('rememberFile', {
        file: {
          path,
          name: file.name,
          dateIso: file.date ? dateKey(file.date) : '',
          mtimeMs: file.mtimeMs,
          size: file.size,
          rows: file.n,
          status: file.parsed.ok ? 'analysé' : 'erreur',
          notes: file.notes,
        },
      });
    } catch (error) {
      setStatus(String(error));
    }
  }
  refreshSessions();
  const fresh = await tiny.api.call('loadState');
  state.library = fresh.library;
  state.savedReports = fresh.reports;
  setStatus(`${state.files.length} fichier${state.files.length > 1 ? 's' : ''} en mémoire.`);
  if (state.screen === 'import' || state.screen === 'bibliotheque') render();
  else setScreen('import');
}

async function importDialog() {
  const paths = await tiny.dialog.openFiles({ types: ['csv'] });
  if (paths?.length) await ingestPaths(paths);
}

async function importFolder() {
  const folder = await tiny.dialog.pickFolder();
  if (folder) await ingestPaths([folder]);
}

function setScreen(screen) {
  state.screen = screen;
  render();
}

function scopeFiles() {
  if (state.scope === 'session') {
    const session = currentSession();
    return session ? session.fileIds.map(fileById).filter((file) => file?.parsed?.ok) : [];
  }
  if (state.scope === 'lot') return state.files.filter((file) => file.selected && file.parsed?.ok);
  const file = currentFile();
  return file?.parsed?.ok ? [file] : [];
}

function scopeLabel() {
  const files = scopeFiles();
  if (state.scope === 'session') return `Session du ${frDate(currentSession()?.date)}`;
  if (state.scope === 'lot') return `Lot de ${files.length} fichier${files.length > 1 ? 's' : ''}`;
  return files[0]?.name || 'Fichier';
}

function threeLines(model) {
  const serious = model.alerts.filter((alert) => alert.severity !== 'info').length;
  return [
    `${model.files.length} fichier${model.files.length > 1 ? 's' : ''}, ${frDuration(model.totals.durationMs)}, ${frNum(model.totals.distanceKm, 1)} km.`,
    serious ? `${serious} alerte${serious > 1 ? 's' : ''} au-dessus du niveau info.` : 'Aucun seuil d’attention ou critique n’est franchi.',
    'Les vérifications commencent par les contrôles les moins coûteux.',
  ].join(' ');
}

async function prepareReport() {
  await flushReportSave();
  const files = scopeFiles();
  if (!files.length) {
    setStatus('Aucun fichier analysé pour ce rapport.');
    setScreen('import');
    return;
  }
  const totals = combineTotals(files);
  const key = `${state.scope}:${files.map((file) => file.id).join('|')}`;
  const saved = await tiny.api.call('loadReportState', { key }).catch(() => null);
  const custom = typeof saved?.interpretation === 'string' && saved.interpretation.trim() !== '';
  const done = new Set(saved?.checks || []);
  const model = reportModel({
    vehicle: state.settings.vehicle,
    files,
    totals,
    thresholds: state.settings.thresholds,
    scopeLabel: scopeLabel(),
    summary: '',
    interpretation: custom ? saved.interpretation : localInterpretation(files, totals),
    checks: checksFor(files.flatMap((file) => file.analysis.alerts)).map((check) => ({ ...check, done: done.has(check.text) })),
    modelName: custom ? saved.model : '',
  });
  model.summary = threeLines(model);
  model.key = key;
  model.custom = custom;
  state.report = model;
  state.chat = (saved?.chat || []).filter((m) => typeof m?.content === 'string' && m.content.trim());
  state.dossierText = JSON.stringify(buildDossier({
    vehicle: state.settings.vehicle,
    files,
    thresholds: state.settings.thresholds,
    scopeLabel: model.scopeLabel,
    focusFileId: files[0].id,
    includeSample: state.includeSample,
  }), null, 2);
  setScreen('rapport');
}

let reportSaveTimer = null;

function markReportDirty(delay = 500) {
  if (!state.report) return;
  state.report.dirty = true;
  clearTimeout(reportSaveTimer);
  reportSaveTimer = setTimeout(flushReportSave, delay);
}

async function flushReportSave() {
  clearTimeout(reportSaveTimer);
  const report = state.report;
  if (!report?.dirty) return;
  report.dirty = false;
  try {
    await tiny.api.call('saveReportState', {
      key: report.key,
      value: {
        interpretation: report.custom ? report.interpretation : null,
        model: report.custom ? report.modelName || '' : '',
        checks: report.checks.filter((check) => check.done).map((check) => check.text),
        chat: state.chat,
      },
    });
  } catch (error) {
    setStatus(`Rapport non sauvegardé : ${error?.message || error}`);
  }
}

async function resetInterpretation() {
  if (!state.report) return;
  if (state.report.custom) {
    const ok = await tiny.dialog.confirm('Revenir à l’interprétation locale ?', {
      detail: 'Le texte actuel (retouché ou fourni par l’IA) sera remplacé. Les rapports IA restent dans la Bibliothèque.',
      ok: 'Remplacer',
    });
    if (!ok) return;
  }
  state.report.custom = false;
  state.report.dirty = true;
  state.ai.text = '';
  await prepareReport();
}

let savedWorkspace = '';

function saveWorkspace() {
  if (!state.workspaceReady) return;
  const value = { paths: state.files.map((file) => file.path), activeId: state.activeId || '' };
  const json = JSON.stringify(value);
  if (json === savedWorkspace) return;
  savedWorkspace = json;
  tiny.api.call('saveWorkspace', value).catch(() => { savedWorkspace = ''; });
}

async function restoreWorkspace(workspace) {
  const known = new Map(state.library.map((row) => [row.path, row]));
  const paths = (workspace?.paths || []).filter((path) => known.has(path) && !known.get(path).missing);
  const lost = (workspace?.paths || []).length - paths.length;
  if (paths.length) {
    await ingestPaths(paths);
    if (state.files.some((file) => file.id === workspace.activeId)) state.activeId = workspace.activeId;
    refreshSessions();
    setStatus(`${paths.length} journal${paths.length > 1 ? 'x' : ''} rouvert${paths.length > 1 ? 's' : ''}${lost ? ` · ${lost} introuvable${lost > 1 ? 's' : ''}` : ''}.`);
  } else if (lost) {
    setStatus(`${lost} journal${lost > 1 ? 'x' : ''} de la dernière session introuvable${lost > 1 ? 's' : ''}.`);
  }
  state.workspaceReady = true;
  render();
}

function currentInterpretation() {
  const node = $('interpretation');
  return node ? node.innerText : (state.report?.interpretation || '');
}

function concat(files) {
  const cols = {};
  const flags = {};
  for (const col of NUMERIC) cols[col.key] = [];
  for (const col of FLAGS) flags[col.key] = [];
  const abs = [];
  const gap = [];
  for (const file of files) {
    for (let i = 0; i < file.n; i++) {
      gap.push(i === 0 && abs.length > 0);
      abs.push(file.abs[i]);
      for (const col of NUMERIC) cols[col.key].push(file.parsed.cols[col.key][i]);
      for (const col of FLAGS) flags[col.key].push(file.parsed.flags[col.key][i]);
    }
  }
  return { abs, cols, flags, gap, n: abs.length };
}

function ensureSeries() {
  const files = state.screen === 'session'
    ? (currentSession()?.fileIds.map(fileById).filter((file) => file?.parsed?.ok) || [])
    : (currentFile()?.parsed?.ok ? [currentFile()] : []);
  const key = `${state.screen}:${files.map((file) => file.id).join('|')}`;
  if (!files.length) return null;
  if (state.cacheKey !== key) {
    state.cache = concat(files);
    state.cacheKey = key;
    state.view = { i0: 0, i1: Math.max(1, state.cache.n) };
    state.cursor = state.cache.n ? 0 : null;
  }
  return state.cache;
}

function currentTheme() {
  return document.documentElement.dataset.theme || state.settings.theme;
}

function lanesOf(cache) {
  return {
    series: NUMERIC.filter((col) => state.traces.has(col.key)).map((col) => ({
      key: col.key, label: col.label, unit: col.unit, color: col.color, values: cache.cols[col.key],
    })),
    flags: FLAGS.filter((col) => state.flagLanes.has(col.key)).map((col) => ({
      key: col.key, label: col.label, values: cache.flags[col.key], color: '#38bdf8',
    })),
  };
}

const REPORT_CHART_WIDTH = 760;

function chartImage(cache, theme) {
  const canvas = document.createElement('canvas');
  drawChart(canvas, {
    ...lanesOf(cache),
    theme,
    width: REPORT_CHART_WIDTH,
    dpr: 2,
    gap: cache.gap,
    view: { i0: 0, i1: cache.n },
    cursor: null,
    t0Label: frClock(cache.abs[0]),
    t1Label: frClock(cache.abs[cache.n - 1]),
    cursorLabel: '',
  });
  return canvas.toDataURL('image/png');
}

function ensureReportChart() {
  const report = state.report;
  const files = report.files.filter((file) => file.parsed?.ok && file.n > 0);
  const theme = currentTheme();
  const key = [files.map((file) => file.id).join('|'), [...state.traces].join(','), [...state.flagLanes].join(','), theme].join('#');
  if (report.chartKey === key) return;
  report.chartKey = key;
  report.chart = null;
  if (!files.length || (!state.traces.size && !state.flagLanes.size)) return;
  const cache = concat(files);
  const print = chartImage(cache, 'light');
  const labels = NUMERIC.filter((col) => state.traces.has(col.key)).map((col) => col.label);
  const caption = [
    labels.join(', '),
    `${frClock(cache.abs[0])} → ${frClock(cache.abs[cache.n - 1])}`,
    files.length > 1 ? `${files.length} fichiers bout à bout, pointillés : changement de fichier` : '',
  ].filter(Boolean).join(' · ');
  report.chart = { print, screen: theme === 'light' ? print : chartImage(cache, 'dark'), caption };
}

function chartModel() {
  const cache = ensureSeries();
  if (!cache?.n) return null;
  const view = state.view;
  return {
    theme: currentTheme(),
    ...lanesOf(cache),
    gap: cache.gap,
    view,
    cursor: state.cursor,
    t0Label: frClock(cache.abs[view.i0] ?? cache.abs[0]),
    t1Label: frClock(cache.abs[Math.max(view.i0, view.i1 - 1)]),
    cursorLabel: state.cursor == null ? '' : frClockMs(cache.abs[state.cursor]),
  };
}

function draw() {
  const canvas = $('chart');
  const model = chartModel();
  if (!canvas || !model) return;
  drawChart(canvas, model);
  syncZoomButtons();
  const cache = state.cache;
  const i = state.cursor;
  const bits = [];
  if (cache && i != null) {
    bits.push(`<span class="readout-time">${icon('clock', 12)}${esc(frClockMs(cache.abs[i]))}</span>`);
    for (const col of NUMERIC) {
      if (!state.traces.has(col.key)) continue;
      const digits = col.key === 'rpm' || col.key === 'speed' || col.key === 'water' ? 0 : 2;
      bits.push(`<span style="--readout:${col.color}"><i></i>${esc(col.label)} <b>${esc(frNum(cache.cols[col.key][i], digits))}</b> ${esc(col.unit)}</span>`);
    }
  }
  const readout = $('readout');
  if (readout) readout.innerHTML = bits.join('');
}

function bindChart() {
  const canvas = $('chart');
  if (!canvas || canvas.dataset.bound) return;
  canvas.dataset.bound = '1';
  canvas.addEventListener('pointerdown', (event) => {
    state.pressing = true;
    state.dragX = event.clientX;
    state.dragMoved = 0;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!state.cache) return;
    if (state.pressing) {
      const dx = event.clientX - state.dragX;
      state.dragMoved += Math.abs(dx);
      state.dragX = event.clientX;
      if (state.dragMoved > 4) pan(dx, canvas);
      return;
    }
    state.cursor = hitIndex(canvas, event.clientX, state.view);
    draw();
  });
  canvas.addEventListener('pointerup', (event) => {
    if (state.dragMoved <= 4 && state.cache) state.cursor = hitIndex(canvas, event.clientX, state.view);
    state.pressing = false;
    draw();
  });
  canvas.addEventListener('dblclick', () => {
    if (!state.cache) return;
    state.view = { i0: 0, i1: state.cache.n };
    draw();
  });
}

function pan(dx, canvas) {
  const plot = canvas.clientWidth - PAD_L - PAD_R;
  const span = state.view.i1 - state.view.i0;
  const shift = Math.round((-dx / Math.max(1, plot)) * span);
  let i0 = state.view.i0 + shift;
  let i1 = state.view.i1 + shift;
  if (i0 < 0) { i1 -= i0; i0 = 0; }
  if (i1 > state.cache.n) { i0 -= i1 - state.cache.n; i1 = state.cache.n; }
  state.view = { i0: Math.max(0, i0), i1 };
  draw();
}

function zoomAt(cursor, factor) {
  const n = state.cache.n;
  const span = Math.max(1, state.view.i1 - state.view.i0);
  const next = Math.max(40, Math.min(n, Math.round(span * factor)));
  const ratio = (cursor - state.view.i0) / span;
  let i0 = Math.round(cursor - ratio * next);
  let i1 = i0 + next;
  if (i0 < 0) { i1 -= i0; i0 = 0; }
  if (i1 > n) { i0 -= i1 - n; i1 = n; }
  state.view = { i0: Math.max(0, i0), i1: Math.min(n, Math.max(i0 + 1, i1)) };
  state.cursor = Math.max(state.view.i0, Math.min(state.view.i1 - 1, Math.round(cursor)));
  draw();
}

function zoomBy(factor) {
  if (!state.cache) return;
  const span = Math.max(1, state.view.i1 - state.view.i0);
  const cursor = state.cursor != null && state.cursor >= state.view.i0 && state.cursor < state.view.i1
    ? state.cursor
    : Math.round(state.view.i0 + span / 2);
  zoomAt(cursor, factor);
}

function syncZoomButtons() {
  const span = state.cache ? state.view.i1 - state.view.i0 : 0;
  const n = state.cache?.n || 0;
  const zoomIn = document.querySelector('[data-action="zoom-in"]');
  const zoomOut = document.querySelector('[data-action="zoom-out"]');
  if (zoomIn) zoomIn.disabled = !n || span <= 40;
  if (zoomOut) zoomOut.disabled = !n || (state.view.i0 <= 0 && state.view.i1 >= n);
}

const SEVERITY = { critique: 'Critique', attention: 'Attention', info: 'Info' };
const DATE_SOURCE = {
  nom: ['muted', 'nom du fichier'],
  user: ['accent', 'corrigée'],
  fichier: ['muted', 'date du fichier'],
  ambigu: ['attention', 'à choisir'],
};

function chip(level) {
  const map = { bon: ['ok', 'Bon'], 'à surveiller': ['attention', 'À surveiller'], 'à corriger': ['critique', 'À corriger'] };
  const [kind, label] = map[level] || ['info', level];
  return `<span class="chip chip-${kind}">${esc(label)}</span>`;
}

function sizeKo(bytes) {
  return `${frNum((bytes || 0) / 1024, 0)} Ko`;
}

function isoToFr(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(iso || ''));
  if (!m) return '—';
  return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}`;
}

function kpiDuration(ms) {
  const total = Math.round((ms || 0) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? [`${h}:${p(m)}:${p(s)}`, 'h:min:s'] : [`${p(m)}:${p(s)}`, 'min:s'];
}

function kpi({ label, value, unit = '', iconName = '', left = '', right = '', tone = '' }) {
  return `<article class="kpi${tone ? ` kpi-${tone}` : ''}">
    <header><span class="kpi-label">${esc(label)}</span>${iconName ? icon(iconName, 15) : ''}</header>
    <div class="kpi-value"><strong>${esc(value)}</strong>${unit ? `<span>${esc(unit)}</span>` : ''}</div>
    <footer><span>${esc(left)}</span><span>${esc(right)}</span></footer>
  </article>`;
}

function waterTone(max) {
  const t = state.settings.thresholds;
  if (max > t.tempCritC) return 'crit';
  if (max > t.tempWarnC) return 'warn';
  return '';
}

function batteryTone(min) {
  const t = state.settings.thresholds;
  if (min < t.crankVoltage) return 'crit';
  if (min < t.voltageCritLow) return 'warn';
  return '';
}

function fileKpis(file) {
  const s = file.stats;
  if (!s) return '';
  const [duration, durationUnit] = kpiDuration(s.durationMs);
  return `<section class="kpis">
    ${kpi({ label: 'Durée', value: duration, unit: durationUnit, iconName: 'clock', left: frClock(s.start), right: frClock(s.end) })}
    ${kpi({ label: 'Distance', value: frNum(s.distanceKm, 1), unit: 'km', iconName: 'route', left: 'Vitesse moy.', right: `${frNum(s.movingKmh, 1)} km/h` })}
    ${kpi({ label: 'Vitesse max', value: frNum(s.channels.speed.max, 0), unit: 'km/h', iconName: 'gauge', tone: 'info', left: 'Moyenne', right: `${frNum(s.channels.speed.mean, 0)} km/h` })}
    ${kpi({ label: 'Régime max', value: frNum(s.channels.rpm.max, 0), unit: 'tr/min', iconName: 'activity', left: 'Moyenne', right: `${frNum(s.channels.rpm.mean, 0)} tr/min` })}
    ${kpi({ label: 'Température eau', value: `${frNum(s.channels.water.min, 0)} → ${frNum(s.channels.water.max, 0)}`, unit: '°C', iconName: 'thermo', tone: waterTone(s.channels.water.max), left: 'Ventilateur', right: `${frNum(s.signals.fan.fraction * 100, 0)} %` })}
    ${kpi({ label: 'Tension min', value: frNum(s.channels.battery.min, 2), unit: 'V', iconName: 'battery', tone: batteryTone(s.channels.battery.min), left: 'Moyenne', right: `${frNum(s.channels.battery.mean, 2)} V` })}
  </section>`;
}

function traceBar() {
  const traces = NUMERIC.map((col) => `<button type="button" class="trace" data-action="trace" data-key="${col.key}" aria-pressed="${state.traces.has(col.key)}" style="--trace:${col.color}"><i></i>${esc(col.label)}</button>`).join('');
  const flags = FLAGS.map((col) => `<button type="button" class="trace" data-action="flag" data-key="${col.key}" aria-pressed="${state.flagLanes.has(col.key)}" style="--trace:#38bdf8"><i></i>${esc(col.label)}</button>`).join('');
  return `<div class="trace-group"><span class="group-label">Mesures</span><div class="trace-list">${traces}</div></div>
    <div class="trace-group"><span class="group-label">Signaux 0/1</span><div class="trace-list">${flags}</div></div>`;
}

function chartPanel(title, meta) {
  return `<section class="panel">
    <header class="panel-head"><h2 class="panel-title">${icon('activity')}${esc(title)}</h2><span class="panel-meta">${esc(meta)}</span></header>
    <div class="panel-body stack">
      ${traceBar()}
      <div class="chart-wrap">
        <div class="chart-toolbar">
          <div id="readout" class="readout"></div>
          <div class="chart-zoom" role="group" aria-label="Zoom des courbes">
            <button type="button" class="btn btn-icon btn-sm" data-action="zoom-out" aria-label="Rétrécir les courbes" title="Rétrécir">${icon('minus', 14)}</button>
            <button type="button" class="btn btn-icon btn-sm" data-action="zoom-in" aria-label="Agrandir les courbes" title="Agrandir">${icon('plus', 14)}</button>
          </div>
        </div>
        <canvas id="chart" aria-label="Courbes synchronisées"></canvas>
      </div>
      <p class="hint">+ et − : zoom · Glisser : déplacer · Double-clic : tout afficher · Flèches gauche et droite : déplacer le curseur</p>
    </div>
  </section>`;
}

function emptyState(iconName, title, text, action = '') {
  return `<div class="empty">${icon(iconName, 28)}<strong>${esc(title)}</strong><p>${esc(text)}</p>${action}</div>`;
}

function alertItems(files) {
  const items = files.flatMap((file) => file.analysis.alerts.map((alert) => ({ ...alert, file: file.name })));
  if (!items.length) return emptyState('check', 'Aucune alerte', 'Aucun seuil n’est franchi avec les réglages actuels.');
  return `<div class="alerts">${items.map((alert) => {
    const digits = alert.unit === 'V' ? 2 : 0;
    const value = alert.value == null ? '' : `<span class="alert-value">${esc(frNum(alert.value, digits))} ${esc(alert.unit)}</span>`;
    const when = alert.t0 == null ? '—' : `${frClock(alert.t0)}${alert.t1 && alert.t1 !== alert.t0 ? ` → ${frClock(alert.t1)}` : ''}`;
    return `<article class="alert alert-${esc(alert.severity)}">
      <header><span class="chip chip-${esc(alert.severity)}">${esc(SEVERITY[alert.severity])}</span><strong>${esc(alert.title)}</strong>${value}</header>
      <p class="alert-meta">${icon('clock', 12)}${esc(when)}<span>·</span>${esc(alert.file)}</p>
      <p class="alert-detail">${esc(alert.detail)}</p>
    </article>`;
  }).join('')}</div>`;
}

function alertsPanel(files) {
  const all = files.flatMap((file) => file.analysis.alerts);
  const count = (sev) => all.filter((alert) => alert.severity === sev).length;
  const counts = ['critique', 'attention', 'info'].filter((sev) => count(sev)).map((sev) => `<span class="chip chip-${sev}">${count(sev)} ${esc(SEVERITY[sev])}</span>`).join('');
  return `<section class="panel">
    <header class="panel-head"><h2 class="panel-title">${icon('alert')}Alertes et événements</h2><div class="chips">${counts}</div></header>
    <div class="panel-body">${alertItems(files)}</div>
  </section>`;
}

function stepper({ attr, value, step, unit, label }) {
  return `<div class="field">
    <span class="field-label">${esc(label)}</span>
    <div class="stepper">
      <button type="button" class="stepper-btn" data-action="step" data-dir="-1" aria-label="Diminuer ${esc(label)}">${icon('minus', 14)}</button>
      <input type="number" ${attr} step="${esc(step)}" value="${esc(value)}" inputmode="decimal" aria-label="${esc(label)}">
      ${unit ? `<span class="stepper-unit">${esc(unit)}</span>` : ''}
      <button type="button" class="stepper-btn" data-action="step" data-dir="1" aria-label="Augmenter ${esc(label)}">${icon('plus', 14)}</button>
    </div>
  </div>`;
}

function segmented(name, options, current, action = '') {
  return `<div class="segmented" role="radiogroup">${options.map(([value, label]) => `<label><input type="radio" name="${esc(name)}" value="${esc(value)}" ${value === current ? 'checked' : ''} ${action ? `data-action="${esc(action)}"` : ''}><span>${esc(label)}</span></label>`).join('')}</div>`;
}

function importActions() {
  return `<div class="row-actions">
    <button type="button" class="btn btn-primary" data-action="import">${icon('file', 14)}Choisir des fichiers</button>
    <button type="button" class="btn" data-action="folder">${icon('folder', 14)}Choisir un dossier</button>
  </div>`;
}

function renderImport() {
  const gap = state.settings.thresholds.gapMinutes;
  const proposals = state.proposals.map((proposal) => `<div class="banner">
      ${icon('link', 18)}
      <div class="banner-text"><strong>Regrouper le trajet du ${esc(frDate(proposal.date))} ?</strong><span>${proposal.fileCount} fichiers ce jour-là. L’écart le plus long, ${esc(frDuration(proposal.largestGapMs))}, dépasse le seuil automatique de ${esc(String(gap))} min.</span></div>
      <button type="button" class="btn btn-primary" data-action="merge" data-key="${esc(proposal.dateKey)}">${icon('link', 14)}Regrouper</button>
    </div>`).join('');
  const sessionOf = new Map();
  state.sessions.forEach((session, index) => {
    for (const id of session.fileIds) sessionOf.set(id, session.undated ? 'Date à confirmer' : `Trajet ${index + 1}`);
  });
  const rows = state.files.map((file) => {
    const options = file.candidates.map((date) => {
      const value = `${date.y}-${date.m}-${date.d}`;
      const selected = file.date && sessionKey(file.date) === value;
      return `<option value="${value}" ${selected ? 'selected' : ''}>${esc(frDate(date))}</option>`;
    }).join('');
    const [sourceKind, sourceLabel] = DATE_SOURCE[file.dateSource] || ['muted', file.dateSource || ''];
    const dateCell = file.candidates.length > 1
      ? `<select class="control-sm mono" data-action="date" data-id="${esc(file.id)}" aria-label="Date de ${esc(file.name)}"><option value="">Choisir…</option>${options}</select>`
      : `<div class="date-cell"><span class="mono">${esc(frDate(file.date))}</span><button type="button" class="btn btn-ghost btn-icon btn-xs" data-action="correct-date" data-id="${esc(file.id)}" aria-label="Corriger la date de ${esc(file.name)}" title="Corriger la date">${icon('calendar', 14)}</button></div>`;
    const level = file.parsed?.ok ? chip(file.analysis.level) : '<span class="chip chip-critique">Illisible</span>';
    const sub = file.parsed?.ok
      ? `${sizeKo(file.size)}${file.parsed.invalidCount ? ` · ${file.parsed.invalidCount} ligne(s) ignorée(s)` : ''}`
      : (file.parsed?.reason || '');
    return `<tr class="${file.id === state.activeId ? 'selected' : ''}">
      <td class="col-check"><input type="checkbox" data-action="select" data-id="${esc(file.id)}" ${file.selected ? 'checked' : ''} aria-label="Sélectionner ${esc(file.name)}"></td>
      <td><button type="button" class="file-link" data-action="open-file" data-id="${esc(file.id)}" ${file.parsed?.ok ? '' : 'disabled'}>${icon('file', 14)}${esc(file.name)}</button><span class="cell-sub">${esc(sub)}</span></td>
      <td>${dateCell}<span class="cell-sub"><span class="chip chip-plain chip-${sourceKind}">${esc(sourceLabel)}</span></span></td>
      <td class="mono">${file.stats ? esc(frClock(file.stats.start)) : '—'}</td>
      <td class="mono">${file.stats ? esc(frClock(file.stats.end)) : '—'}</td>
      <td class="num">${esc(frNum(file.n || 0, 0))}</td>
      <td class="num">${file.stats ? esc(frNum(file.stats.distanceKm, 1)) : '—'}</td>
      <td>${level}</td>
      <td class="muted">${esc(sessionOf.get(file.id) || '—')}</td>
    </tr>`;
  }).join('');
  const allSelected = state.files.length > 0 && state.files.every((file) => file.selected);
  const selected = state.files.filter((file) => file.selected && file.parsed?.ok).length;
  const table = rows
    ? `<section class="panel">
        <header class="panel-head">
          <h2 class="panel-title">${icon('database')}Journaux chargés<span class="chip chip-muted chip-plain">${state.files.length}</span></h2>
          <div class="row-actions"><span class="panel-meta">${selected} sélectionné${selected > 1 ? 's' : ''}</span><button type="button" class="btn btn-sm" data-action="report-lot" ${selected ? '' : 'disabled'}>${icon('sparkles', 14)}Rapport du lot</button></div>
        </header>
        <div class="table-wrap"><table>
          <thead><tr><th class="col-check"><input type="checkbox" data-action="select-all" ${allSelected ? 'checked' : ''} aria-label="Tout sélectionner"></th><th>Fichier</th><th>Date</th><th>Début</th><th>Fin</th><th class="num">Lignes</th><th class="num">km</th><th>Niveau</th><th>Session</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section>`
    : emptyState('database', 'Aucun journal chargé', 'Les neuf fichiers d’exemple se trouvent dans le dossier ecutalk du projet.');
  return `${proposals}
    <section class="dropzone">
      <div class="dropzone-icon">${icon('upload', 22)}</div>
      <div class="dropzone-text"><strong>Déposez vos CSV ECU Talk sur la fenêtre</strong><span>Fichiers isolés ou dossier entier. Le nom <code>ecutalk342026.csv</code> est lu comme le 03/04/2026.</span></div>
      ${importActions()}
    </section>
    ${table}`;
}

function goImport() {
  return `<button type="button" class="btn btn-primary" data-action="goto-import">${icon('upload', 14)}Aller à l’import</button>`;
}

function questionPanel() {
  const ready = hasKey();
  return `<section class="panel">
    <header class="panel-head"><h2 class="panel-title">${icon('chat')}Question à l’IA</h2></header>
    <div class="panel-body stack">
      <label class="field"><span class="field-label">Votre question</span><textarea id="question" rows="5" placeholder="Pourquoi la tension tombe-t-elle au redémarrage ?"></textarea></label>
      <p class="hint">Seul le dossier compact part avec la question, jamais le CSV complet.</p>
      ${ready ? '' : `<div class="callout callout-info">${icon('info', 14)}<span>Aucun fournisseur configuré. Le bouton prépare le rapport local.</span></div>`}
      <div class="row-actions end"><button type="button" class="btn btn-primary" data-action="ask">${icon('send', 14)}${ready ? 'Envoyer' : 'Préparer le rapport'}</button></div>
    </div>
  </section>`;
}

function renderAnalyse() {
  const file = currentFile();
  if (!file?.parsed?.ok) return emptyState('activity', 'Aucun fichier à analyser', 'Importez un journal ECU Talk lisible pour voir ses courbes et ses alertes.', goImport());
  const choices = state.files.filter((item) => item.parsed?.ok).map((item) => `<option value="${esc(item.id)}" ${item.id === file.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('');
  const s = file.stats;
  return `<section class="filebar">
      <label class="field field-inline"><span class="field-label">Fichier</span><select class="mono" data-action="active-file">${choices}</select></label>
      <div class="meta-list">
        <span class="meta">${icon('calendar', 13)}${esc(frDate(file.date))}</span>
        <span class="meta">${icon('clock', 13)}${esc(frClock(s.start))} → ${esc(frClock(s.end))}</span>
        <span class="meta">${esc(frNum(file.n, 0))} lignes · ${esc(sizeKo(file.size))}</span>
        ${chip(file.analysis.level)}
      </div>
      <div class="row-actions push"><button type="button" class="btn" data-action="report-file">${icon('sparkles', 14)}Rapport de ce fichier</button></div>
    </section>
    ${fileKpis(file)}
    ${chartPanel('Courbes synchronisées', `${frNum(file.n, 0)} échantillons`)}
    <div class="grid-main-side">${alertsPanel([file])}${questionPanel()}</div>`;
}

function renderSession() {
  const session = currentSession();
  if (!session) return emptyState('layers', 'Aucune session', 'Importez plusieurs fichiers d’une même sortie pour les voir bout à bout.', goImport());
  const files = session.fileIds.map(fileById).filter(Boolean);
  const totals = combineTotals(files);
  const options = state.sessions.map((item) => `<option value="${esc(item.id)}" ${item.id === session.id ? 'selected' : ''}>${item.undated ? 'Sans date' : esc(frDate(item.date))} · ${item.fileIds.length} fichier${item.fileIds.length > 1 ? 's' : ''}</option>`).join('');
  const [duration, durationUnit] = kpiDuration(totals.durationMs);
  const rows = files.map((file) => `<tr>
      <td><button type="button" class="file-link" data-action="open-file" data-id="${esc(file.id)}">${icon('file', 14)}${esc(file.name)}</button></td>
      <td class="mono">${esc(frClock(file.stats.start))} → ${esc(frClock(file.stats.end))}</td>
      <td class="num">${esc(frNum(file.stats.distanceKm, 1))}</td>
      <td class="num">${esc(frNum(file.stats.channels.speed.max, 0))}</td>
      <td class="num">${esc(frNum(file.stats.channels.rpm.max, 0))}</td>
      <td class="num">${esc(frNum(file.stats.channels.water.max, 0))}</td>
      <td class="num">${esc(frNum(file.stats.channels.battery.min, 2))}</td>
      <td>${chip(file.analysis.level)}</td>
    </tr>`).join('');
  return `<section class="filebar">
      <label class="field field-inline"><span class="field-label">Session</span><select class="mono" data-action="active-session">${options}</select></label>
      <div class="meta-list">
        <span class="meta">${icon('clock', 13)}${esc(frClock(session.start))} → ${esc(frClock(session.end))}</span>
        <span class="meta">${files.length} fichier${files.length > 1 ? 's' : ''}</span>
        ${session.largestGapMs ? `<span class="meta">Plus longue pause ${esc(frDuration(session.largestGapMs))}</span>` : ''}
      </div>
      <div class="row-actions push"><button type="button" class="btn" data-action="report-session">${icon('sparkles', 14)}Rapport de la session</button></div>
    </section>
    <section class="kpis">
      ${kpi({ label: 'Durée enregistrée', value: duration, unit: durationUnit, iconName: 'clock', left: 'Hors pauses', right: '' })}
      ${kpi({ label: 'Distance', value: frNum(totals.distanceKm, 1), unit: 'km', iconName: 'route', left: 'Compteur', right: 'ECU' })}
      ${kpi({ label: 'Carburant', value: frNum(totals.fuelL, 2), unit: 'L', iconName: 'fuel', left: 'Moyenne', right: totals.lPer100 == null ? '—' : `${frNum(totals.lPer100, 1)} L/100` })}
      ${kpi({ label: 'Vitesse max', value: frNum(totals.speedMax, 0), unit: 'km/h', iconName: 'gauge', tone: 'info' })}
      ${kpi({ label: 'Régime max', value: frNum(totals.rpmMax, 0), unit: 'tr/min', iconName: 'activity' })}
      ${kpi({ label: 'Température eau', value: `${frNum(totals.waterMin, 0)} → ${frNum(totals.waterMax, 0)}`, unit: '°C', iconName: 'thermo', tone: waterTone(totals.waterMax), left: 'Tension min', right: `${frNum(totals.batteryMin, 2)} V` })}
    </section>
    ${chartPanel('Session bout à bout', 'pointillés jaunes : changement de fichier')}
    <section class="panel">
      <header class="panel-head"><h2 class="panel-title">${icon('layers')}Comparaison des fichiers</h2></header>
      <div class="table-wrap"><table>
        <thead><tr><th>Fichier</th><th>Plage horaire</th><th class="num">km</th><th class="num">km/h max</th><th class="num">tr/min max</th><th class="num">Eau max °C</th><th class="num">Tension min V</th><th>Niveau</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>
    ${alertsPanel(files)}`;
}

function renderReport() {
  if (!state.report) return emptyState('report', 'Aucun rapport préparé', 'Ouvrez un fichier ou une session, puis utilisez « Préparer le rapport IA ».', goImport());
  const ready = hasKey();
  const bubbles = state.chat.map((message) => `<div class="bubble ${message.role === 'user' ? 'user' : ''}"><span class="bubble-who">${message.role === 'user' ? 'Vous' : 'IA'}</span>${esc(message.content)}</div>`).join('');
  const live = state.ai.running && state.ai.target === 'chat' ? '<div class="bubble"><span class="bubble-who">IA</span><span id="ai-live"></span></div>' : '';
  let callout = `<div class="callout callout-info">${icon('info', 14)}<span>Le dossier ci-dessous est le seul texte envoyé. Il reste modifiable avant l’envoi.</span></div>`;
  if (state.ai.running) callout = `<div class="callout callout-accent"><span class="spinner"></span><span>Réponse en cours… L’IA réfléchit avant d’écrire, comptez jusqu’à une minute.</span></div>`;
  else if (state.ai.error) callout = `<div class="callout callout-critique">${icon('alert', 14)}<span>${esc(state.ai.error)}</span></div>`;
  else if (!ready) callout = `<div class="callout callout-info">${icon('info', 14)}<span>Aucun fournisseur IA configuré. L’interprétation affichée vient du moteur de règles local.</span></div>`;
  const tokens = Math.ceil((state.dossierText || '').length / 4);
  ensureReportChart();
  return `<div class="report-toolbar no-print">
      <div class="field field-inline"><span class="field-label">Portée</span>${segmented('scope', [['fichier', 'Fichier actif'], ['session', 'Session active'], ['lot', 'Lot sélectionné']], state.scope, 'scope')}</div>
      <div class="btn-group push" role="group" aria-label="Exporter">
        <button type="button" class="btn btn-sm" data-action="export-md">${icon('download', 14)}Markdown</button>
        <button type="button" class="btn btn-sm" data-action="export-html">HTML</button>
        <button type="button" class="btn btn-sm" data-action="export-csv">CSV événements</button>
        <button type="button" class="btn btn-sm" data-action="export-copy">${icon('copy', 14)}Copier</button>
        <button type="button" class="btn btn-sm" data-action="export-print">${icon('printer', 14)}PDF</button>
      </div>
    </div>
    <div class="grid-main-side">
      <article id="report-root" class="report">${reportHtml(state.report)}</article>
      <aside class="side no-print">
        <section class="panel">
          <header class="panel-head"><h2 class="panel-title">${icon('sparkles')}Interprétation IA</h2>${ready ? `<span class="chip chip-ok">${esc(AI_PRESETS[state.settings.ai.provider]?.label || '')}</span>` : '<span class="chip chip-muted">Hors ligne</span>'}</header>
          <div class="panel-body stack">
            ${callout}
            <label class="check"><input type="checkbox" data-action="sample" ${state.includeSample ? 'checked' : ''}><span>Joindre 200 points autour de l’alerte principale</span></label>
            <div class="row-actions">
              <button type="button" class="btn btn-primary grow" data-action="send-ai" ${state.ai.running ? 'disabled' : ''}>${icon('sparkles', 14)}Envoyer à l’IA</button>
              ${state.ai.running ? `<button type="button" class="btn" data-action="cancel-ai">${icon('stop', 14)}Arrêter</button>` : `<button type="button" class="btn btn-icon" data-action="rebuild-report" aria-label="Recalculer le rapport" title="Recalculer">${icon('refresh', 14)}</button>`}
            </div>
          </div>
        </section>
        <details class="panel">
          <summary class="panel-head"><span class="panel-title">${icon('file')}Dossier transmis</span><span class="panel-meta">≈ ${esc(frNum(tokens, 0))} jetons</span></summary>
          <div class="panel-body"><textarea id="dossier" class="code" rows="14" spellcheck="false" aria-label="Dossier transmis à l’IA">${esc(state.dossierText)}</textarea></div>
        </details>
        <section class="panel">
          <header class="panel-head"><h2 class="panel-title">${icon('chat')}Questions</h2></header>
          <div class="panel-body stack">
            ${bubbles || live ? `<div class="chat-log">${bubbles}${live}</div>` : '<p class="hint">Posez une question de suivi sur ce dossier.</p>'}
            <textarea id="followup" rows="3" placeholder="Ex. : la sonde O2 est-elle en cause ?" aria-label="Question libre"></textarea>
            <div class="row-actions end"><button type="button" class="btn" data-action="followup" ${state.ai.running ? 'disabled' : ''}>${icon('send', 14)}Demander</button></div>
          </div>
        </section>
      </aside>
    </div>`;
}

function renderLibrary() {
  const q = state.libQuery.trim().toLowerCase();
  const matches = state.library.filter((row) => {
    if (!q) return true;
    return `${row.name} ${isoToFr(row.date_iso)} ${row.date_iso} ${row.notes}`.toLowerCase().includes(q);
  });
  const rows = matches.map((row) => `<tr>
      <td><button type="button" class="file-link" data-action="library-open" data-path="${esc(row.path)}" ${row.missing ? 'disabled' : ''}>${icon('file', 14)}${esc(row.name)}</button>${row.missing ? '<span class="cell-sub">Fichier introuvable à cet emplacement</span>' : ''}</td>
      <td class="mono">${esc(isoToFr(row.date_iso))}</td>
      <td class="num">${esc(frNum(row.rows || 0, 0))}</td>
      <td class="num">${esc(sizeKo(row.size))}</td>
      <td><span class="chip ${row.status === 'erreur' ? 'chip-critique' : 'chip-ok'}">${esc(row.status || '')}</span></td>
      <td class="col-note"><input class="control-sm" data-action="note" data-path="${esc(row.path)}" value="${esc(row.notes || '')}" placeholder="Ajouter une note" aria-label="Note de ${esc(row.name)}"></td>
    </tr>`).join('');
  const reports = state.savedReports.map((report) => `<li class="list-row">
      ${icon('report', 16)}
      <div class="list-text"><strong>${esc(report.title)}</strong><span>${esc(isoToFr(report.created_at))}${report.model ? ` · ${esc(report.model)}` : ''}</span></div>
      <button type="button" class="btn btn-sm" data-action="open-saved" data-id="${report.id}">Ouvrir</button>
    </li>`).join('');
  return `<section class="filebar">
      <label class="input-icon grow">${icon('search', 14)}<input id="lib-search" type="search" value="${esc(state.libQuery)}" placeholder="Rechercher un nom, une date (JJ/MM/AAAA) ou une note" aria-label="Rechercher"></label>
      <span class="panel-meta">${matches.length} / ${state.library.length} fichier${state.library.length > 1 ? 's' : ''}</span>
    </section>
    <section class="panel">
      <header class="panel-head"><h2 class="panel-title">${icon('database')}Fichiers importés</h2></header>
      ${rows
        ? `<div class="table-wrap"><table><thead><tr><th>Fichier</th><th>Date</th><th class="num">Lignes</th><th class="num">Taille</th><th>État</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<div class="panel-body">${emptyState('database', state.library.length ? 'Aucun résultat' : 'Bibliothèque vide', state.library.length ? 'Essayez un autre nom ou une autre date.' : 'Les fichiers importés apparaîtront ici avec leurs notes.')}</div>`}
    </section>
    <section class="panel">
      <header class="panel-head"><h2 class="panel-title">${icon('report')}Rapports enregistrés</h2><span class="panel-meta">${state.savedReports.length}</span></header>
      ${reports ? `<ul class="list">${reports}</ul>` : `<div class="panel-body"><p class="hint">Un rapport est enregistré à chaque interprétation par l’IA.</p></div>`}
    </section>`;
}

function renderSettings() {
  const principal = THRESHOLD_FIELDS.filter((field) => field.group === 'principal').map(fieldInput).join('');
  const advanced = THRESHOLD_FIELDS.filter((field) => field.group === 'avance').map(fieldInput).join('');
  const v = state.settings.vehicle;
  const ai = state.settings.ai;
  const providers = [['', 'Aucun', 'Rapport local uniquement'], ...Object.entries(AI_PRESETS).map(([id, preset]) => [id, preset.label, preset.hint])]
    .map(([id, label, hint]) => `<label class="radio-card"><input type="radio" name="ai-provider" value="${esc(id)}" ${ai.provider === id ? 'checked' : ''}><span><strong>${esc(label)}</strong><small>${esc(hint)}</small></span></label>`).join('');
  return `<div class="grid-2">
      <div class="stack-lg">
        <section class="panel">
          <header class="panel-head"><h2 class="panel-title">${icon('car')}Fiche véhicule</h2></header>
          <div class="panel-body">
            <p class="panel-desc">Ces informations et vos notes accompagnent chaque envoi à l’IA.</p>
            <div class="form-grid">
              ${textField('vehicle-name', 'Nom', v.name)}
              ${textField('vehicle-year', 'Année', v.year, { inputmode: 'numeric' })}
              ${textField('vehicle-engine', 'Moteur', v.engine)}
              ${textField('vehicle-displacement', 'Cylindrée', v.displacement)}
              ${textField('vehicle-body', 'Carrosserie', v.body)}
              ${textField('vehicle-transmission', 'Boîte', v.transmission)}
              <label class="field span-all"><span class="field-label">Notes</span><textarea id="vehicle-notes" rows="4" placeholder="Pièces changées, symptômes, entretien récent…">${esc(v.notes)}</textarea></label>
            </div>
          </div>
        </section>
        <section class="panel">
          <header class="panel-head"><h2 class="panel-title">${icon('palette')}Apparence</h2></header>
          <div class="panel-body"><div class="field"><span class="field-label">Thème</span>${segmented('theme', [['dark', 'Sombre'], ['light', 'Clair']], state.settings.theme, 'theme')}</div></div>
        </section>
      </div>
      <section class="panel">
        <header class="panel-head"><h2 class="panel-title">${icon('sparkles')}Intelligence artificielle</h2><span id="ai-key-chip">${keyChip(ai.provider)}</span></header>
        <div class="panel-body stack-lg">
          <div class="field"><span class="field-label">Fournisseur</span><div class="radio-cards" role="radiogroup" aria-label="Fournisseur">${providers}</div></div>
          <div id="ai-config" class="stack-lg">${aiConfig(ai.provider, ai)}</div>
          <div class="form-grid">
            ${stepper({ attr: 'id="ai-cap" min="0"', value: ai.monthlyTokens, step: 10000, unit: 'jetons', label: 'Plafond mensuel (0 = aucun)' })}
            <div class="field"><span class="field-label">Ce mois-ci</span><span class="usage mono">${esc(frNum(state.monthTokens, 0))} jetons estimés</span></div>
          </div>
        </div>
      </section>
    </div>
    <section class="panel">
      <header class="panel-head"><h2 class="panel-title">${icon('sliders')}Seuils GA14DE</h2><button type="button" class="btn btn-ghost btn-sm" data-action="reset-thresholds">${icon('refresh', 14)}Valeurs de départ</button></header>
      <div class="panel-body">
        <p class="panel-desc">Valeurs de départ à valider avec le manuel d’atelier. Unités supposées : injection en ms, AAC, duty et A/F Alpha en %, papillon et débitmètre en V. Le contact P/N reste à 0 sur une boîte manuelle.</p>
        <div class="form-grid cols-3">${principal}</div>
        <details class="disclosure"><summary>Durées et réglages fins</summary><div class="form-grid cols-3">${advanced}</div></details>
      </div>
    </section>
    <div class="form-actions"><span class="hint">Les analyses sont recalculées à l’enregistrement.</span><button type="button" class="btn btn-primary" data-action="save-settings">${icon('save', 14)}Enregistrer les réglages</button></div>`;
}

function keyChip(provider) {
  if (!provider) return '<span class="chip chip-muted">Hors ligne</span>';
  return hasKey(provider) ? '<span class="chip chip-ok">Clé enregistrée</span>' : '<span class="chip chip-muted">Aucune clé</span>';
}

function selectedProvider() {
  const checked = document.querySelector('input[name="ai-provider"]:checked');
  return checked ? checked.value : state.settings.ai.provider;
}

function modelLabel(id) {
  return id === 'mammouth-recommended' ? 'mammouth-recommended · choix du moment' : id;
}

function modelOptions(provider, current) {
  const preset = AI_PRESETS[provider];
  const list = state.modelLists[provider];
  const live = !!list?.live && list.models.length > 0;
  const available = live ? list.models : preset.models;
  let featured = preset.models.filter((id) => available.includes(id));
  if (!featured.length) featured = available.slice(0, 6);
  const others = available.filter((id) => !featured.includes(id));
  const extra = current && !available.includes(current) ? [current] : [];
  const option = (id) => `<option value="${esc(id)}" ${id === current ? 'selected' : ''}>${esc(modelLabel(id))}</option>`;
  return [
    extra.map(option).join(''),
    `<optgroup label="Derniers modèles">${featured.map(option).join('')}</optgroup>`,
    others.length ? `<optgroup label="Tous les modèles (${others.length})">${others.map(option).join('')}</optgroup>` : '',
  ].join('');
}

function modelHint(provider) {
  const preset = AI_PRESETS[provider];
  const list = state.modelLists[provider];
  if (list?.loading) return '<span class="spinner spinner-xs"></span>Mise à jour de la liste…';
  if (list?.live) return `${icon('check', 12)}Liste à jour · ${list.models.length} modèles`;
  if (list?.error) return `${icon('alert', 12)}${esc(list.error)} Modèles conseillés affichés.`;
  if (!preset.modelsUrl && !hasKey(provider)) return 'Enregistrez la clé pour charger tous les modèles du compte.';
  return 'Modèles conseillés.';
}

function modelField(provider, current) {
  const preset = AI_PRESETS[provider];
  if (preset.custom) return textField('ai-model', 'Modèle', current, { placeholder: 'nom-du-modele', mono: true });
  const canRefresh = preset.modelsUrl || hasKey(provider);
  return `<div class="field">
      <span class="field-label">Modèle</span>
      <div class="field-row">
        <select id="ai-model" class="mono grow" aria-label="Modèle">${modelOptions(provider, current || preset.model)}</select>
        <button type="button" class="btn btn-icon" data-action="refresh-models" aria-label="Actualiser la liste des modèles" title="Actualiser la liste des modèles" ${canRefresh ? '' : 'disabled'}>${icon('refresh', 14)}</button>
      </div>
      <span class="field-hint field-status">${modelHint(provider)}</span>
    </div>`;
}

function aiConfig(provider, { model = '', baseUrl = '' } = {}) {
  const preset = AI_PRESETS[provider];
  if (!preset) {
    return `<div class="callout callout-info">${icon('info', 14)}<span>Sans fournisseur, l’interprétation vient du moteur de règles local. Rien ne quitte l’ordinateur.</span></div>`;
  }
  const keyLink = preset.keyUrl
    ? `<button type="button" class="btn btn-ghost btn-sm" data-action="open-url" data-url="${esc(preset.keyUrl)}">${icon('link', 14)}Créer une clé ${esc(preset.label)}</button>`
    : '';
  const endpoint = preset.custom
    ? textField('ai-base', 'Adresse compatible OpenAI', baseUrl, { placeholder: 'https://…/v1', mono: true })
    : '';
  return `<div id="ai-model-field">${modelField(provider, model)}</div>
    ${endpoint}
    <div class="field">
      <div class="field-head"><span class="field-label">Clé API ${esc(preset.label)}</span>${keyLink}</div>
      <div class="field-row">
        <label class="input-icon grow">${icon('key', 14)}<input id="ai-key" type="password" autocomplete="off" placeholder="${hasKey(provider) ? 'Remplacer la clé enregistrée' : 'Coller la clé'}" aria-label="Clé API ${esc(preset.label)}"></label>
        <button type="button" class="btn" data-action="save-key">${icon('save', 14)}Enregistrer</button>
        <button type="button" class="btn btn-ghost btn-icon" data-action="clear-key" aria-label="Effacer la clé" title="Effacer la clé" ${hasKey(provider) ? '' : 'disabled'}>${icon('trash', 14)}</button>
      </div>
      <span class="field-hint">Une clé par fournisseur, stockée dans le trousseau du système, jamais en clair.</span>
    </div>`;
}

function refreshAiConfig(provider, values) {
  if (!$('ai-config')) return;
  $('ai-config').innerHTML = aiConfig(provider, values);
  $('ai-key-chip').innerHTML = keyChip(provider);
  enhanceSelects();
}

function refreshModelField(provider) {
  if (!$('ai-model-field') || selectedProvider() !== provider) return;
  $('ai-model-field').innerHTML = modelField(provider, $('ai-model')?.value || '');
  enhanceSelects();
}

async function loadModels(provider, force = false) {
  const preset = AI_PRESETS[provider];
  if (!preset || preset.custom) return;
  if (!preset.modelsUrl && !hasKey(provider)) return;
  const entry = state.modelLists[provider];
  if (entry?.loading || (entry && !force)) return;
  state.modelLists[provider] = { models: entry?.models || [], live: !!entry?.live, loading: true };
  refreshModelField(provider);
  try {
    const result = await tiny.api.call('listModels', { provider });
    state.modelLists[provider] = { models: result.models || [], live: !!result.live };
  } catch (error) {
    state.modelLists[provider] = { models: entry?.models || [], live: !!entry?.live, error: String(error?.message || error) };
  }
  refreshModelField(provider);
}

function fieldInput(field) {
  return stepper({
    attr: `data-threshold="${esc(field.key)}"`,
    value: state.settings.thresholds[field.key],
    step: field.step,
    unit: field.unit,
    label: field.label,
  });
}

function textField(id, label, value, { placeholder = '', inputmode = '', className = '', mono = false } = {}) {
  return `<label class="field ${className}"><span class="field-label">${esc(label)}</span><input id="${id}" type="text" ${mono ? 'class="mono"' : ''} value="${esc(value)}" ${placeholder ? `placeholder="${esc(placeholder)}"` : ''} ${inputmode ? `inputmode="${inputmode}"` : ''}></label>`;
}

function render() {
  if (!state.settings) return;
  document.documentElement.dataset.theme = state.settings.theme;
  $('top-title').textContent = TITLES[state.screen];
  const file = currentFile();
  $('context').textContent = file?.parsed?.ok
    ? `${file.name} · ${frDate(file.date)} · ${frClock(file.stats.start)} – ${frClock(file.stats.end)}`
    : 'Nissan Sunny N14 · GA14DE · 1995';
  $('nav').innerHTML = NAV.map(([screen, iconName]) => {
    const badge = screen === 'import' && state.files.length ? `<span class="nav-count">${state.files.length}</span>` : '';
    const dot = screen === 'rapport' && state.report ? '<span class="nav-dot" aria-hidden="true"></span>' : '';
    return `<button type="button" class="nav-item" data-screen="${screen}" ${screen === state.screen ? 'aria-current="page"' : ''}>${icon(iconName, 18)}<span>${esc(TITLES[screen])}</span>${badge}${dot}</button>`;
  }).join('');
  const vehicle = state.settings.vehicle;
  $('vehicle-card').innerHTML = `<div class="vehicle-head"><span class="group-label">Profil véhicule</span><span class="dot dot-ok" aria-hidden="true"></span></div>
    <strong class="vehicle-name">${esc(vehicle.name)}</strong>
    <div class="tags"><span class="tag">${esc(vehicle.displacement)}</span><span class="tag">${esc(vehicle.engine)}</span><span class="tag">${esc(String(vehicle.year))}</span></div>
    <span class="vehicle-sub">${esc(vehicle.transmission)}</span>`;
  const views = { import: renderImport, analyse: renderAnalyse, session: renderSession, rapport: renderReport, bibliotheque: renderLibrary, reglages: renderSettings };
  $('main').innerHTML = views[state.screen]();
  $('main').scrollTop = state.screen === state.lastScreen ? $('main').scrollTop : 0;
  state.lastScreen = state.screen;
  const ai = state.settings.ai;
  refreshAiStatus();
  saveWorkspace();
  $('status').textContent = state.status;
  if (state.screen === 'reglages') loadModels(ai.provider);
  if (state.screen === 'analyse' || state.screen === 'session') {
    bindChart();
    draw();
  }
  enhanceSelects();
}

let openSelect = null;

function closeSelectList() {
  if (!openSelect) return;
  openSelect.button.setAttribute('aria-expanded', 'false');
  openSelect.list.remove();
  openSelect = null;
}

function positionSelectList(button, list) {
  const rect = button.getBoundingClientRect();
  const width = Math.max(rect.width, 180);
  list.style.minWidth = `${width}px`;
  const height = Math.min(280, list.scrollHeight);
  const spaceBelow = window.innerHeight - rect.bottom - 8;
  const top = spaceBelow < height && rect.top > spaceBelow
    ? Math.max(8, rect.top - height - 4)
    : rect.bottom + 4;
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
  list.style.top = `${top}px`;
  list.style.left = `${left}px`;
}

function syncSelectTrigger(wrap) {
  const select = wrap.querySelector('select');
  const button = wrap.querySelector('.select-trigger');
  const option = select.selectedOptions[0];
  button.querySelector('span').textContent = option ? option.textContent : '';
  button.disabled = select.disabled;
}

function chooseSelectOption(value) {
  if (!openSelect) return;
  const { wrap, select, button } = openSelect;
  if (select.value !== value) {
    select.value = value;
    syncSelectTrigger(wrap);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  closeSelectList();
  if (button.isConnected) button.focus();
}

function openSelectList(wrap) {
  const select = wrap.querySelector('select');
  const button = wrap.querySelector('.select-trigger');
  if (!select || select.disabled) return;
  if (openSelect?.wrap === wrap) {
    closeSelectList();
    return;
  }
  closeSelectList();
  const list = document.createElement('div');
  list.className = `select-list${select.classList.contains('mono') ? ' mono' : ''}`;
  list.setAttribute('role', 'listbox');
  for (const option of select.options) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'select-option';
    item.setAttribute('role', 'option');
    item.dataset.value = option.value;
    item.textContent = option.textContent;
    item.setAttribute('aria-selected', String(option.selected));
    item.disabled = option.disabled;
    list.appendChild(item);
  }
  document.body.appendChild(list);
  positionSelectList(button, list);
  button.setAttribute('aria-expanded', 'true');
  openSelect = { wrap, select, button, list };
  list.addEventListener('click', (event) => {
    const option = eventTargetElement(event)?.closest('.select-option');
    if (option && openSelect?.list === list && !option.disabled) chooseSelectOption(option.dataset.value);
  });
  (list.querySelector('[aria-selected="true"]') || list.querySelector('.select-option'))?.focus();
}

function enhanceSelects() {
  closeSelectList();
  for (const select of document.querySelectorAll('select')) {
    if (select.closest('.select')) continue;
    const wrap = document.createElement('div');
    wrap.className = ['select', select.classList.contains('mono') ? 'mono' : '', select.classList.contains('control-sm') ? 'control-sm' : '', select.classList.contains('grow') ? 'grow' : ''].filter(Boolean).join(' ');
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);
    select.classList.add('select-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'select-trigger';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    if (select.getAttribute('aria-label')) button.setAttribute('aria-label', select.getAttribute('aria-label'));
    button.innerHTML = '<span></span>';
    wrap.appendChild(button);
    syncSelectTrigger(wrap);
  }
}

function moveSelectFocus(step) {
  if (!openSelect) return;
  const items = [...openSelect.list.querySelectorAll('.select-option:not(:disabled)')];
  if (!items.length) return;
  const index = Math.max(0, items.indexOf(document.activeElement));
  items[(index + step + items.length) % items.length].focus();
}

async function chooseDate(id, value) {
  const file = fileById(id);
  if (!file) return;
  if (!value) {
    file.date = null;
    file.dateSource = 'ambigu';
  } else {
    const [y, m, d] = value.split('-').map(Number);
    file.date = { y, m, d };
    file.dateSource = 'user';
    state.settings.dateChoices[file.dateMemoryKey] = file.date;
    await persistSettings();
  }
  decorate(file);
  refreshSessions();
  render();
}

async function correctDate(id) {
  const text = await tiny.dialog.prompt('Date du fichier', { default: '03/04/2026' });
  if (!text) return;
  const date = parseFrDate(text);
  if (!date) {
    setStatus('Date attendue au format JJ/MM/AAAA.');
    return;
  }
  const file = fileById(id);
  file.date = date;
  file.dateSource = 'user';
  state.settings.dateChoices[file.dateMemoryKey] = date;
  await persistSettings();
  decorate(file);
  refreshSessions();
  render();
}

async function mergeDate(key) {
  if (!state.settings.mergedDates.includes(key)) state.settings.mergedDates.push(key);
  await persistSettings();
  refreshSessions();
  setStatus('Trajet regroupé.');
  render();
}

function readSettingsForm() {
  const thresholds = { ...state.settings.thresholds };
  document.querySelectorAll('[data-threshold]').forEach((input) => {
    const n = Number(input.value);
    if (Number.isFinite(n)) thresholds[input.dataset.threshold] = n;
  });
  state.settings.thresholds = thresholds;
  state.settings.theme = document.querySelector('input[name="theme"]:checked')?.value === 'light' ? 'light' : 'dark';
  state.settings.vehicle = {
    ...state.settings.vehicle,
    name: $('vehicle-name').value,
    year: Number($('vehicle-year').value) || state.settings.vehicle.year,
    engine: $('vehicle-engine').value,
    displacement: $('vehicle-displacement').value,
    body: $('vehicle-body').value,
    transmission: $('vehicle-transmission').value,
    notes: $('vehicle-notes').value,
  };
  const provider = selectedProvider();
  state.settings.ai = {
    ...state.settings.ai,
    provider,
    model: $('ai-model')?.value.trim() || '',
    baseUrl: $('ai-base') ? $('ai-base').value.trim() : state.settings.ai.baseUrl,
    monthlyTokens: Number($('ai-cap').value) || 0,
  };
}

function aiFormValues() {
  return { model: $('ai-model')?.value || '', baseUrl: $('ai-base') ? $('ai-base').value : state.settings.ai.baseUrl };
}

function refreshAiStatus() {
  const ai = state.settings.ai;
  $('status-ai').innerHTML = hasKey()
    ? `<span class="dot dot-ok" aria-hidden="true"></span>IA : ${esc(AI_PRESETS[ai.provider]?.label || ai.provider)} · ${esc(ai.model)}`
    : '<span class="dot dot-muted" aria-hidden="true"></span>IA non configurée · analyses locales';
}

async function saveSettings() {
  readSettingsForm();
  await persistSettings();
  for (const file of state.files) decorate(file);
  refreshSessions();
  setStatus('Réglages enregistrés. Analyses recalculées.');
  render();
}

async function saveKey() {
  const provider = selectedProvider();
  const key = $('ai-key')?.value?.trim();
  if (!provider || !key) return;
  const result = await tiny.api.call('setApiKey', { key, provider });
  state.keys = result.keys;
  refreshAiConfig(provider, aiFormValues());
  refreshAiStatus();
  setStatus(`Clé ${AI_PRESETS[provider].label} enregistrée dans le trousseau.`);
  if (!AI_PRESETS[provider].modelsUrl) loadModels(provider, true);
}

async function clearKey() {
  const provider = selectedProvider();
  if (!provider) return;
  const result = await tiny.api.call('clearApiKey', { provider });
  state.keys = result.keys;
  refreshAiConfig(provider, aiFormValues());
  refreshAiStatus();
  setStatus(`Clé ${AI_PRESETS[provider].label} effacée.`);
}

async function sendAi(question) {
  if (!state.report) await prepareReport();
  if (!state.report) return;
  const dossier = $('dossier')?.value ?? state.dossierText;
  state.dossierText = dossier;
  const messages = question
    ? [{ role: 'user', content: dossier }, ...state.chat, { role: 'user', content: question }]
    : [{ role: 'user', content: dossier }];
  if (question) state.chat.push({ role: 'user', content: question });
  state.ai.running = true;
  state.ai.target = question ? 'chat' : 'report';
  state.ai.text = '';
  state.ai.error = '';
  render();
  try {
    let result = await tiny.api.call('analyseIa', { dossier, messages, scope: scopeLabel(), ignoreCap: false });
    if (result?.reason === 'plafond') {
      const ok = await tiny.dialog.confirm('Le plafond mensuel estimé est dépassé.', { detail: `${result.used} jetons estimés pour un plafond de ${result.cap}. Envoyer quand même ?`, ok: 'Envoyer' });
      if (!ok) throw new Error('Envoi annulé.');
      result = await tiny.api.call('analyseIa', { dossier, messages, scope: scopeLabel(), ignoreCap: true });
    }
    if (!result?.ok) throw new Error(result?.reason || 'Réponse vide.');
    state.ai.text = result.text;
    state.ai.model = `${result.provider} · ${result.model}`;
    state.monthTokens = result.monthTokens ?? state.monthTokens;
    state.chat.push({ role: 'assistant', content: result.text });
    if (!question) {
      state.report.interpretation = result.text;
      state.report.modelName = state.ai.model;
      state.report.custom = true;
      state.chat = [{ role: 'assistant', content: result.text }];
      ensureReportChart();
      const id = await tiny.api.call('saveReport', {
        report: {
          title: state.report.scopeLabel,
          scope: state.scope,
          body: reportMarkdown({ ...state.report, interpretation: result.text }),
          model: state.ai.model,
          chart: state.report.chart?.print || null,
        },
      });
      state.savedReports = await tiny.api.call('listSavedReports');
      setStatus(`Rapport IA enregistré (#${id.id}).`);
    } else setStatus('Réponse reçue.');
    markReportDirty(0);
  } catch (error) {
    state.ai.error = String(error?.message || error);
    setStatus(state.ai.error);
    if (question && state.chat.at(-1)?.content === question) state.chat.pop();
  } finally {
    state.ai.running = false;
    render();
    if (question && state.ai.error && $('followup')) $('followup').value = question;
  }
}

async function exportAs(kind) {
  if (!state.report) await prepareReport();
  if (!state.report) return;
  const interpretation = currentInterpretation();
  const markdown = reportMarkdown({ ...state.report, interpretation });
  if (kind === 'copy') {
    await tiny.clipboard.write({ text: markdown });
    setStatus('Rapport copié.');
    return;
  }
  if (kind === 'print') {
    printReport();
    return;
  }
  const types = kind === 'html' ? ['html'] : kind === 'csv' ? ['csv'] : ['md'];
  const path = await tiny.dialog.saveFile({ types, name: kind === 'csv' ? 'evenements' : 'rapport-ecu' });
  if (!path) return;
  let text = markdown;
  if (kind === 'html') text = standaloneReport(markdown);
  if (kind === 'csv') text = eventsCsv(scopeFiles());
  await tiny.api.call('writeText', { path, text });
  setStatus(`Enregistré : ${path}`);
}

const EXPORT_CSS = `
body.report-doc { display: block; height: auto; overflow: visible; padding: 32px 16px 48px; background: var(--base); }
body.report-doc .report { max-width: 880px; margin: 0 auto; }
body.report-doc .interpretation { min-height: 0; }
body.report-doc input[type="checkbox"] { pointer-events: none; }`;

function freezeInterpretation(root, source) {
  const box = root.querySelector('#interpretation');
  if (!box) return null;
  const rendered = document.createElement('div');
  rendered.className = 'interpretation';
  rendered.innerHTML = interpretationHtml(source ?? box.textContent ?? '');
  box.replaceWith(rendered);
  return rendered;
}

function printReport() {
  const box = $('interpretation');
  if (!box) {
    window.print();
    return;
  }
  const rendered = freezeInterpretation(box.parentNode, currentInterpretation());
  const restore = () => {
    if (rendered?.isConnected) rendered.replaceWith(box);
    window.removeEventListener('afterprint', restore);
  };
  window.addEventListener('afterprint', restore);
  window.print();
}

function appCss() {
  return [...document.styleSheets].map((sheet) => {
    try {
      return [...sheet.cssRules].map((rule) => rule.cssText).join('\n');
    } catch {
      return '';
    }
  }).join('\n');
}

function standaloneReport(markdown) {
  const root = $('report-root');
  if (!root) return `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><pre>${esc(markdown)}</pre></html>`;
  const copy = root.cloneNode(true);
  const boxes = root.querySelectorAll('input[type="checkbox"]');
  copy.querySelectorAll('input[type="checkbox"]').forEach((box, i) => box.toggleAttribute('checked', boxes[i]?.checked));
  copy.querySelectorAll('.chart-screen, .hint').forEach((node) => node.remove());
  copy.querySelectorAll('.chart-print').forEach((node) => node.classList.remove('chart-print'));
  freezeInterpretation(copy, currentInterpretation());
  return `<!DOCTYPE html>
<html lang="fr" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(state.report.scopeLabel)} · ECU Analyse</title>
<style>${appCss()}${EXPORT_CSS}</style>
</head>
<body class="report-doc"><article class="report">${copy.innerHTML}</article></body>
</html>`;
}

function eventsCsv(files) {
  const lines = ['fichier,type,gravite,debut,fin,texte'];
  const cell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  for (const file of files) {
    for (const alert of file.analysis.alerts) {
      lines.push([file.name, alert.rule, alert.severity, alert.t0, alert.t1, alert.detail].map(cell).join(','));
    }
    for (const event of file.analysis.events) {
      lines.push([file.name, event.kind, 'evenement', event.t0, event.t1, event.label].map(cell).join(','));
    }
  }
  return lines.join('\n');
}

function handleMenu(id) {
  if (id === 'import') importDialog();
  if (id === 'folder') importFolder();
  if (id === 'export') exportAs('md');
  if (id === 'report') prepareReport();
}

function onMainClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, id, key, path } = target.dataset;
  if (action === 'import') importDialog();
  if (action === 'folder') importFolder();
  if (action === 'open-file') { state.activeId = id; setScreen('analyse'); }
  if (action === 'correct-date') correctDate(id);
  if (action === 'merge') mergeDate(key);
  if (action === 'zoom-in') zoomBy(1 / 1.18);
  if (action === 'zoom-out') zoomBy(1.18);
  if (action === 'trace') {
    if (state.traces.has(target.dataset.key)) state.traces.delete(target.dataset.key);
    else state.traces.add(target.dataset.key);
    target.setAttribute('aria-pressed', String(state.traces.has(target.dataset.key)));
    draw();
  }
  if (action === 'flag') {
    if (state.flagLanes.has(target.dataset.key)) state.flagLanes.delete(target.dataset.key);
    else state.flagLanes.add(target.dataset.key);
    target.setAttribute('aria-pressed', String(state.flagLanes.has(target.dataset.key)));
    draw();
  }
  if (action === 'ask') {
    const question = $('question')?.value?.trim() || '';
    state.scope = 'fichier';
    state.ai.text = '';
    prepareReport().then(() => { if (question) sendAi(question); });
  }
  if (action === 'send-ai') sendAi('');
  if (action === 'cancel-ai') tiny.api.call('cancelAi');
  if (action === 'rebuild-report') resetInterpretation();
  if (action === 'export-md') exportAs('md');
  if (action === 'export-html') exportAs('html');
  if (action === 'export-csv') exportAs('csv');
  if (action === 'export-copy') exportAs('copy');
  if (action === 'export-print') exportAs('print');
  if (action === 'followup') {
    const question = $('followup')?.value?.trim();
    if (question) sendAi(question);
  }
  if (action === 'goto-import') setScreen('import');
  if (action === 'report-file') { state.scope = 'fichier'; prepareReport(); }
  if (action === 'report-session') { state.scope = 'session'; prepareReport(); }
  if (action === 'report-lot') { state.scope = 'lot'; prepareReport(); }
  if (action === 'step') stepValue(target);
  if (action === 'reset-thresholds') {
    document.querySelectorAll('[data-threshold]').forEach((input) => {
      input.value = DEFAULT_THRESHOLDS[input.dataset.threshold];
    });
    setStatus('Seuils remis aux valeurs de départ. Enregistrez pour les appliquer.');
  }
  if (action === 'save-settings') saveSettings();
  if (action === 'save-key') saveKey().catch((error) => setStatus(String(error?.message || error)));
  if (action === 'clear-key') clearKey().catch((error) => setStatus(String(error?.message || error)));
  if (action === 'refresh-models') loadModels(selectedProvider(), true);
  if (action === 'open-url') tiny.app.shell.open(target.dataset.url).catch(() => setStatus(`Ouvrez ${target.dataset.url} dans le navigateur.`));
  if (action === 'library-open') ingestPaths([path]).then(() => { state.activeId = path; setScreen('analyse'); });
  if (action === 'open-saved') openSaved(Number(target.dataset.id));
}

function stepValue(button) {
  const input = button.closest('.stepper')?.querySelector('input');
  if (!input) return;
  const step = Number(input.step) || 1;
  const decimals = (String(input.step).split('.')[1] || '').length;
  const min = input.min === '' ? -Infinity : Number(input.min);
  const next = Math.max(min, (Number(input.value) || 0) + Number(button.dataset.dir) * step);
  input.value = next.toFixed(decimals);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function onMainChange(event) {
  const target = event.target;
  if (target.dataset.action === 'date') chooseDate(target.dataset.id, target.value);
  if (target.dataset.action === 'select') {
    const file = fileById(target.dataset.id);
    if (file) file.selected = target.checked;
    render();
  }
  if (target.dataset.action === 'select-all') {
    for (const file of state.files) file.selected = target.checked;
    render();
  }
  if (target.dataset.action === 'theme') document.documentElement.dataset.theme = target.value;
  if (target.name === 'ai-provider') {
    const provider = target.value;
    const saved = state.settings.ai;
    const model = provider === saved.provider ? saved.model : AI_PRESETS[provider]?.model || '';
    refreshAiConfig(provider, { model, baseUrl: saved.baseUrl });
    loadModels(provider);
  }
  if (target.dataset.action === 'active-file') { state.activeId = target.value; state.cacheKey = ''; render(); }
  if (target.dataset.action === 'active-session') { state.activeSessionId = target.value; state.cacheKey = ''; render(); }
  if (target.dataset.action === 'scope') { state.scope = target.value; prepareReport(); }
  if (target.dataset.action === 'sample') { state.includeSample = target.checked; prepareReport(); }
  if (target.dataset.action === 'note') {
    const row = state.library.find((item) => item.path === target.dataset.path);
    if (row) row.notes = target.value;
    const file = fileById(target.dataset.path);
    if (file) file.notes = target.value;
    tiny.api.call('saveNote', { path: target.dataset.path, notes: target.value });
  }
  if (target.id === 'lib-search') { state.libQuery = target.value; render(); }
  const box = event.target.closest('[data-check]');
  if (box && state.report) {
    state.report.checks[Number(box.dataset.check)].done = box.checked;
    markReportDirty(0);
  }
}

async function openSaved(id) {
  const report = await tiny.api.call('readReport', { id });
  setScreen('rapport');
  $('main').innerHTML = `<article class="report saved-report">
    <header class="report-head"><p class="eyebrow">Rapport enregistré · ${esc(isoToFr(report.created_at))}</p><h1>${esc(report.title)}</h1><p class="meta">${esc(report.model || 'Lecture locale')}</p></header>
    ${report.chart_png ? `<section class="report-chart"><h2>Courbes</h2><figure><img class="chart-img" src="${esc(report.chart_png)}" alt="Courbes du rapport"></figure></section>` : ''}
    <section><pre class="code-view">${esc(report.body_md)}</pre></section>
  </article>`;
}

async function init() {
  if (!globalThis.tiny) {
    $('main').innerHTML = emptyState('info', 'Application de bureau', 'Ouvrez ECU Analyse avec tinyjs dev.');
    return;
  }
  const loaded = await tiny.api.call('loadState');
  state.settings = loaded.settings;
  state.keys = loaded.keys || {};
  state.monthTokens = loaded.monthTokens;
  state.library = loaded.library;
  state.savedReports = loaded.reports;
  document.documentElement.dataset.theme = state.settings.theme;
  await tiny.win.setChrome({ menu: false });
  await tiny.menu.set([
    { role: 'edit', items: [{ role: 'standard' }] },
    { title: 'Fichier', items: [
      { id: 'import', label: 'Importer des CSV…', key: 'o' },
      { id: 'folder', label: 'Importer un dossier…' },
      { separator: true },
      { id: 'export', label: 'Exporter…', key: 'e' },
    ] },
    { title: 'Analyse', items: [{ id: 'report', label: 'Générer le rapport', key: 'g' }] },
  ]);
  tiny.menu.on(handleMenu);
  tiny.win.onDrop((paths) => ingestPaths(paths));
  tiny.api.on('open-files', ({ paths }) => ingestPaths(paths));
  tiny.api.on('ai-delta', ({ text }) => {
    state.ai.text += text;
    const node = state.ai.target === 'chat' ? $('ai-live') : $('interpretation');
    if (node) node.textContent = state.ai.text;
  });
  $('nav').addEventListener('click', (event) => {
    const button = event.target.closest('[data-screen]');
    if (button) setScreen(button.dataset.screen);
  });
  $('btn-ai').addEventListener('click', () => prepareReport());
  $('btn-import').addEventListener('click', () => importDialog());
  $('btn-export').addEventListener('click', () => exportAs('md'));
  $('main').addEventListener('click', onMainClick);
  $('main').addEventListener('change', onMainChange);
  document.addEventListener('click', (event) => {
    const target = eventTargetElement(event);
    if (!target) return;
    const trigger = target.closest('.select-trigger');
    if (trigger) {
      openSelectList(trigger.closest('.select'));
      return;
    }
    const labelled = target.closest('label')?.querySelector('.select');
    if (labelled && !target.closest('select, input, button, a')) {
      openSelectList(labelled);
      return;
    }
    const option = target.closest('.select-option');
    if (option && openSelect?.list.contains(option)) {
      chooseSelectOption(option.dataset.value);
      return;
    }
    if (openSelect && !target.closest('.select-list')) closeSelectList();
  });
  $('main').addEventListener('scroll', closeSelectList);
  $('main').addEventListener('input', (event) => {
    if (event.target.id === 'interpretation' && state.report) {
      state.report.interpretation = event.target.innerText;
      state.report.custom = true;
      markReportDirty();
    }
    if (event.target.id === 'lib-search') {
      state.libQuery = event.target.value;
      const caret = event.target.selectionStart;
      render();
      const again = $('lib-search');
      if (again) { again.focus(); again.selectionStart = again.selectionEnd = caret; }
    }
  });
  window.addEventListener('keydown', (event) => {
    if (openSelect) {
      if (event.key === 'Escape') {
        event.preventDefault();
        const button = openSelect.button;
        closeSelectList();
        button.focus();
        return;
      }
      if (event.key === 'ArrowDown') { event.preventDefault(); moveSelectFocus(1); return; }
      if (event.key === 'ArrowUp') { event.preventDefault(); moveSelectFocus(-1); return; }
      if (event.key === 'Enter' || event.key === ' ') {
        const option = document.activeElement?.closest?.('.select-option');
        if (option) { event.preventDefault(); chooseSelectOption(option.dataset.value); return; }
      }
      if (event.key === 'Tab') closeSelectList();
    } else if (eventTargetElement(event)?.closest('.select-trigger') && (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      openSelectList(eventTargetElement(event).closest('.select'));
      return;
    }
    const typing = eventTargetElement(event)?.closest('input, textarea, select, .select-trigger, [contenteditable="true"]');
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') { event.preventDefault(); importDialog(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g') { event.preventDefault(); prepareReport(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'e') { event.preventDefault(); exportAs('md'); }
    if (typing) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      if (state.cursor == null || !state.cache) return;
      const step = event.shiftKey ? 25 : 1;
      state.cursor = Math.max(state.view.i0, Math.min(state.view.i1 - 1, state.cursor + (event.key === 'ArrowRight' ? step : -step)));
      draw();
    }
  });
  window.addEventListener('pagehide', () => { flushReportSave(); });
  render();
  await restoreWorkspace(loaded.workspace);
}

init().catch((error) => {
  $('main').textContent = `Démarrage impossible : ${error?.message || error}`;
});
