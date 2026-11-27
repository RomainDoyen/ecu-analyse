export const DEFAULT_THRESHOLDS = {
  gapMinutes: 10,
  idleHotRpmMin: 750,
  idleHotRpmMax: 900,
  idleHotTempC: 80,
  idleHoldSec: 3,
  coldTempC: 60,
  tempWarnC: 95,
  tempCritC: 105,
  tempHoldSec: 1,
  fanOnC: 95,
  fanMinFraction: 0.5,
  fanHoldSec: 3,
  voltageWarn: 13,
  voltageCritLow: 12.5,
  voltageCritHigh: 15,
  voltageHoldSec: 1,
  crankVoltage: 9.6,
  postStartSec: 10,
  o2StuckSec: 2,
  o2MinSpan: 0.15,
  afMin: 85,
  afMax: 115,
  afHoldSec: 10,
  mafIdleMin: 1.3,
  mafIdleMax: 2.2,
  mafHoldSec: 3,
  tpsClosedMin: 0.3,
  tpsClosedMax: 0.6,
  tpsHoldSec: 2,
  fuelCutRpm: 1500,
  fuelCutHoldSec: 0.5,
  wotThrottleV: 3.2,
};

export const THRESHOLD_FIELDS = [
  { key: 'gapMinutes', label: 'Écart maximum pour une même session', unit: 'min', step: 1, group: 'principal' },
  { key: 'idleHotRpmMin', label: 'Ralenti chaud, régime minimum', unit: 'tr/min', step: 10, group: 'principal' },
  { key: 'idleHotRpmMax', label: 'Ralenti chaud, régime maximum', unit: 'tr/min', step: 10, group: 'principal' },
  { key: 'idleHotTempC', label: 'Ralenti considéré chaud à partir de', unit: '°C', step: 1, group: 'principal' },
  { key: 'coldTempC', label: 'Ralenti considéré froid sous', unit: '°C', step: 1, group: 'principal' },
  { key: 'tempWarnC', label: 'Température d’eau, attention', unit: '°C', step: 1, group: 'principal' },
  { key: 'tempCritC', label: 'Température d’eau, critique', unit: '°C', step: 1, group: 'principal' },
  { key: 'fanOnC', label: 'Mise en route attendue du ventilateur', unit: '°C', step: 1, group: 'principal' },
  { key: 'voltageWarn', label: 'Tension en charge, attention sous', unit: 'V', step: 0.1, group: 'principal' },
  { key: 'voltageCritLow', label: 'Tension en charge, critique sous', unit: 'V', step: 0.1, group: 'principal' },
  { key: 'voltageCritHigh', label: 'Tension en charge, critique au-dessus de', unit: 'V', step: 0.1, group: 'principal' },
  { key: 'crankVoltage', label: 'Creux de tension au démarrage sous', unit: 'V', step: 0.1, group: 'principal' },
  { key: 'afMin', label: 'A/F Alpha minimum', unit: '%', step: 1, group: 'principal' },
  { key: 'afMax', label: 'A/F Alpha maximum', unit: '%', step: 1, group: 'principal' },
  { key: 'afHoldSec', label: 'A/F Alpha hors plage pendant plus de', unit: 's', step: 1, group: 'principal' },
  { key: 'o2StuckSec', label: 'Sonde O2 figée pendant plus de', unit: 's', step: 0.5, group: 'principal' },
  { key: 'mafIdleMin', label: 'Débitmètre au ralenti, minimum', unit: 'V', step: 0.05, group: 'principal' },
  { key: 'mafIdleMax', label: 'Débitmètre au ralenti, maximum', unit: 'V', step: 0.05, group: 'principal' },
  { key: 'tpsClosedMin', label: 'Papillon fermé, tension minimum', unit: 'V', step: 0.05, group: 'principal' },
  { key: 'tpsClosedMax', label: 'Papillon fermé, tension maximum', unit: 'V', step: 0.05, group: 'principal' },
  { key: 'fuelCutRpm', label: 'Coupure d’injection à partir de', unit: 'tr/min', step: 50, group: 'principal' },
  { key: 'postStartSec', label: 'Ignorer la tension de charge après un démarrage', unit: 's', step: 1, group: 'avance' },
  { key: 'idleHoldSec', label: 'Durée minimum d’un ralenti', unit: 's', step: 0.5, group: 'avance' },
  { key: 'fanMinFraction', label: 'Part minimum du ventilateur une fois le seuil atteint', unit: '', step: 0.05, group: 'avance' },
  { key: 'fanHoldSec', label: 'Durée minimum au-dessus du seuil ventilateur', unit: 's', step: 0.5, group: 'avance' },
  { key: 'wotThrottleV', label: 'Pleine charge à partir de', unit: 'V', step: 0.1, group: 'avance' },
];

export function normalizeThresholds(input) {
  const out = { ...DEFAULT_THRESHOLDS };
  if (!input || typeof input !== 'object') return out;
  for (const field of THRESHOLD_FIELDS) {
    const n = Number(input[field.key]);
    if (Number.isFinite(n)) out[field.key] = n;
  }
  return out;
}

export const DEFAULT_VEHICLE = {
  name: 'Nissan Sunny N14',
  year: 1995,
  engine: 'GA14DE',
  displacement: '1,4 L',
  body: 'Berline',
  transmission: 'Boîte manuelle',
  notes: '',
};

// `models` sert de repli hors ligne et fixe l'ordre des modèles recommandés ;
// la liste complète vient de l'API du fournisseur (voir listModels côté backend).
export const AI_PRESETS = {
  mammouth: {
    label: 'Mammouth AI',
    hint: 'Tous les modèles, une clé',
    model: 'mammouth-recommended',
    baseUrl: 'https://api.mammouth.ai/v1',
    modelsUrl: 'https://api.mammouth.ai/public/models',
    keyUrl: 'https://mammouth.ai/app/account/settings/api',
    models: [
      'mammouth-recommended',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-fable-5.2',
      'claude-haiku-5-5',
      'gpt-6.2-sol',
      'gpt-6.2-astra',
      'gpt-6-luna',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-4-argon',
      'gemini-4-hydrogen',
      'grok-4.7',
      'mistral-large-4',
      'deepseek-v4-pro',
      'kimi-k3.1-pro',
      'glm-5.3',
      'qwen3.8-2.4t-a95b',
    ],
  },
  anthropic: {
    label: 'Anthropic',
    hint: 'Claude',
    model: 'claude-sonnet-5-5',
    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-haiku-5-5'],
  },
  openai: {
    label: 'OpenAI',
    hint: 'GPT',
    model: 'gpt-6.2-sol',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6-luna'],
  },
  gemini: {
    label: 'Google Gemini',
    hint: 'Gemini',
    model: 'gemini-4-neon',
    models: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'gemini-4-hydrogen'],
  },
  compatible: {
    label: 'Compatible OpenAI',
    hint: 'Adresse personnalisée',
    model: '',
    custom: true,
    models: [],
  },
};

const NON_CHAT = /embed|image|banana|whisper|tts|audio|transcri|realtime|moderation|dall-e|sora|search-preview|computer-use/i;

export function isChatModel(id) {
  return !NON_CHAT.test(String(id || ''));
}

export function endpointFor(provider, customBase) {
  const preset = AI_PRESETS[provider];
  return preset?.custom ? String(customBase || '').trim() : preset?.baseUrl || '';
}
