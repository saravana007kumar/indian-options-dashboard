/** Build OHLC candles from an ordered series of values (e.g. 3-min snapshots). */

export type SeriesPoint = {
  time: string;
  value: number;
  extra?: Record<string, number>;
};

export type OhlcCandle = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** [low, high] for recharts ranged Bar */
  hl: [number, number];
  /** last extra fields from bucket (e.g. pcr) */
  pcr?: number;
};

/**
 * Aggregate consecutive points into candles.
 * @param bucketSize how many source points per candle (1 = one candle per point using prev as open)
 */
export function toOhlcCandles(points: SeriesPoint[], bucketSize = 5): OhlcCandle[] {
  if (!points.length) return [];
  const size = Math.max(1, bucketSize);
  const out: OhlcCandle[] = [];

  if (size === 1) {
    for (let i = 0; i < points.length; i++) {
      const close = points[i].value;
      const open = i === 0 ? close : points[i - 1].value;
      const high = Math.max(open, close);
      const low = Math.min(open, close);
      out.push({
        time: points[i].time,
        open,
        high,
        low,
        close,
        hl: [low, high],
        pcr: points[i].extra?.pcr,
      });
    }
    return out;
  }

  for (let i = 0; i < points.length; i += size) {
    const chunk = points.slice(i, i + size);
    if (!chunk.length) continue;
    const vals = chunk.map((p) => p.value);
    const open = vals[0];
    const close = vals[vals.length - 1];
    const high = Math.max(...vals);
    const low = Math.min(...vals);
    const last = chunk[chunk.length - 1];
    out.push({
      time: last.time,
      open,
      high,
      low,
      close,
      hl: [low, high],
      pcr: last.extra?.pcr,
    });
  }
  return out;
}
