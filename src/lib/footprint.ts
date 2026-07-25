/** Footprint types + candle-derived / tick-derived builders. */

export type Timeframe =
  | "1m"
  | "3m"
  | "5m"
  | "10m"
  | "15m"
  | "30m"
  | "60m"
  | "day";

export const TIMEFRAMES: { id: Timeframe; label: string; kite: string; minutes: number }[] = [
  { id: "1m", label: "1m", kite: "minute", minutes: 1 },
  { id: "3m", label: "3m", kite: "3minute", minutes: 3 },
  { id: "5m", label: "5m", kite: "5minute", minutes: 5 },
  { id: "10m", label: "10m", kite: "10minute", minutes: 10 },
  { id: "15m", label: "15m", kite: "15minute", minutes: 15 },
  { id: "30m", label: "30m", kite: "30minute", minutes: 30 },
  { id: "60m", label: "1H", kite: "60minute", minutes: 60 },
  { id: "day", label: "1D", kite: "day", minutes: 375 },
];

export type Candle = {
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type FootprintCell = {
  price: number;
  bid: number;
  ask: number;
  volume: number;
  delta: number;
  imbalanceAsk?: boolean;
  imbalanceBid?: boolean;
};

export type FootprintBar = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  delta: number;
  poc: number;
  cells: FootprintCell[];
  source: "candle" | "tick";
};

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

function roundBucket(price: number, step: number): number {
  return Math.round(price / step) * step;
}

/** Distribute candle volume across price buckets (triangular bias to typical price). */
export function candleToFootprint(
  c: Candle,
  priceStep = 1,
  imbalanceRatio = 3
): FootprintBar {
  const low = roundBucket(c.low, priceStep);
  const high = roundBucket(c.high, priceStep);
  const typical = (c.high + c.low + c.close) / 3;
  const range = Math.max(priceStep, high - low);
  const askShare =
    range > 0
      ? clamp(0.35 + (0.3 * (c.close - c.open)) / (c.high - c.low || range), 0.2, 0.8)
      : 0.5;

  const levels: number[] = [];
  for (let p = low; p <= high + priceStep * 0.1; p += priceStep) {
    levels.push(roundBucket(p, priceStep));
  }
  if (!levels.length) levels.push(roundBucket(c.close, priceStep));

  // Triangular weights peaked at typical
  const weights = levels.map((p) => {
    const dist = Math.abs(p - typical) / range;
    return Math.max(0.05, 1 - dist);
  });
  const wSum = weights.reduce((a, b) => a + b, 0) || 1;
  const vol = Math.max(0, c.volume);

  const cells: FootprintCell[] = levels.map((price, i) => {
    const v = (vol * weights[i]) / wSum;
    const ask = v * askShare;
    const bid = v * (1 - askShare);
    return {
      price,
      bid: Math.round(bid),
      ask: Math.round(ask),
      volume: Math.round(v),
      delta: Math.round(ask - bid),
    };
  });

  markImbalances(cells, imbalanceRatio);

  const poc = cells.reduce(
    (best, cell) => (cell.volume > best.volume ? cell : best),
    cells[0]
  ).price;
  const delta = cells.reduce((s, x) => s + x.delta, 0);

  return {
    time: c.time.toISOString(),
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: Math.round(vol),
    delta,
    poc,
    cells: cells.sort((a, b) => b.price - a.price),
    source: "candle",
  };
}

function markImbalances(cells: FootprintCell[], ratio: number) {
  // Diagonal imbalance: ask at price vs bid at price below (classic footprint)
  const byPrice = new Map(cells.map((c) => [c.price, c]));
  const sorted = [...cells].sort((a, b) => a.price - b.price);
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const below = sorted[i - 1];
    if (below && below.bid > 0 && cur.ask / below.bid >= ratio) {
      cur.imbalanceAsk = true;
    }
    if (below && cur.bid > 0 && below.ask / cur.bid >= ratio) {
      // bid imbalance at lower vs ask above — mark below
      below.imbalanceBid = true;
    }
  }
  // also simple same-level imbalance
  for (const c of cells) {
    if (c.bid > 0 && c.ask / c.bid >= ratio) c.imbalanceAsk = true;
    if (c.ask > 0 && c.bid / c.ask >= ratio) c.imbalanceBid = true;
    byPrice.set(c.price, c);
  }
}

export function candlesToFootprints(
  candles: Candle[],
  priceStep = 1
): FootprintBar[] {
  return candles.map((c) => candleToFootprint(c, priceStep));
}

/** Aggregate tick prints into footprint bars for a timeframe. */
export type TickPrint = {
  ts: number; // epoch ms
  price: number;
  qty: number;
  side: "buy" | "sell"; // ask / bid aggressor
};

export function ticksToFootprints(
  ticks: TickPrint[],
  tfMinutes: number,
  priceStep = 1,
  imbalanceRatio = 3
): FootprintBar[] {
  if (!ticks.length) return [];

  const barMs = tfMinutes * 60_000;
  const groups = new Map<number, TickPrint[]>();

  for (const t of ticks) {
    // Align to IST session buckets roughly via UTC offset already in ts
    const bucket = Math.floor(t.ts / barMs) * barMs;
    const list = groups.get(bucket) || [];
    list.push(t);
    groups.set(bucket, list);
  }

  const bars: FootprintBar[] = [];
  for (const [bucket, list] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const cellMap = new Map<number, { bid: number; ask: number }>();
    let open = list[0].price;
    let high = list[0].price;
    let low = list[0].price;
    let close = list[0].price;

    for (const t of list) {
      high = Math.max(high, t.price);
      low = Math.min(low, t.price);
      close = t.price;
      const p = roundBucket(t.price, priceStep);
      const cell = cellMap.get(p) || { bid: 0, ask: 0 };
      if (t.side === "buy") cell.ask += t.qty;
      else cell.bid += t.qty;
      cellMap.set(p, cell);
    }

    const cells: FootprintCell[] = [...cellMap.entries()].map(([price, v]) => ({
      price,
      bid: v.bid,
      ask: v.ask,
      volume: v.bid + v.ask,
      delta: v.ask - v.bid,
    }));
    markImbalances(cells, imbalanceRatio);
    cells.sort((a, b) => b.price - a.price);

    const volume = cells.reduce((s, c) => s + c.volume, 0);
    const delta = cells.reduce((s, c) => s + c.delta, 0);
    const poc = cells.reduce(
      (best, cell) => (cell.volume > best.volume ? cell : best),
      cells[0]
    ).price;

    bars.push({
      time: new Date(bucket).toISOString(),
      open,
      high,
      low,
      close,
      volume,
      delta,
      poc,
      cells,
      source: "tick",
    });
  }
  return bars;
}

export function kiteIntervalFor(tf: Timeframe): string {
  return TIMEFRAMES.find((t) => t.id === tf)?.kite || "minute";
}

export function tfMinutes(tf: Timeframe): number {
  return TIMEFRAMES.find((t) => t.id === tf)?.minutes || 1;
}
