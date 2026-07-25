import type { Bar } from "./yahoo-history";

export type MomentumSignals = {
  symbol: string;
  name: string;
  sector: string;
  kind: "stock" | "sector";
  close: number;
  ret1d: number;
  ret2d: number;
  day1Up: boolean;
  day2Up: boolean;
  weekHigh: number;
  monthHigh: number;
  pctVsWeekHigh: number;
  pctVsMonthHigh: number;
  crossingWeekHigh: boolean;
  crossingMonthHigh: boolean;
  nearWeekHigh: boolean;
  nearMonthHigh: boolean;
  nearBothHighs: boolean;
  volumeRatio: number;
  volumeZScore: number;
  volumeSpike: boolean;
  volumeSpikeSeverity: "normal" | "watch" | "high" | "critical";
  mtfConfirmed: boolean;
  confirmCount: number;
  momentumScore: number;
  rank: number;
  /** Constituent stocks crossing week high (sector breadth) */
  weekBreakoutStocks?: number;
  /** Constituent stocks crossing month high (sector breadth) */
  monthBreakoutStocks?: number;
  /** How many stocks were counted for breadth */
  breadthUniverse?: number;
  /** Stock symbols crossing week high (sector mode) */
  weekBreakoutList?: Array<{ symbol: string; name: string; score: number }>;
  /** Stock symbols crossing month high (sector mode) */
  monthBreakoutList?: Array<{ symbol: string; name: string; score: number }>;
  dataOk?: boolean;
};

const W = {
  day1Up: 12,
  day2Up: 18,
  weekHigh: 25,
  monthHigh: 30,
  returnBonusCap: 10,
  volumeBonusCap: 5,
  volumeSpikeBonus: 8,
};

/** Same thresholds as the volume-spike terminals: ≥2× = spike. */
export const VOLUME_SPIKE_THRESHOLD = 2;

function classifyVolumeSpike(
  volumeRatio: number
): MomentumSignals["volumeSpikeSeverity"] {
  if (volumeRatio >= Math.max(4, VOLUME_SPIKE_THRESHOLD * 2)) return "critical";
  if (volumeRatio >= Math.max(3, VOLUME_SPIKE_THRESHOLD * 1.5)) return "high";
  if (volumeRatio >= VOLUME_SPIKE_THRESHOLD) return "watch";
  if (volumeRatio >= VOLUME_SPIKE_THRESHOLD * 0.75) return "watch";
  return "normal";
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values: number[], average: number): number {
  if (values.length < 2) return 0;
  return Math.sqrt(
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
      values.length
  );
}

