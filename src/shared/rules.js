import { frClock, frNum } from './format.js';
import { normalizeThresholds } from './thresholds.js';

function spans(abs, pred, minMs) {
  const out = [];
  const n = abs.length;
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (pred(i)) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      close(out, abs, start, i - 1, minMs);
      start = -1;
    }
  }
  if (start >= 0) close(out, abs, start, n - 1, minMs);
  return out;
}

function close(out, abs, i0, i1, minMs) {
  if (i1 < i0) return;
  if (abs[i1] - abs[i0] >= minMs) out.push({ i0, i1, t0: abs[i0], t1: abs[i1] });
}

function rangeOf(values, i0, i1) {
  let min = Infinity;
  let max = -Infinity;
  let minI = i0;
  let maxI = i0;
  for (let i = i0; i <= i1; i++) {
    const v = values[i];
    if (v < min) { min = v; minI = i; }
    if (v > max) { max = v; maxI = i; }
  }
  return { min, max, minI, maxI };
}

function alert(rule, severity, title, detail, span, extra = {}) {
  return {
    rule,
    severity,
    title,
    detail,
    t0: span?.t0 ?? null,
    t1: span?.t1 ?? null,
    ...extra,
  };
}

const CHECKS = {
  idleHot: 'Contrôler le ralenti à chaud : prise d’air, canalisation d’admission, AAC et butée de papillon, moteur au-dessus de 80 °C.',
  idleCold: 'Le surrégime à froid est attendu. Le noter seulement s’il reste élevé une fois l’eau chaude.',
  temp: 'Vérifier le niveau de liquide, le calorstat, la sonde de température et le déclenchement du ventilateur.',
  fan: 'Contrôler le thermoswitch, le relais et le moteur du ventilateur.',
  voltageRun: 'Mesurer la tension de charge en roulage : batterie, alternateur, courroie et masse moteur.',
  voltageCrank: 'Tester la batterie au démarreur : état, cosses et tresse de masse.',
  o2: 'Vérifier que la sonde O2 oscille en boucle fermée, ainsi que son connecteur.',
  alpha: 'Chercher une prise d’air ou un mélange qui reste trop pauvre ou trop riche (A/F Alpha).',
  maf: 'Contrôler la tension du débitmètre au ralenti et l’étanchéité de la durite.',
  tps: 'Régler le contact de ralenti : papillon fermé entre 0,3 et 0,6 V.',
  fuelCut: 'La coupure d’injection en décélération est une information, pas une panne.',
};

export function checksFor(alerts) {
  const out = [];
  const seen = new Set();
  for (const item of alerts) {
    if (item.rule === 'fuelCut' || seen.has(item.rule)) continue;
    const text = CHECKS[item.rule];
    if (!text) continue;
    seen.add(item.rule);
    out.push({ rule: item.rule, text, done: false });
  }
  return out;
}

export function overallLevel(alerts) {
  if (alerts.some((a) => a.severity === 'critique')) return 'à corriger';
  if (alerts.some((a) => a.severity === 'attention')) return 'à surveiller';
  return 'bon';
}

/**
 * Moteur de règles local. Une alerte par règle et par fichier, sur la période la plus significative.
 */
