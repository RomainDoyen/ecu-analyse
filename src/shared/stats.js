import { NUMERIC, FLAGS } from './columns.js';

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  if (lo === hi) return sorted[lo];
  return sorted[lo] * (hi - i) + sorted[hi] * (i - lo);
}

export function seriesStats(values, { ignoreAtOrAbove = null } = {}) {
  const clean = [];
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (ignoreAtOrAbove != null && v >= ignoreAtOrAbove) continue;
    clean.push(v);
  }
  if (!clean.length) return { n: 0, min: null, max: null, mean: null, p05: null, p95: null };
  let min = clean[0];
  let max = clean[0];
  let sum = 0;
  for (const v of clean) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const sorted = clean.slice().sort((a, b) => a - b);
  return {
    n: clean.length,
    min,
    max,
    mean: sum / clean.length,
    p05: percentile(sorted, 0.05),
    p95: percentile(sorted, 0.95),
  };
}

function counterDelta(values) {
  if (values.length < 2) return 0;
  const simple = values[values.length - 1] - values[0];
  let sum = 0;
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0 && d < 5) sum += d;
  }
  if (simple >= 0 && Math.abs(simple - sum) < 0.25) return simple;
  return sum > 0 ? sum : Math.max(0, simple);
}

export function summarize(parsed, abs) {
  const channels = {};
  for (const col of NUMERIC) {
    const opts = col.key === 'econ' ? { ignoreAtOrAbove: 90 } : {};
    channels[col.key] = seriesStats(parsed.cols[col.key], opts);
  }
  const signals = {};
  for (const col of FLAGS) {
    const values = parsed.flags[col.key];
    let on = 0;
    for (const v of values) if (v === 1) on++;
    signals[col.key] = {
      on,
      fraction: values.length ? on / values.length : 0,
    };
  }
  const n = parsed.n;
  const durationMs = n > 1 ? abs[n - 1] - abs[0] : 0;
  const distanceKm = counterDelta(parsed.cols.distance);
  const fuelL = counterDelta(parsed.cols.fuel);
  const moving = durationMs > 0 ? distanceKm / (durationMs / 3600000) : null;
  return {
    n,
    durationMs,
    start: n ? abs[0] : null,
    end: n ? abs[n - 1] : null,
    firstDistance: n ? parsed.cols.distance[0] : null,
    lastDistance: n ? parsed.cols.distance[n - 1] : null,
    firstFuel: n ? parsed.cols.fuel[0] : null,
    lastFuel: n ? parsed.cols.fuel[n - 1] : null,
    distanceKm,
    fuelL,
    lPer100: distanceKm > 0.05 ? (fuelL / distanceKm) * 100 : null,
    movingKmh: moving,
    channels,
    signals,
  };
}

export function combineTotals(files) {
  if (!files.length) {
    return { durationMs: 0, distanceKm: 0, fuelL: 0, lPer100: null, speedMax: null, rpmMax: null, waterMin: null, waterMax: null, batteryMin: null };
  }
  const ordered = files.slice().sort((a, b) => (a.stats.start ?? 0) - (b.stats.start ?? 0));
  const first = ordered[0].stats;
  const last = ordered[ordered.length - 1].stats;
  let distance = last.lastDistance - first.firstDistance;
  let fuel = last.lastFuel - first.firstFuel;
  if (!(distance >= 0) || distance > 500) distance = ordered.reduce((s, f) => s + f.stats.distanceKm, 0);
  if (!(fuel >= 0) || fuel > 100) fuel = ordered.reduce((s, f) => s + f.stats.fuelL, 0);
  let durationMs = 0;
  let speedMax = null;
  let rpmMax = null;
  let waterMin = null;
  let waterMax = null;
  let batteryMin = null;
  for (const file of ordered) {
    durationMs += file.stats.durationMs;
    const speed = file.stats.channels.speed.max;
    const rpm = file.stats.channels.rpm.max;
    const wmin = file.stats.channels.water.min;
    const wmax = file.stats.channels.water.max;
    const bmin = file.stats.channels.battery.min;
    if (speed != null && (speedMax == null || speed > speedMax)) speedMax = speed;
    if (rpm != null && (rpmMax == null || rpm > rpmMax)) rpmMax = rpm;
    if (wmin != null && (waterMin == null || wmin < waterMin)) waterMin = wmin;
    if (wmax != null && (waterMax == null || wmax > waterMax)) waterMax = wmax;
    if (bmin != null && (batteryMin == null || bmin < batteryMin)) batteryMin = bmin;
  }
  return {
    durationMs,
    distanceKm: distance,
    fuelL: fuel,
    lPer100: distance > 0.05 ? (fuel / distance) * 100 : null,
    speedMax,
    rpmMax,
    waterMin,
    waterMax,
    batteryMin,
  };
}
