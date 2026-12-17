// Builds Chart.js data/options for one chart from a list of samples. Used by
// the live Records charts, the Generate Report charts and the raw-data PDF,
// so all three draw a given chart the same way.
//
// A chart is { x, ys }: one X signal and up to MAX_SERIES Y signals.
// X = Time  -> line chart over the sample timestamps, e.g. Command 1 and
//              Feedback 1 over time.
// X = Duration -> seconds since the recording started (0 s at Start).
// X = other -> X-Y chart (points joined in time order), e.g. Feedback 1 vs
//              Command 1 shows the valve characteristic.
// Each Y axis can have a manual range: cfg.range = { y: {min, max, step},
// y1: {...} } (y1 = right axis); without it the range follows the data.
// Y signals with a second unit go on a right-hand axis; at most two units.
// Charts saved before multi-signal Y have { x, y } and are read the same way.
import { DURATION_KEY, DURATION_OPTION, TIME_KEY, TIME_OPTION, sensorColour, sensorLabel, toNumberOrNull, withAlpha } from "./sensors";

export const MAX_SERIES = 3;
export const MAX_UNITS = 2;

export function findSensor(catalog, key) {
  if (key === TIME_KEY) return TIME_OPTION;
  if (key === DURATION_KEY) return DURATION_OPTION;
  return catalog.find((s) => s.key === key) || { key, label: key, unit: "" };
}

// Y signals of a chart, for both { ys: [...] } and the older { y }.
const isAxisOnlyKey = (k) => k === TIME_KEY || k === DURATION_KEY;
export function chartYs(cfg) {
  if (!cfg) return [];
  if (Array.isArray(cfg.ys) && cfg.ys.length) return cfg.ys.filter((k) => k && !isAxisOnlyKey(k));
  return cfg.y && !isAxisOnlyKey(cfg.y) ? [cfg.y] : [];
}

// { x, ys, y, range? }: y repeats the first signal so older readers still work.
export function normaliseChart(cfg) {
  const ys = chartYs(cfg).slice(0, MAX_SERIES);
  const out = { x: cfg?.x || TIME_KEY, ys, y: ys[0] || null };
  if (cfg?.range && (cfg.range.y || cfg.range.y1)) out.range = { ...cfg.range };
  return out;
}

// Axes of a chart: left (y) and, with a second unit, right (y1).
export function chartAxes(cfg, catalog) {
  const ys = chartYs(cfg);
  const units = chartUnits(ys, catalog);
  return units.map((u, i) => ({
    id: i ? "y1" : "y",
    side: i ? "Right" : "Left",
    unit: u,
    keys: ys.filter((k) => unitOf(catalog, k) === u),
  }));
}

// Grid steps offered for a manual Y range; the step also sets the decimals.
export const STEP_OPTIONS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
export const MAX_DIVISIONS = 50;
export const decimalsOf = (step) => (String(step).split(".")[1] || "").length;

const unitOf = (catalog, key) => findSensor(catalog, key).unit || "";

// Units in order of first use; index 0 -> left axis, index 1 -> right axis.
function chartUnits(ys, catalog) {
  const units = [];
  for (const k of ys) {
    const u = unitOf(catalog, k);
    if (!units.includes(u)) units.push(u);
  }
  return units;
}

// True when key may be added to the Y signals of cfg (max signals and units).
export function canAddY(cfg, key, catalog) {
  const ys = chartYs(cfg);
  if (ys.includes(key)) return true;
  if (ys.length >= MAX_SERIES) return false;
  const units = chartUnits(ys, catalog);
  return units.includes(unitOf(catalog, key)) || units.length < MAX_UNITS;
}

export function chartTitle(cfg, catalog) {
  const ys = chartYs(cfg).map((k) => findSensor(catalog, k).label).join(" / ") || "-";
  if (cfg.x === TIME_KEY || !cfg.x) return ys;
  if (cfg.x === DURATION_KEY) return `${ys} (duration)`;
  return `${ys} vs ${findSensor(catalog, cfg.x).label}`;
}

export function isTimeChart(cfg) {
  return !cfg.x || cfg.x === TIME_KEY;
}

export function isDurationChart(cfg) {
  return cfg.x === DURATION_KEY;
}

// Seconds of each sample since t0 (ms). Samples without a timestamp count
// one second each.
function durations(samples, t0) {
  const first = samples.find((s) => s.ts);
  const base = t0 ?? (first ? Date.parse(first.ts) : null);
  return samples.map((s, i) => (s.ts && base !== null ? (Date.parse(s.ts) - base) / 1000 : i));
}