export function analyse(parsed, abs, thresholdsInput) {
  const t = normalizeThresholds(thresholdsInput);
  const n = parsed.n;
  const alerts = [];
  const events = [];
  if (!n) return { alerts, events, level: 'bon' };

  const rpm = parsed.cols.rpm;
  const speed = parsed.cols.speed;
  const water = parsed.cols.water;
  const battery = parsed.cols.battery;
  const throttle = parsed.cols.throttle;
  const injector = parsed.cols.injector;
  const o2 = parsed.cols.o2;
  const air = parsed.cols.air;
  const alpha = parsed.cols.alpha;
  const closed = parsed.flags.closedThrottle;
  const start = parsed.flags.start;
  const fan = parsed.flags.fan;

  const sec = (s) => s * 1000;
  const pedalClosed = (i) => closed[i] === 1 || (throttle[i] >= t.tpsClosedMin && throttle[i] <= t.tpsClosedMax);
  const idle = (i) => speed[i] < 1 && pedalClosed(i) && rpm[i] > 400 && start[i] === 0;

  const hotIdle = spans(abs, (i) => idle(i) && water[i] > t.idleHotTempC, sec(t.idleHoldSec));
  if (hotIdle.length) {
    let min = Infinity;
    let max = -Infinity;
    let minT = hotIdle[0].t0;
    let maxT = hotIdle[0].t0;
    let samples = 0;
    for (const span of hotIdle) {
      const r = rangeOf(rpm, span.i0, span.i1);
      samples += span.i1 - span.i0 + 1;
      if (r.min < min) { min = r.min; minT = abs[r.minI]; }
      if (r.max > max) { max = r.max; maxT = abs[r.maxI]; }
    }
    if (min < t.idleHotRpmMin || max > t.idleHotRpmMax) {
      const low = min < t.idleHotRpmMin;
      const high = max > t.idleHotRpmMax;
      alerts.push(alert(
        'idleHot',
        'attention',
        'Ralenti chaud hors plage',
        `Régime ${frNum(min, 0)}–${frNum(max, 0)} tr/min alors que la plage de départ est ${frNum(t.idleHotRpmMin, 0)}–${frNum(t.idleHotRpmMax, 0)} tr/min, eau au-dessus de ${frNum(t.idleHotTempC, 0)} °C (${samples} échantillons).`,
        { t0: low ? minT : maxT, t1: high ? maxT : minT },
        { value: high ? max : min, unit: 'tr/min' },
      ));
    }
  }

  const coldIdle = spans(abs, (i) => idle(i) && water[i] < t.coldTempC && rpm[i] >= 950, sec(t.idleHoldSec));
  if (coldIdle.length) {
    const span = coldIdle[0];
    const r = rangeOf(rpm, span.i0, span.i1);
    const w = rangeOf(water, span.i0, span.i1);
    alerts.push(alert(
      'idleCold',
      'info',
      'Ralenti à froid surélevé',
      `${frNum(r.min, 0)}–${frNum(r.max, 0)} tr/min avec une eau de ${frNum(w.min, 0)}–${frNum(w.max, 0)} °C. Surrégime attendu tant que le moteur est froid.`,
      span,
      { value: r.max, unit: 'tr/min' },
    ));
  }

  const hot = spans(abs, (i) => water[i] > t.tempWarnC, sec(t.tempHoldSec));
  if (hot.length) {
    let peak = -Infinity;
    let peakT = hot[0].t0;
    let samples = 0;
    let crit = false;
    for (const span of hot) {
      const r = rangeOf(water, span.i0, span.i1);
      samples += span.i1 - span.i0 + 1;
      if (r.max > peak) { peak = r.max; peakT = abs[r.maxI]; }
      if (r.max > t.tempCritC) crit = true;
    }
    alerts.push(alert(
      'temp',
      crit ? 'critique' : 'attention',
      crit ? 'Température d’eau critique' : 'Température d’eau élevée',
      `Pointe à ${frNum(peak, 0)} °C (${frClock(peakT)}), ${samples} échantillons au-dessus de ${frNum(t.tempWarnC, 0)} °C.`,
      { t0: hot[0].t0, t1: hot[hot.length - 1].t1 },
      { value: peak, unit: '°C' },
    ));
  }

  const fanZone = spans(abs, (i) => water[i] >= t.fanOnC, sec(t.fanHoldSec));
  if (fanZone.length) {
    let on = 0;
    let total = 0;
    for (const span of fanZone) {
      for (let i = span.i0; i <= span.i1; i++) {
        total++;
        if (fan[i] === 1) on++;
      }
    }
    const fraction = total ? on / total : 0;
    if (fraction < t.fanMinFraction) {
      alerts.push(alert(
        'fan',
        'critique',
        'Ventilateur peu ou pas actif',
        `L’eau dépasse ${frNum(t.fanOnC, 0)} °C et le ventilateur n’est actif que ${frNum(fraction * 100, 0)} % du temps sur cette plage.`,
        { t0: fanZone[0].t0, t1: fanZone[fanZone.length - 1].t1 },
        { value: fraction * 100, unit: '%' },
      ));
    }
  }

  let excludeUntil = -Infinity;
  let crankUntil = -Infinity;
  let prevRpm = rpm[0];
  const crankIdx = [];
  const runIdx = [];
  for (let i = 0; i < n; i++) {
    if (start[i] === 1) {
      crankUntil = abs[i];
      excludeUntil = abs[i] + sec(t.postStartSec);
    }
    if (prevRpm < 150 && rpm[i] > 600) {
      crankUntil = Math.max(crankUntil, abs[i] + 1500);
      excludeUntil = Math.max(excludeUntil, abs[i] + sec(t.postStartSec));
    }
    const inCrank = start[i] === 1 || abs[i] <= crankUntil;
    if (inCrank) crankIdx.push(i);
    else if (abs[i] > excludeUntil && start[i] === 0 && (speed[i] >= 5 || rpm[i] >= 1500)) runIdx.push(i);
    prevRpm = rpm[i];
  }

  if (crankIdx.length) {
    let min = Infinity;
    let minI = crankIdx[0];
    for (const i of crankIdx) if (battery[i] < min) { min = battery[i]; minI = i; }
    if (min < t.crankVoltage) {
      alerts.push(alert(
        'voltageCrank',
        'attention',
        'Creux de tension au démarrage',
        `Minimum ${frNum(min, 2)} V à ${frClock(abs[minI])}, sous le seuil de ${frNum(t.crankVoltage, 1)} V.`,
        { t0: abs[minI], t1: abs[minI] },
        { value: min, unit: 'V' },
      ));
    }
  }

  if (runIdx.length) {
    let min = Infinity;
    let max = -Infinity;
    let minI = runIdx[0];
    let maxI = runIdx[0];
    for (const i of runIdx) {
      if (battery[i] < min) { min = battery[i]; minI = i; }
      if (battery[i] > max) { max = battery[i]; maxI = i; }
    }
    const isRun = new Uint8Array(n);
  for (const i of runIdx) isRun[i] = 1;
  const lowSpans = spans(abs, (i) => isRun[i] === 1 && battery[i] < t.voltageWarn, sec(t.voltageHoldSec));
    if (max > t.voltageCritHigh) {
      alerts.push(alert(
        'voltageRun',
        'critique',
        'Tension de charge trop haute',
        `Pointe à ${frNum(max, 2)} V en roulage (${frClock(abs[maxI])}).`,
        { t0: abs[maxI], t1: abs[maxI] },
        { value: max, unit: 'V' },
      ));
    } else if (lowSpans.length && min < t.voltageCritLow) {
      alerts.push(alert(
        'voltageRun',
        'critique',
        'Tension de charge trop basse',
        `Minimum ${frNum(min, 2)} V en roulage (${frClock(abs[minI])}), sous ${frNum(t.voltageCritLow, 1)} V.`,
        { t0: abs[minI], t1: abs[minI] },
        { value: min, unit: 'V' },
      ));
    } else if (lowSpans.length) {
      alerts.push(alert(
        'voltageRun',
        'attention',
        'Tension de charge faible',
        `Minimum ${frNum(min, 2)} V en roulage (${frClock(abs[minI])}), sous ${frNum(t.voltageWarn, 1)} V.`,
        { t0: abs[minI], t1: abs[minI] },
        { value: min, unit: 'V' },
      ));
    }
  }

  const closedLoop = (i) => water[i] >= t.idleHotTempC && rpm[i] > 700 && injector[i] > 1 && start[i] === 0
    && !(pedalClosed(i) && rpm[i] > t.fuelCutRpm);
  const stuck = spans(abs, (i) => {
    if (!closedLoop(i)) return false;
    const t0 = abs[i] - sec(t.o2StuckSec);
    let min = o2[i];
    let max = o2[i];
    let count = 0;
    for (let j = i; j >= 0 && abs[j] >= t0; j--) {
      if (!closedLoop(j)) return false;
      if (o2[j] < min) min = o2[j];
      if (o2[j] > max) max = o2[j];
      count++;
    }
    return count > 5 && max - min < t.o2MinSpan;
  }, sec(t.o2StuckSec));
  if (stuck.length) {
    const longest = stuck.reduce((a, b) => (b.t1 - b.t0 > a.t1 - a.t0 ? b : a));
    const r = rangeOf(o2, longest.i0, longest.i1);
    alerts.push(alert(
      'o2',
      'attention',
      'Sonde O2 peu mobile',
      `Variation de seulement ${frNum(r.max - r.min, 2)} V pendant ${frNum((longest.t1 - longest.t0) / 1000, 1)} s en boucle fermée présumée (${frClock(longest.t0)}).`,
      longest,
      { value: r.max - r.min, unit: 'V' },
    ));
  }

  const afBad = spans(abs, (i) => {
    if (rpm[i] < 400 || start[i] === 1) return false;
    if (pedalClosed(i) && rpm[i] > t.fuelCutRpm && injector[i] < 1) return false;
    return alpha[i] < t.afMin || alpha[i] > t.afMax;
  }, sec(t.afHoldSec));
  if (afBad.length) {
    let min = Infinity;
    let max = -Infinity;
    for (const span of afBad) {
      const r = rangeOf(alpha, span.i0, span.i1);
      if (r.min < min) min = r.min;
      if (r.max > max) max = r.max;
    }
    const longest = afBad.reduce((a, b) => (b.t1 - b.t0 > a.t1 - a.t0 ? b : a));
    alerts.push(alert(
      'alpha',
      'attention',
      'Correction A/F Alpha prolongée',
      `Hors ${frNum(t.afMin, 0)}–${frNum(t.afMax, 0)} % pendant ${frNum((longest.t1 - longest.t0) / 1000, 0)} s. Valeurs extrêmes ${frNum(min, 0)}–${frNum(max, 0)} %.`,
      longest,
      { value: min < t.afMin ? min : max, unit: '%' },
    ));
  }

  const maf = spans(abs, (i) => idle(i) && water[i] > t.idleHotTempC && (air[i] < t.mafIdleMin || air[i] > t.mafIdleMax), sec(t.mafHoldSec));
  if (maf.length) {
    const span = maf[0];
    const r = rangeOf(air, span.i0, span.i1);
    alerts.push(alert(
      'maf',
      'attention',
      'Débitmètre hors plage au ralenti',
      `${frNum(r.min, 2)}–${frNum(r.max, 2)} V au ralenti chaud, en dehors de ${frNum(t.mafIdleMin, 2)}–${frNum(t.mafIdleMax, 2)} V.`,
      span,
      { value: r.min < t.mafIdleMin ? r.min : r.max, unit: 'V' },
    ));
  }

  const tps = spans(abs, (i) => {
    if (rpm[i] < 400) return false;
    const voltageClosed = throttle[i] >= t.tpsClosedMin && throttle[i] <= t.tpsClosedMax;
    if (closed[i] === 1 && !voltageClosed) return true;
    return speed[i] < 1 && closed[i] === 0 && voltageClosed;
  }, sec(t.tpsHoldSec));
  if (tps.length) {
    const span = tps.reduce((a, b) => (b.t1 - b.t0 > a.t1 - a.t0 ? b : a));
    const r = rangeOf(throttle, span.i0, span.i1);
    let switchOn = 0;
    for (let i = span.i0; i <= span.i1; i++) if (closed[i] === 1) switchOn++;
    const switchClosed = switchOn > (span.i1 - span.i0 + 1) / 2;
    alerts.push(alert(
      'tps',
      'attention',
      'Contact de ralenti incohérent',
      switchClosed
        ? `Contact de ralenti à 1, mais tension papillon ${frNum(r.min, 2)}–${frNum(r.max, 2)} V, hors ${frNum(t.tpsClosedMin, 2)}–${frNum(t.tpsClosedMax, 2)} V.`
        : `Tension papillon ${frNum(r.min, 2)}–${frNum(r.max, 2)} V (plage fermée) alors que le contact de ralenti reste à 0.`,
      span,
      { value: r.max, unit: 'V' },
    ));
  }

  const cuts = spans(abs, (i) => rpm[i] > t.fuelCutRpm && pedalClosed(i) && speed[i] > 10 && injector[i] < 0.8, sec(t.fuelCutHoldSec));
  if (cuts.length) {
    alerts.push(alert(
      'fuelCut',
      'info',
      'Coupure d’injection en décélération',
      `${cuts.length} passage${cuts.length > 1 ? 's' : ''} avec papillon fermé, régime au-dessus de ${frNum(t.fuelCutRpm, 0)} tr/min et injection très basse.`,
      cuts[0],
    ));
  }

  pushEvents(events, abs, rpm, speed, throttle, fan, start, closed, injector, t);
  const rank = { critique: 0, attention: 1, info: 2 };
  alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return { alerts, events, level: overallLevel(alerts) };
}

