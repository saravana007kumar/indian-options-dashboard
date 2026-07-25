import { toIST } from "./market-hours";
import type { OhlcCandle } from "./ohlc";

export type ChartIntervalMin = 3 | 5 | 15;

export type OiSnapLike = {
  timestamp: string;
  niftySpot: number;
  totalCallOi: number;
  totalPutOi: number;
  callOiChange: number;
  putOiChange: number;
  netOiFlow: number;
  netOiFlowPct: number | null;
  pcr: number;
  pcrChange: number | null;
  spotMove: number | null;
  spotMovePct: number | null;
  bullScore: number;
  bearScore: number;
  marketBias: string;
};

/** Floor timestamp to interval start in IST (minutes since midnight). */
export function intervalKeyIST(iso: string | Date, intervalMin: ChartIntervalMin): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const ist = toIST(d);
  const h = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const total = h * 60 + m;
  const floored = Math.floor(total / intervalMin) * intervalMin;
  const fh = Math.floor(floored / 60);
  const fm = floored % 60;
  const y = ist.getUTCFullYear();
  const mo = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${day}T${String(fh).padStart(2, "0")}:${String(fm).padStart(2, "0")}`;
}

function mergeChunk<T extends OiSnapLike>(chunk: T[], bucketKey: string): T {
  const first = chunk[0];
  const last = chunk[chunk.length - 1];
  const callOiChange = chunk.reduce((a, s) => a + s.callOiChange, 0);
  const putOiChange = chunk.reduce((a, s) => a + s.putOiChange, 0);
  const netOiFlow = putOiChange - callOiChange;
  const bullScore = chunk.reduce((a, s) => a + s.bullScore, 0);
  const bearScore = chunk.reduce((a, s) => a + s.bearScore, 0);
  const spotMove = last.niftySpot - first.niftySpot;
  const spotMovePct = first.niftySpot ? (spotMove / first.niftySpot) * 100 : null;
  const denom = last.totalCallOi + last.totalPutOi;

  // Use bucket start as timestamp so labels are regular (09:15, 09:20, 09:25…)
  const bucketIso = bucketKeyToUtcIso(bucketKey);

  return {
    ...last,
    timestamp: bucketIso || last.timestamp,
    callOiChange,
    putOiChange,
    netOiFlow,
    netOiFlowPct: denom > 0 ? (netOiFlow / denom) * 100 : null,
    pcrChange: last.pcr - first.pcr,
    spotMove,
    spotMovePct,
    bullScore,
    bearScore,
    marketBias: last.marketBias,
  };
}

/** Convert `YYYY-MM-DDTHH:mm` IST wall key → UTC ISO for Date parsing */
function bucketKeyToUtcIso(key: string): string | null {
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  return new Date(Date.UTC(y, mo - 1, d, h, mi, 0) - 5.5 * 60 * 60 * 1000).toISOString();
}

/** Merge snapshots into 3 / 5 / 15 minute IST wall-clock buckets. */
export function aggregateOiByInterval<T extends OiSnapLike>(
  snaps: T[],
  intervalMin: ChartIntervalMin
): T[] {
  if (!snaps.length) return snaps;
  if (intervalMin === 3) return snaps;

  const groups = new Map<string, T[]>();
  for (const s of snaps) {
    const key = intervalKeyIST(s.timestamp, intervalMin);
    const list = groups.get(key) || [];
    list.push(s);
    groups.set(key, list);
  }

  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, chunk]) => mergeChunk(chunk, key));
}

/** @deprecated use aggregateOiByInterval */
export function aggregateOiByBucket<T extends OiSnapLike>(snaps: T[], bucketSize: number): T[] {
  const interval: ChartIntervalMin = bucketSize <= 1 ? 3 : bucketSize <= 2 ? 5 : 15;
  return aggregateOiByInterval(snaps, interval);
}

export function spotCandlesFromSnapshots(
  snaps: { timestamp: string; niftySpot: number; pcr?: number }[],
  intervalMin: ChartIntervalMin,
  formatTime: (iso: string) => string
): OhlcCandle[] {
  if (!snaps.length) return [];

  if (intervalMin === 3) {
    const out: OhlcCandle[] = [];
    for (let i = 0; i < snaps.length; i++) {
      const close = snaps[i].niftySpot;
      const open = i === 0 ? close : snaps[i - 1].niftySpot;
      const high = Math.max(open, close);
      const low = Math.min(open, close);
      out.push({
        time: formatTime(snaps[i].timestamp),
        open,
        high,
        low,
        close,
        hl: [low, high],
        pcr: snaps[i].pcr,
      });
    }
    return out;
  }

  const groups = new Map<string, typeof snaps>();
  for (const s of snaps) {
    const key = intervalKeyIST(s.timestamp, intervalMin);
    const list = groups.get(key) || [];
    list.push(s);
    groups.set(key, list);
  }

  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, chunk]) => {
      const vals = chunk.map((c) => c.niftySpot);
      const open = vals[0];
      const close = vals[vals.length - 1];
      const high = Math.max(...vals);
      const low = Math.min(...vals);
      const last = chunk[chunk.length - 1];
      const bucketIso = bucketKeyToUtcIso(key);
      return {
        time: formatTime(bucketIso || last.timestamp),
        open,
        high,
        low,
        close,
        hl: [low, high] as [number, number],
        pcr: last.pcr,
      };
    });
}

/** One row per time bucket — spot OHLC + OI metrics share the same key/index. */
export type SyncedPaneRow = {
  /** Unique category key for Recharts (IST bucket wall clock). */
  id: string;
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  hl: [number, number];
  spot: number;
  callOiChange: number;
  putOiChange: number;
  netOiFlow: number;
  totalCallOi: number;
  totalPutOi: number;
  /** Running sum of net OI from session open (intraday). */
  cumNetOi: number;
  /** Candle of cumulative net OI path within this bar. */
  cumNetOpen: number;
  cumNetHigh: number;
  cumNetLow: number;
  cumNetClose: number;
  cumNetHl: [number, number];
  pcr: number;
  idx: number;
};

function cumNetCandle(
  prevCum: number,
  netSteps: number[]
): {
  cumNetOpen: number;
  cumNetHigh: number;
  cumNetLow: number;
  cumNetClose: number;
  cumNetHl: [number, number];
  cumNetOi: number;
} {
  const open = prevCum;
  let level = prevCum;
  let high = prevCum;
  let low = prevCum;
  for (const step of netSteps) {
    level += step;
    high = Math.max(high, level);
    low = Math.min(low, level);
  }
  // Tiny pad on hl so Recharts Bar never gets height 0 (OHLC values stay true)
  let hlHigh = high;
  let hlLow = low;
  if (hlHigh === hlLow) {
    const pad = Math.max(Math.abs(level) * 1e-6, 1);
    hlHigh += pad;
    hlLow -= pad;
  }
  return {
    cumNetOpen: open,
    cumNetHigh: high,
    cumNetLow: low,
    cumNetClose: level,
    cumNetHl: [hlLow, hlHigh],
    cumNetOi: level,
  };
}

/** Spot OHLC for a bucket; links open to prior close so series stays continuous. */
function spotOhlc(
  vals: number[],
  prevClose: number | null
): { open: number; high: number; low: number; close: number; hl: [number, number] } {
  const close = vals[vals.length - 1];
  const open = prevClose != null ? prevClose : vals[0];
  const high = Math.max(open, ...vals);
  const low = Math.min(open, ...vals);
  // Pad hl only — keeps tooltip OHLC honest while Recharts gets non-zero bar height
  let hlHigh = high;
  let hlLow = low;
  if (hlHigh === hlLow) {
    const pad = Math.max(Math.abs(close) * 1e-5, 0.05);
    hlHigh += pad;
    hlLow -= pad;
  }
  return { open, high, low, close, hl: [hlLow, hlHigh] };
}

export function buildSyncedPaneSeries(
  snaps: OiSnapLike[],
  intervalMin: ChartIntervalMin
): SyncedPaneRow[] {
  if (!snaps.length) return [];

  if (intervalMin === 3) {
    let prevCum = 0;
    let prevClose: number | null = null;
    return snaps.map((s, i) => {
      const ohlc = spotOhlc([s.niftySpot], prevClose);
      prevClose = ohlc.close;
      const cum = cumNetCandle(prevCum, [s.netOiFlow]);
      prevCum = cum.cumNetOi;
      return {
        id: `${intervalKeyIST(s.timestamp, 3)}#${i}`,
        timestamp: s.timestamp,
        ...ohlc,
        spot: ohlc.close,
        callOiChange: s.callOiChange,
        putOiChange: s.putOiChange,
        netOiFlow: s.netOiFlow,
        totalCallOi: s.totalCallOi,
        totalPutOi: s.totalPutOi,
        ...cum,
        pcr: s.pcr,
        idx: i,
      };
    });
  }

  const groups = new Map<string, OiSnapLike[]>();
  for (const s of snaps) {
    const key = intervalKeyIST(s.timestamp, intervalMin);
    const list = groups.get(key) || [];
    list.push(s);
    groups.set(key, list);
  }

  let prevCum = 0;
  let prevClose: number | null = null;
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, chunk], i) => {
      const vals = chunk.map((c) => c.niftySpot);
      const ohlc = spotOhlc(vals, prevClose);
      prevClose = ohlc.close;
      const merged = mergeChunk(chunk, key);
      const cum = cumNetCandle(
        prevCum,
        chunk.map((c) => c.netOiFlow)
      );
      prevCum = cum.cumNetOi;
      return {
        id: key,
        timestamp: merged.timestamp,
        ...ohlc,
        spot: ohlc.close,
        callOiChange: merged.callOiChange,
        putOiChange: merged.putOiChange,
        netOiFlow: merged.netOiFlow,
        totalCallOi: merged.totalCallOi,
        totalPutOi: merged.totalPutOi,
        ...cum,
        pcr: merged.pcr,
        idx: i,
      };
    });
}
