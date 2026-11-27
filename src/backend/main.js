import { SYSTEM_PROMPT } from '../shared/dossier.js';
import { AI_PRESETS, DEFAULT_VEHICLE, normalizeThresholds } from '../shared/thresholds.js';
import { listModels, runAi } from './ai.js';
import {
  listFiles,
  listReports,
  logAi,
  monthTokens,
  openDatabase,
  readReport,
  readReportState,
  saveReport,
  writeReportState,
  setNotes,
  upsertFile,
} from './db.js';

const dec = new TextDecoder();
let aiAbort = null;

const SETTINGS_KEY = 'settings';
const WORKSPACE_KEY = 'workspace';

function baseName(path) {
  return String(path).split(/[/\\]/).pop();
}

async function settingsOf(app) {
  const saved = await app.store.get(SETTINGS_KEY);
  const ai = saved?.ai && typeof saved.ai === 'object' ? saved.ai : {};
  const provider = AI_PRESETS[ai.provider] ? ai.provider : '';
  return {
    thresholds: normalizeThresholds(saved?.thresholds),
    theme: saved?.theme === 'light' ? 'light' : 'dark',
    vehicle: { ...DEFAULT_VEHICLE, ...(saved?.vehicle || {}) },
    ai: {
      provider,
      model: typeof ai.model === 'string' ? ai.model : (AI_PRESETS[provider]?.model || ''),
      baseUrl: typeof ai.baseUrl === 'string' ? ai.baseUrl : '',
      monthlyTokens: Number(ai.monthlyTokens) || 0,
    },
    dateChoices: saved?.dateChoices && typeof saved.dateChoices === 'object' ? saved.dateChoices : {},
    mergedDates: Array.isArray(saved?.mergedDates) ? saved.mergedDates : [],
  };
}

async function writeSettings(app, next) {
  const ok = await app.store.set(SETTINGS_KEY, next);
  return ok;
}

// Every provider requires user/assistant turns that alternate, open with the
// dossier and end on a user message (no assistant prefill).
function conversation(messages, dossier) {
  const list = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
  if (!list.length || list[0].role !== 'user') list.unshift({ role: 'user', content: dossier });
  const kept = list.length > 13 ? [list[0], ...list.slice(-12)] : list;
  const merged = [];
  for (const m of kept) {
    const last = merged[merged.length - 1];
    if (last?.role === m.role) last.content += `\n\n${m.content}`;
    else merged.push({ ...m });
  }
  while (merged.length > 1 && merged[merged.length - 1].role !== 'user') merged.pop();
  return merged;
}

const LEGACY_KEY = 'ai.apiKey';

function keyName(provider) {
  if (!AI_PRESETS[provider]) throw new Error('Fournisseur inconnu.');
  return `ai.apiKey.${provider}`;
}

async function keyFor(app, provider) {
  try {
    return (await app.secrets.get(keyName(provider))) || '';
  } catch {
    return '';
  }
}

async function migrateLegacyKey(app, provider) {
  try {
    const legacy = await app.secrets.get(LEGACY_KEY);
    if (!legacy || !AI_PRESETS[provider]) return;
    if (!(await keyFor(app, provider))) await app.secrets.set(keyName(provider), legacy);
    await app.secrets.delete(LEGACY_KEY);
  } catch {
    // trousseau indisponible : la clé reste à saisir
  }
}

async function keyStatus(app) {
  const keys = {};
  for (const provider of Object.keys(AI_PRESETS)) keys[provider] = !!(await keyFor(app, provider));
  return keys;
}