function pushEvents(events, abs, rpm, speed, throttle, fan, start, closed, injector, t) {
  const n = abs.length;
  const add = (kind, i0, i1, label) => {
    events.push({ kind, t0: abs[i0], t1: abs[i1], label });
  };

  for (const span of spans(abs, (i) => start[i] === 1, 100)) add('start', span.i0, span.i1, 'Démarrage');

  let arm = rpm[0] < 200;
  for (let i = 1; i < n; i++) {
    if (rpm[i] < 150) arm = true;
    if (arm && rpm[i] > 600) {
      add('start', Math.max(0, i - 5), i, 'Montée en régime');
      arm = false;
      i += 20;
    }
  }

  for (const span of spans(abs, (i) => speed[i] < 1 && (closed[i] === 1 || (throttle[i] >= t.tpsClosedMin && throttle[i] <= t.tpsClosedMax)) && rpm[i] > 500, 2000).slice(0, 8)) {
    add('idle', span.i0, span.i1, 'Ralenti');
  }

  let lastAccel = -Infinity;
  for (let i = 0; i < n; i++) {
    if (abs[i] < lastAccel) continue;
    const limit = abs[i] + 1000;
    let j = i;
    while (j + 1 < n && abs[j + 1] <= limit) j++;
    if (j > i && throttle[j] - throttle[i] >= 0.8 && rpm[j] - rpm[i] >= 300) {
      add('accel', i, j, 'Accélération');
      lastAccel = abs[j] + 3000;
    }
  }

  for (const span of spans(abs, (i) => throttle[i] >= t.wotThrottleV, 300).slice(0, 12)) {
    add('wot', span.i0, span.i1, 'Pleine charge');
  }
  for (const span of spans(abs, (i) => rpm[i] > t.fuelCutRpm && (closed[i] === 1 || (throttle[i] >= t.tpsClosedMin && throttle[i] <= t.tpsClosedMax)) && speed[i] > 10 && injector[i] < 0.8, 400).slice(0, 12)) {
    add('decel', span.i0, span.i1, 'Décélération');
  }
  for (const span of spans(abs, (i) => fan[i] === 1, 300).slice(0, 12)) {
    add('fan', span.i0, span.i1, 'Ventilateur');
  }

  if (events.length > 80) events.length = 80;
}

export const SEVERITY_LABEL = {
  critique: 'Critique',
  attention: 'Attention',
  info: 'Info',
};
