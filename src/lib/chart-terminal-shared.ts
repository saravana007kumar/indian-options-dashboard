export type Ohlc = { o: number; h: number; l: number; c: number };

export type OverlayPoint = {
  t: string;
  ts: number;
  spot: number | null;
  straddle: number | null;
  ce: number | null;
  pe: number | null;
  vix: number | null;
  iv: number | null;
  vixPct: number | null;
  spotOhlc?: Ohlc | null;
  straddleOhlc?: Ohlc | null;
  ceOhlc?: Ohlc | null;
  peOhlc?: Ohlc | null;
  vixOhlc?: Ohlc | null;
  ivOhlc?: Ohlc | null;
};

export type ChartTfId =
  | "1m"
  | "3m"
  | "5m"
  | "10m"
  | "15m"
  | "30m"
  | "60m"
  | "day";

export const CHART_TIMEFRAMES: {
  id: ChartTfId;
  label: string;
  kite: string;
  minutes: number;
  intraday: boolean;
  history: boolean;
}[] = [
  { id: "1m", label: "1m", kite: "minute", minutes: 1, intraday: true, history: false },
  { id: "3m", label: "3m", kite: "3minute", minutes: 3, intraday: true, history: false },
  { id: "5m", label: "5m", kite: "5minute", minutes: 5, intraday: true, history: true },
  { id: "10m", label: "10m", kite: "10minute", minutes: 10, intraday: true, history: false },
  { id: "15m", label: "15m", kite: "15minute", minutes: 15, intraday: true, history: true },
  { id: "30m", label: "30m", kite: "30minute", minutes: 30, intraday: true, history: true },
  { id: "60m", label: "1H", kite: "60minute", minutes: 60, intraday: true, history: true },
  { id: "day", label: "1D", kite: "day", minutes: 375, intraday: false, history: true },
];

export function resolveChartTf(id: string | null | undefined): (typeof CHART_TIMEFRAMES)[number] {
  return CHART_TIMEFRAMES.find((t) => t.id === id) || CHART_TIMEFRAMES.find((t) => t.id === "5m")!;
}

function firstNum(points: OverlayPoint[], key: keyof OverlayPoint): number | null {
  for (const p of points) {
    const v = p[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

function normOhlc(ohlc: Ohlc | null | undefined, base: number | null): Ohlc | null {
  if (!ohlc || base == null || base === 0) return null;
  return {
    o: ((ohlc.o - base) / base) * 100,
    h: ((ohlc.h - base) / base) * 100,
    l: ((ohlc.l - base) / base) * 100,
    c: ((ohlc.c - base) / base) * 100,
  };
}

/** Rebase series to % change from first non-null for single-scale overlay. */
export function normalizeOverlay(points: OverlayPoint[]): Array<
  OverlayPoint & {
    spotN: number | null;
    straddleN: number | null;
    ceN: number | null;
    peN: number | null;
    vixN: number | null;
    ivN: number | null;
    spotOhlcN?: Ohlc | null;
    straddleOhlcN?: Ohlc | null;
    ceOhlcN?: Ohlc | null;
    peOhlcN?: Ohlc | null;
    vixOhlcN?: Ohlc | null;
    ivOhlcN?: Ohlc | null;
  }
> {
  const s0 = firstNum(points, "spot");
  const st0 = firstNum(points, "straddle");
  const ce0 = firstNum(points, "ce");
  const pe0 = firstNum(points, "pe");
  const v0 = firstNum(points, "vix");
  const i0 = firstNum(points, "iv");

  return points.map((p) => ({
    ...p,
    spotN: s0 && p.spot != null ? ((p.spot - s0) / s0) * 100 : null,
    straddleN: st0 && p.straddle != null ? ((p.straddle - st0) / st0) * 100 : null,
    ceN: ce0 && p.ce != null ? ((p.ce - ce0) / ce0) * 100 : null,
    peN: pe0 && p.pe != null ? ((p.pe - pe0) / pe0) * 100 : null,
    vixN: v0 && p.vix != null ? ((p.vix - v0) / v0) * 100 : null,
    ivN: i0 && p.iv != null ? ((p.iv - i0) / i0) * 100 : null,
    spotOhlcN: normOhlc(p.spotOhlc, s0),
    straddleOhlcN: normOhlc(p.straddleOhlc, st0),
    ceOhlcN: normOhlc(p.ceOhlc, ce0),
    peOhlcN: normOhlc(p.peOhlc, pe0),
    vixOhlcN: normOhlc(p.vixOhlc, v0),
    ivOhlcN: normOhlc(p.ivOhlc, i0),
  }));
}

export function valuesToOhlc(vals: number[]): Ohlc | null {
  if (!vals.length) return null;
  let h = vals[0];
  let l = vals[0];
  for (const v of vals) {
    if (v > h) h = v;
    if (v < l) l = v;
  }
  return { o: vals[0], h, l, c: vals[vals.length - 1] };
}
