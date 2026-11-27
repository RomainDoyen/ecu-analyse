import { lttb } from '../shared/lttb.js';

export const PAD_L = 96;
export const PAD_R = 12;
const PAD_T = 22;
const LANE_H = 84;
const LANE_GAP = 12;
const FLAG_H = 16;
const FLAG_GAP = 6;
const UI_FONT = '"Inter", "Noto Sans", "Segoe UI", sans-serif';
const MONO_FONT = '"JetBrains Mono", "JetBrainsMono Nerd Font Mono", Consolas, monospace';

const THEME = {
  dark: { bg: '#0b0d10', lane: '#11141a', grid: '#1b212b', frame: '#242a35', text: '#64748b', label: '#94a3b8', cursor: '#facc15', sep: '#facc15', flagOff: '#1b212b' },
  light: { bg: '#ffffff', lane: '#f8fafc', grid: '#e2e8f0', frame: '#cbd5e1', text: '#64748b', label: '#475569', cursor: '#ca8a04', sep: '#ca8a04', flagOff: '#eef2f6' },
};

function themeOf(name) {
  return THEME[name] || THEME.dark;
}

export function chartHeight(model) {
  const flags = model.flags.length ? model.flags.length * (FLAG_H + FLAG_GAP) + 4 : 0;
  return PAD_T + model.series.length * (LANE_H + LANE_GAP) + flags + 22;
}

export function hitIndex(canvas, clientX, view) {
  const rect = canvas.getBoundingClientRect();
  const plot = rect.width - PAD_L - PAD_R;
  if (plot <= 0) return view.i0;
  const p = (clientX - rect.left - PAD_L) / plot;
  const span = Math.max(1, view.i1 - view.i0);
  const i = Math.round(view.i0 + p * span);
  return Math.max(view.i0, Math.min(view.i1 - 1, i));
}

export function drawChart(canvas, model) {
  const colors = themeOf(model.theme);
  const width = model.width || Math.max(320, canvas.clientWidth || 640);
  const height = chartHeight(model);
  const dpr = model.dpr || window.devicePixelRatio || 1;
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);

  const plotW = width - PAD_L - PAD_R;
  const view = model.view;
  const span = Math.max(1, view.i1 - view.i0);
  const xOf = (i) => PAD_L + ((i - view.i0) / span) * plotW;

  let y = PAD_T;
  for (const series of model.series) {
    drawLane(ctx, { colors, series, view, plotW, x: PAD_L, y, w: plotW, h: LANE_H, xOf, gap: model.gap });
    y += LANE_H + LANE_GAP;
  }
  if (model.flags.length) y += 4;
  for (const flag of model.flags) {
    drawFlag(ctx, { colors, flag, view, plotW, x: PAD_L, y, w: plotW, h: FLAG_H, gap: model.gap });
    y += FLAG_H + FLAG_GAP;
  }

  ctx.strokeStyle = colors.cursor;
  ctx.lineWidth = 1;
  if (model.cursor != null && model.cursor >= view.i0 && model.cursor < view.i1) {
    const x = Math.round(xOf(model.cursor)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, PAD_T - 4);
    ctx.lineTo(x, height - 20);
    ctx.stroke();
    ctx.fillStyle = colors.cursor;
    ctx.beginPath();
    ctx.arc(x, PAD_T - 4, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = colors.text;
  ctx.font = `11px ${MONO_FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText(model.t0Label || '', PAD_L, height - 5);
  ctx.textAlign = 'right';
  ctx.fillText(model.t1Label || '', width - PAD_R, height - 5);
  if (model.cursorLabel) {
    ctx.textAlign = 'center';
    ctx.fillStyle = colors.cursor;
    const x = model.cursor == null ? width / 2 : xOf(model.cursor);
    ctx.fillText(model.cursorLabel, Math.max(PAD_L + 50, Math.min(width - 60, x)), 11);
  }
}

function drawLane(ctx, box) {
  const { colors, series, view, x, y, w, h, xOf, gap } = box;
  ctx.fillStyle = colors.lane;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 4]);
  for (const f of [0.25, 0.5, 0.75]) {
    const gy = Math.round(y + h * f) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = colors.frame;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

  let min = Infinity;
  let max = -Infinity;
  for (let i = view.i0; i < view.i1; i++) {
    const v = series.values[i];
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) { min = 0; max = 1; }
  if (min === max) max = min + 1;
  const yOf = (v) => y + 8 + (1 - (v - min) / (max - min)) * (h - 16);

  ctx.font = `10px ${MONO_FONT}`;
  ctx.fillStyle = colors.text;
  ctx.textAlign = 'right';
  ctx.fillText(formatTick(max), x - 10, y + 14);
  ctx.fillText(formatTick(min), x - 10, y + h - 6);
  ctx.font = `600 10px ${UI_FONT}`;
  ctx.fillStyle = series.color;
  ctx.fillText(series.label.toUpperCase(), x - 10, y + h / 2 + 3);
  ctx.font = `10px ${UI_FONT}`;
  ctx.fillStyle = colors.text;
  ctx.fillText(series.unit, x - 10, y + h / 2 + 16);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.beginPath();
  let drawing = false;
  const pieces = piecesOf(view, gap);
  for (const [a, b] of pieces) {
    const idx = [];
    const ys = [];
    for (let i = a; i < b; i++) {
      idx.push(i);
      ys.push(series.values[i]);
    }
    const reduced = idx.length > w * 2 ? lttb(idx, ys, Math.floor(w * 2)) : { x: idx, y: ys };
    ctx.beginPath();
    drawing = false;
    let firstX = 0;
    let lastX = 0;
    for (let k = 0; k < reduced.x.length; k++) {
      const px = xOf(reduced.x[k]);
      const py = yOf(reduced.y[k]);
      if (!drawing) { ctx.moveTo(px, py); drawing = true; firstX = px; }
      else ctx.lineTo(px, py);
      lastX = px;
    }
    ctx.strokeStyle = series.color;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.lineTo(lastX, y + h);
    ctx.lineTo(firstX, y + h);
    ctx.closePath();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = series.color;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (a !== view.i0) {
      ctx.strokeStyle = colors.sep;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(xOf(a), y);
      ctx.lineTo(xOf(a), y + h);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

function drawFlag(ctx, box) {
  const { colors, flag, view, plotW, x, y, w, h } = box;
  ctx.fillStyle = colors.flagOff;
  ctx.fillRect(x, y + 3, w, h - 6);
  ctx.fillStyle = colors.label;
  ctx.font = `10px ${UI_FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(flag.label, x - 10, y + 12);
  const span = Math.max(1, view.i1 - view.i0);
  ctx.fillStyle = flag.color || '#38bdf8';
  for (let px = 0; px < plotW; px++) {
    const a = view.i0 + Math.floor((px / plotW) * span);
    const b = Math.max(a + 1, view.i0 + Math.floor(((px + 1) / plotW) * span));
    let on = false;
    for (let i = a; i < b && i < flag.values.length; i++) {
      if (flag.values[i] === 1) { on = true; break; }
    }
    if (on) ctx.fillRect(x + px, y + 3, 1, h - 6);
  }
}

function piecesOf(view, gap) {
  const parts = [];
  let start = view.i0;
  for (let i = view.i0 + 1; i < view.i1; i++) {
    if (gap[i]) {
      parts.push([start, i]);
      start = i;
    }
  }
  parts.push([start, view.i1]);
  return parts.filter(([a, b]) => b > a);
}

function formatTick(v) {
  const abs = Math.abs(v);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(v);
}
