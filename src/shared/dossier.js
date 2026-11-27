import { FLAGS, NUMERIC } from './columns.js';
import { frDate, frNum } from './format.js';
import { lttb } from './lttb.js';

const CHANNELS = ['rpm', 'speed', 'water', 'battery', 'throttle', 'timing', 'aac', 'injector', 'duty', 'o2', 'air', 'alpha'];

function round(n, digits = 2) {
  if (n == null || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function channelBlock(stats) {
  const out = {};
  for (const key of CHANNELS) {
    const s = stats.channels[key];
    if (!s || s.n === 0) continue;
    const col = NUMERIC.find((c) => c.key === key);
    out[col.label] = {
      unite: col.unit,
      min: round(s.min),
      moyenne: round(s.mean),
      max: round(s.max),
      p05: round(s.p05),
      p95: round(s.p95),
    };
  }
  return out;
}

function signalBlock(stats) {
  const out = {};
  for (const col of FLAGS) {
    const s = stats.signals[col.key];
    out[col.label] = `${frNum(s.fraction * 100, 0)} %`;
  }
  return out;
}

export function buildDossier({ vehicle, files, thresholds, scopeLabel, focusFileId, includeSample = false }) {
  const focus = files.find((f) => f.id === focusFileId) || files[0];
  return {
    vehicule: {
      nom: vehicle.name,
      annee: vehicle.year,
      moteur: vehicle.engine,
      cylindree: vehicle.displacement,
      carrosserie: vehicle.body,
      boite: vehicle.transmission,
      notes: vehicle.notes || '',
    },
    portee: scopeLabel,
    fichiers: files.map((file) => ({
      nom: file.name,
      notes: file.notes || '',
      date: frDate(file.date),
      debut: file.stats.start,
      fin: file.stats.end,
      duree_s: round(file.stats.durationMs / 1000, 1),
      distance_km: round(file.stats.distanceKm, 2),
      carburant_l: round(file.stats.fuelL, 2),
      l_au_100: round(file.stats.lPer100, 1),
      lignes: file.stats.n,
      lignes_invalides: file.parsed.invalidCount,
      mesures: channelBlock(file.stats),
      signaux: signalBlock(file.stats),
      alertes: file.analysis.alerts.map((a) => ({
        gravite: a.severity,
        regle: a.rule,
        titre: a.title,
        detail: a.detail,
        debut: a.t0,
        fin: a.t1,
      })),
      evenements: file.analysis.events.slice(0, 40).map((e) => ({
        type: e.kind,
        libelle: e.label,
        debut: e.t0,
        fin: e.t1,
      })),
    })),
    seuils: thresholds,
    echantillon: includeSample && focus ? sampleAround(focus) : null,
  };
}

function sampleAround(file) {
  const alert = file.analysis.alerts.find((a) => a.severity !== 'info' && a.t0 != null);
  if (!alert || !file.abs?.length) return null;
  let center = 0;
  let best = Infinity;
  for (let i = 0; i < file.abs.length; i++) {
    const d = Math.abs(file.abs[i] - alert.t0);
    if (d < best) { best = d; center = i; }
  }
  const i0 = Math.max(0, center - 400);
  const i1 = Math.min(file.abs.length, center + 400);
  const x = [];
  const pack = { rpm: [], speed: [], water: [], battery: [], o2: [], alpha: [], throttle: [] };
  for (let i = i0; i < i1; i++) {
    x.push(file.abs[i]);
    for (const key of Object.keys(pack)) pack[key].push(file.parsed.cols[key][i]);
  }
  const reduced = { autour_de: alert.title, points: [] };
  const buckets = {};
  for (const key of Object.keys(pack)) buckets[key] = lttb(x, pack[key], 200);
  for (let i = 0; i < buckets.rpm.x.length; i++) {
    const row = { t: buckets.rpm.x[i] };
    for (const key of Object.keys(pack)) row[key] = round(buckets[key].y[i], 3);
    reduced.points.push(row);
  }
  return reduced;
}

export const SYSTEM_PROMPT = `Tu es un diagnosticien Nissan ECCS. Tu analyses uniquement le dossier JSON fourni, issu d'enregistrements ECU Talk d'une Nissan Sunny N14 1,4 L GA14DE (1995, boîte manuelle).
Règles :
- Réponds en français, en prose claire, utilisable à l'atelier.
- Ne cite que des chiffres présents dans le dossier. Si une valeur manque, dis-le.
- Distingue explicitement fait mesuré, hypothèse et vérification.
- Classe les causes probables par ordre de vraisemblance.
- N'affirme jamais une panne certaine.
- Propose d'abord des contrôles simples et peu coûteux.
- Structure ta réponse ainsi : synthèse en trois lignes avec un niveau (bon, à surveiller, à corriger) ; causes probables ; vérifications ; comparaison entre fichiers si plusieurs sont fournis.
- Les seuils du dossier sont des valeurs de départ, pas une référence d'usine certifiée.`;