export const api = {
  async loadState(_params, app) {
    const database = await openDatabase(app);
    const settings = await settingsOf(app);
    await migrateLegacyKey(app, settings.ai.provider);
    const workspace = await app.store.get(WORKSPACE_KEY);
    return {
      settings,
      workspace: {
        paths: Array.isArray(workspace?.paths) ? workspace.paths.filter((p) => typeof p === 'string') : [],
        activeId: typeof workspace?.activeId === 'string' ? workspace.activeId : '',
      },
      keys: await keyStatus(app),
      monthTokens: monthTokens(database),
      library: await listFiles(database),
      reports: listReports(database),
    };
  },

  async saveSettings({ settings }, app) {
    const current = await settingsOf(app);
    const next = {
      thresholds: normalizeThresholds(settings?.thresholds || current.thresholds),
      theme: settings?.theme === 'light' ? 'light' : 'dark',
      vehicle: { ...DEFAULT_VEHICLE, ...(settings?.vehicle || current.vehicle) },
      ai: {
        provider: AI_PRESETS[settings?.ai?.provider] ? settings.ai.provider : '',
        model: String(settings?.ai?.model || ''),
        baseUrl: String(settings?.ai?.baseUrl || ''),
        monthlyTokens: Number(settings?.ai?.monthlyTokens) || 0,
      },
      dateChoices: settings?.dateChoices || current.dateChoices,
      mergedDates: Array.isArray(settings?.mergedDates) ? settings.mergedDates : current.mergedDates,
    };
    await writeSettings(app, next);
    return { ok: true, settings: next };
  },

  async setApiKey({ key, provider }, app) {
    const value = String(key || '').trim();
    if (!value) throw new Error('Clé vide.');
    const ok = await app.secrets.set(keyName(provider), value);
    if (!ok) throw new Error('Le trousseau n’a pas enregistré la clé.');
    return { ok: true, keys: await keyStatus(app) };
  },

  async clearApiKey({ provider }, app) {
    await app.secrets.delete(keyName(provider));
    return { ok: true, keys: await keyStatus(app) };
  },

  async listModels({ provider, baseUrl }, app) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      return await listModels({ provider, baseUrl, apiKey: await keyFor(app, provider), signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  },

  async writeText({ path, text }) {
    if (!path) throw new Error('Chemin manquant.');
    await tjs.writeFile(path, String(text ?? ''));
    return { ok: true };
  },

  async loadCsv({ path }) {
    let st;
    try { st = await tjs.stat(path); } catch { throw new Error('Fichier introuvable.'); }
    if (!st.isFile) throw new Error('Ce chemin n’est pas un fichier.');
    if (st.size > 20 * 1024 * 1024) throw new Error('Fichier supérieur à 20 Mo.');
    const data = await tjs.readFile(path);
    return {
      path,
      name: baseName(path),
      size: st.size,
      mtimeMs: st.mtim instanceof Date ? st.mtim.getTime() : Number(st.mtim) || Date.now(),
      text: dec.decode(data),
    };
  },

  async listCsv({ path }) {
    let st;
    try { st = await tjs.stat(path); } catch { throw new Error('Dossier introuvable.'); }
    if (!st.isDirectory) throw new Error('Ce chemin n’est pas un dossier.');
    const paths = [];
    const iter = await tjs.readDir(path);
    for await (const entry of iter) {
      if (entry.name.startsWith('.')) continue;
      if (!entry.name.toLowerCase().endsWith('.csv')) continue;
      paths.push(`${String(path).replace(/[/\\]+$/, '')}/${entry.name}`);
    }
    paths.sort((a, b) => a.localeCompare(b, 'fr'));
    return { paths };
  },

  async rememberFile({ file }, app) {
    const database = await openDatabase(app);
    upsertFile(database, file);
    return { ok: true };
  },

  async saveNote({ path, notes }, app) {
    const database = await openDatabase(app);
    setNotes(database, path, String(notes || ''));
    return { ok: true };
  },

  async saveReport({ report }, app) {
    const database = await openDatabase(app);
    const chart = typeof report?.chart === 'string' && report.chart.startsWith('data:image/png;base64,') ? report.chart : null;
    const id = saveReport(database, {
      title: String(report?.title || 'Rapport'),
      scope: String(report?.scope || ''),
      body: String(report?.body || ''),
      model: String(report?.model || ''),
      chart,
    });
    return { ok: true, id };
  },

  async saveWorkspace({ paths, activeId }, app) {
    const list = Array.isArray(paths) ? [...new Set(paths.filter((p) => typeof p === 'string'))] : [];
    await app.store.set(WORKSPACE_KEY, { paths: list, activeId: typeof activeId === 'string' ? activeId : '' });
    return { ok: true };
  },

  async loadReportState({ key }, app) {
    const database = await openDatabase(app);
    return readReportState(database, String(key || ''));
  },

  async saveReportState({ key, value }, app) {
    if (!key) throw new Error('Clé de rapport manquante.');
    const database = await openDatabase(app);
    writeReportState(database, String(key), {
      interpretation: typeof value?.interpretation === 'string' ? value.interpretation : null,
      model: String(value?.model || ''),
      checks: Array.isArray(value?.checks) ? value.checks.map(String) : [],
      chat: Array.isArray(value?.chat)
        ? value.chat.filter((m) => m && typeof m.content === 'string').map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }))
        : [],
    });
    return { ok: true };
  },

  async listSavedReports(_params, app) {
    return listReports(await openDatabase(app));
  },

  async readReport({ id }, app) {
    const database = await openDatabase(app);
    const report = readReport(database, id);
    if (!report) throw new Error('Rapport introuvable.');
    return report;
  },

  async analyseIa({ dossier, messages, scope, ignoreCap }, app) {
    const settings = await settingsOf(app);
    const provider = settings.ai.provider;
    const model = settings.ai.model;
    if (!provider || !model) throw new Error('Choisissez un fournisseur et un modèle dans les réglages.');
    const apiKey = await keyFor(app, provider);
    if (!apiKey) throw new Error(`Aucune clé ${AI_PRESETS[provider].label} dans le trousseau.`);
    const database = await openDatabase(app);
    const used = monthTokens(database);
    const cap = settings.ai.monthlyTokens;
    if (cap > 0 && used > cap && !ignoreCap) {
      return { ok: false, reason: 'plafond', used, cap };
    }
    if (aiAbort) aiAbort.abort();
    const controller = new AbortController();
    aiAbort = controller;
    // A silence limit, not a total one: a long interpretation streams for minutes.
    let timer = null;
    const arm = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), ms);
    };
    arm(120000);
    const payload = typeof dossier === 'string' ? dossier : JSON.stringify(dossier);
    const chat = conversation(messages, payload);
    const started = chat.reduce((s, m) => s + m.content.length, 0);
    try {
      const text = await runAi({
        provider,
        model,
        baseUrl: settings.ai.baseUrl,
        apiKey,
        system: SYSTEM_PROMPT,
        messages: chat,
        signal: controller.signal,
        allowRetry: true,
        received: false,
        onActivity: () => arm(120000),
        onDelta: (chunk) => {
          app.push('ai-delta', { text: chunk });
        },
      });
      logAi(database, { provider, model, scope: scope || '', chars: started, estTokens: Math.ceil(started / 4), ok: true });
      return { ok: true, text, model, provider, monthTokens: monthTokens(database) };
    } catch (error) {
      logAi(database, { provider, model, scope: scope || '', chars: started, estTokens: Math.ceil(started / 4), ok: false });
      if (controller.signal.aborted) {
        throw new Error('Le fournisseur n’a rien envoyé pendant 2 min, ou envoi annulé.');
      }
      throw new Error(String(error?.message || error));
    } finally {
      clearTimeout(timer);
      if (aiAbort === controller) aiAbort = null;
    }
  },

  async cancelAi() {
    if (aiAbort) aiAbort.abort();
    return { ok: true };
  },
};

export async function init(app) {
  await openDatabase(app);
  app.setTitle('ECU Analyse');
}

export function onOpenFiles(paths, app) {
  const list = Array.isArray(paths) ? paths : paths?.paths;
  if (list?.length) app.push('open-files', { paths: list });
}