function safePct(a: number, b: number): number {
  if (!b || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return ((a / b - 1) * 100);
}

function scoreMomentum(input: {
  day1Up: boolean;
  day2Up: boolean;
  crossingWeekHigh: boolean;
  crossingMonthHigh: boolean;
  ret1d: number;
  ret2d: number;
  volumeRatio: number;
  volumeSpike: boolean;
}): number {
  let base = 0;
  if (input.day1Up) base += W.day1Up;
  if (input.day2Up) base += W.day2Up;
  if (input.crossingWeekHigh) base += W.weekHigh;
  if (input.crossingMonthHigh) base += W.monthHigh;

  const retMag = Math.max(0, input.ret1d) + Math.max(0, input.ret2d) * 0.5;
  const retBonus = Math.min(W.returnBonusCap, retMag);
  const volBonus = Math.min(
    W.volumeBonusCap,
    Math.max(0, (input.volumeRatio - 1) * 2.5)
  );
  const spikeBonus = input.volumeSpike
    ? Math.min(
        W.volumeSpikeBonus,
        Math.max(0, (input.volumeRatio - VOLUME_SPIKE_THRESHOLD) * 3)
      )
    : 0;
  return Math.min(
    100,
    Math.round((base + retBonus + volBonus + spikeBonus) * 100) / 100
  );
}

export function computeMomentumSignals(
  bars: Bar[],
  meta: { symbol: string; name: string; sector: string; kind: "stock" | "sector" },
  opts?: { weekLookback?: number; monthLookback?: number; nearHighPct?: number }
): MomentumSignals | null {
  const weekLookback = opts?.weekLookback ?? 5;
  const monthLookback = opts?.monthLookback ?? 21;
  const nearHighPct = opts?.nearHighPct ?? 2;

  if (bars.length < monthLookback + 3) return null;

  const closes = bars.map((b) => b.close);
  const highs = bars.map((b) => b.high);
  const volumes = bars.map((b) => b.volume);

  const c0 = closes[closes.length - 1];
  const c1 = closes[closes.length - 2];
  const c2 = closes[closes.length - 3];

  const ret1d = safePct(c0, c1);
  const ret2d = safePct(c0, c2);
  const day1Up = c0 > c1;
  const day2Up = c0 > c1 && c1 > c2;

  const weekSlice = highs.slice(-(weekLookback + 1), -1);
  const monthSlice = highs.slice(-(monthLookback + 1), -1);
  if (!weekSlice.length || !monthSlice.length) return null;

  const weekHigh = Math.max(...weekSlice);
  const monthHigh = Math.max(...monthSlice);
  const pctVsWeekHigh = safePct(c0, weekHigh);
  const pctVsMonthHigh = safePct(c0, monthHigh);

  const crossingWeekHigh = c0 >= weekHigh;
  const crossingMonthHigh = c0 >= monthHigh;
  const nearWeekHigh = pctVsWeekHigh >= -nearHighPct;
  const nearMonthHigh = pctVsMonthHigh >= -nearHighPct;

  const volWindow = volumes.slice(-21, -1).filter((volume) => volume > 0);
  const avgVol = mean(volWindow);
  const todayVol = volumes[volumes.length - 1] || 0;
  const volumeRatio = avgVol > 0 ? todayVol / avgVol : 1;
  const volDev = standardDeviation(volWindow, avgVol);
  const volumeZScore =
    volDev > 0 ? (todayVol - avgVol) / volDev : 0;
  const volumeSpike = volumeRatio >= VOLUME_SPIKE_THRESHOLD;
  const volumeSpikeSeverity = volumeSpike
    ? classifyVolumeSpike(volumeRatio)
    : volumeRatio >= VOLUME_SPIKE_THRESHOLD * 0.75
      ? "watch"
      : "normal";

  const flags = [day1Up, day2Up, crossingWeekHigh, crossingMonthHigh];
  const confirmCount = flags.filter(Boolean).length;

  const momentumScore = scoreMomentum({
    day1Up,
    day2Up,
    crossingWeekHigh,
    crossingMonthHigh,
    ret1d,
    ret2d,
    volumeRatio,
    volumeSpike,
  });

  return {
    symbol: meta.symbol,
    name: meta.name,
    sector: meta.sector,
    kind: meta.kind,
    close: Math.round(c0 * 100) / 100,
    ret1d: Math.round(ret1d * 1000) / 1000,
    ret2d: Math.round(ret2d * 1000) / 1000,
    day1Up,
    day2Up,
    weekHigh: Math.round(weekHigh * 100) / 100,
    monthHigh: Math.round(monthHigh * 100) / 100,
    pctVsWeekHigh: Math.round(pctVsWeekHigh * 1000) / 1000,
    pctVsMonthHigh: Math.round(pctVsMonthHigh * 1000) / 1000,
    crossingWeekHigh,
    crossingMonthHigh,
    nearWeekHigh,
    nearMonthHigh,
    nearBothHighs: nearWeekHigh && nearMonthHigh,
    volumeRatio: Math.round(volumeRatio * 100) / 100,
    volumeZScore: Math.round(volumeZScore * 100) / 100,
    volumeSpike,
    volumeSpikeSeverity,
    mtfConfirmed: confirmCount === 4,
    confirmCount,
    momentumScore,
    rank: 0,
  };
}