// t0: recording start (ms) for a Duration axis; default the first sample.
export function buildChartData(samples, cfg, catalog, { index = 0, fill = true, t0 = null } = {}) {
  const ys = chartYs(cfg);
  const units = chartUnits(ys, catalog);
  const used = new Set();
  const series = ys.map((key, n) => {
    let colour = sensorColour(key, index + n);
    // Two signals of the same family (e.g. Command 1 and Command 2) would
    // share a colour; give the later one the next free palette colour.
    for (let k = 1; used.has(colour) && k < 10; k++) colour = sensorColour(`_${key}`, index + n + k);
    used.add(colour);
    const unit = unitOf(catalog, key);
    return {
      key,
      label: sensorLabel(findSensor(catalog, key)),
      borderColor: colour,
      backgroundColor: withAlpha(colour, 0.1),
      borderWidth: 2,
      yAxisID: units.indexOf(unit) > 0 ? "y1" : "y",
    };
  });

  if (isTimeChart(cfg)) {
    return {
      labels: samples.map((s) => s.time ?? ""),
      datasets: series.map(({ key, ...base }) => ({
        ...base,
        data: samples.map((s) => toNumberOrNull(s[key])),
        // An area fill only reads well with a single signal.
        fill: fill && series.length === 1,
        tension: 0.35,
        pointRadius: 0,
        spanGaps: true,
      })),
    };
  }

  if (isDurationChart(cfg)) {
    const xs = durations(samples, t0);
    return {
      datasets: series.map(({ key, ...base }) => ({
        ...base,
        data: samples.map((s, i) => ({ x: +xs[i].toFixed(2), y: toNumberOrNull(s[key]) })),
        showLine: true,
        fill: false,
        tension: 0.35,
        pointRadius: 0,
        spanGaps: true,
      })),
    };
  }

  return {
    datasets: series.map(({ key, ...base }) => {
      const points = [];
      for (const s of samples) {
        const x = toNumberOrNull(s[cfg.x]);
        const y = toNumberOrNull(s[key]);
        if (x !== null && y !== null) points.push({ x, y });
      }
      return {
        ...base,
        data: points,
        showLine: true,
        fill: false,
        tension: 0,
        pointRadius: 1.5,
        pointHoverRadius: 3,
        borderWidth: 1.5,
      };
    }),
  };
}

// theme: { axis, grid } colours. compact: smaller fonts for the A4 report.
export function buildChartOptions(cfg, catalog, theme, { compact = false, animate = false, legend = true } = {}) {
  const axisColor = theme.axis;
  const fontSize = compact ? 8 : 9;
  const xSensor = findSensor(catalog, cfg.x);
  const ys = chartYs(cfg);
  const units = chartUnits(ys, catalog);
  const time = isTimeChart(cfg);
  const dual = units.length > 1;
  // Axis title per side: the unit when two units share the chart, else the
  // signal names for an X-Y chart. A single-unit time chart needs none.
  const sideTitle = (side) => {
    const keys = ys.filter((k) => units.indexOf(unitOf(catalog, k)) === side);
    if (dual) return units[side] || keys.map((k) => findSensor(catalog, k).label).join(" / ");
    return time ? "" : keys.map((k) => sensorLabel(findSensor(catalog, k))).join(" / ");
  };
  const yAxis = (side) => {
    const text = sideTitle(side);
    const r = cfg.range?.[side ? "y1" : "y"];
    const manual = r && Number.isFinite(r.min) && Number.isFinite(r.max) && r.max > r.min;
    const ticks = { color: axisColor, font: { size: fontSize } };
    if (manual && r.step) {
      // A grid line at every step; labels thinned so they do not overlap
      // (about 8, or 6 on the A4 report), always on whole steps.
      const d = decimalsOf(r.step);
      const divisions = Math.round((r.max - r.min) / r.step);
      const every = Math.max(1, Math.ceil(divisions / (compact ? 6 : 8)));
      Object.assign(ticks, { stepSize: r.step, autoSkip: false, maxTicksLimit: 1000 });
      ticks.callback = (v) => (Math.round((v - r.min) / r.step) % every === 0 ? Number(v).toFixed(d) : "");
    }
    return {
      position: side ? "right" : "left",
      beginAtZero: !manual,
      ...(manual ? { min: r.min, max: r.max } : {}),
      border: { display: false },
      grid: side ? { drawOnChartArea: false } : { color: theme.grid },
      ticks,
      title: { display: !!text, text, color: axisColor, font: { size: fontSize } },
    };
  };

  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: animate ? undefined : false,
    interaction: time ? { intersect: false, mode: "index" } : { intersect: false, mode: "nearest" },
    plugins: {
      // A single-signal X-Y chart names it in the axis title already; every
      // other chart lists its signals in the legend.
      legend: {
        display: legend && (time || isDurationChart(cfg) || ys.length > 1),
        position: "bottom",
        labels: { color: axisColor, boxWidth: 10, boxHeight: 3, usePointStyle: true, padding: 6, font: { size: fontSize } },
      },
      tooltip: { enabled: !compact },
    },
    scales: {
      x: isDurationChart(cfg)
        ? {
            type: "linear",
            // Fits the data: 0 s at Start in a report, the latest window live.
            grid: { display: false },
            ticks: { color: axisColor, font: { size: fontSize }, maxTicksLimit: 7, callback: (v) => `${v} s` },
            title: { display: true, text: "Duration since start (s)", color: axisColor, font: { size: fontSize } },
          }
        : time
        ? {
            type: "category",
            grid: { display: false },
            ticks: { color: axisColor, font: { size: fontSize }, maxTicksLimit: 6, autoSkip: true, maxRotation: 0 },
          }
        : {
            type: "linear",
            grid: { color: theme.grid },
            ticks: { color: axisColor, font: { size: fontSize }, maxTicksLimit: 6 },
            title: { display: true, text: sensorLabel(xSensor), color: axisColor, font: { size: fontSize } },
          },
      y: yAxis(0),
      ...(dual ? { y1: yAxis(1) } : {}),
    },
  };
}
