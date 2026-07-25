import { fetchYahooDaily } from "@/lib/yahoo-history";

export type ImportantLevels = {
  symbol: string;
  asOf: string | null;
  prevOpen: number | null;
  prevHigh: number | null;
  prevLow: number | null;
  prevClose: number | null;
  pivot: number | null;
  r1: number | null;
  r2: number | null;
  r3: number | null;
  s1: number | null;
  s2: number | null;
  s3: number | null;
  callWall: number | null;
  putWall: number | null;
  atm: number | null;
  maxPain: number | null;
};

function classicPivots(h: number, l: number, c: number) {
  const pivot = (h + l + c) / 3;
  const r1 = 2 * pivot - l;
  const s1 = 2 * pivot - h;
  const r2 = pivot + (h - l);
  const s2 = pivot - (h - l);
  const r3 = h + 2 * (pivot - l);
  const s3 = l - 2 * (h - pivot);
  return { pivot, r1, r2, r3, s1, s2, s3 };
}

export function computeMaxPain(
  strikes: Array<{ strike: number; callOi: number; putOi: number }>
): number | null {
  if (!strikes.length) return null;
  let bestStrike = strikes[0].strike;
  let bestPain = Number.POSITIVE_INFINITY;
  for (const candidate of strikes) {
    let pain = 0;
    for (const s of strikes) {
      pain += Math.max(0, candidate.strike - s.strike) * s.putOi;
      pain += Math.max(0, s.strike - candidate.strike) * s.callOi;
    }
    if (pain < bestPain) {
      bestPain = pain;
      bestStrike = candidate.strike;
    }
  }
  return bestStrike;
}

export async function buildLevels(opts: {
  callWall?: number | null;
  putWall?: number | null;
  atm?: number | null;
  strikes?: Array<{ strike: number; callOi: number; putOi: number }>;
}): Promise<ImportantLevels> {
  let prevOpen: number | null = null;
  let prevHigh: number | null = null;
  let prevLow: number | null = null;
  let prevClose: number | null = null;
  let asOf: string | null = null;
  let pivots = {
    pivot: null as number | null,
    r1: null as number | null,
    r2: null as number | null,
    r3: null as number | null,
    s1: null as number | null,
    s2: null as number | null,
    s3: null as number | null,
  };

  try {
    const bars = await fetchYahooDaily("^NSEI", "1mo");
    if (bars.length >= 1) {
      // For pre-market: last completed bar is prior session
      // For post-market same day: last bar may be today — use previous for PDH/PDL reference
      const last = bars[bars.length - 1];
      const ref = bars.length >= 2 ? bars[bars.length - 2] : last;
      // Prefer using last bar as "session reference" when it's the most recent close
      const use = last;
      prevOpen = use.open;
      prevHigh = use.high;
      prevLow = use.low;
      prevClose = use.close;
      asOf = use.date;
      pivots = classicPivots(use.high, use.low, use.close);
      void ref;
    }
  } catch {
    /* leave nulls */
  }

  return {
    symbol: "NIFTY",
    asOf,
    prevOpen,
    prevHigh,
    prevLow,
    prevClose,
    ...pivots,
    callWall: opts.callWall ?? null,
    putWall: opts.putWall ?? null,
    atm: opts.atm ?? null,
    maxPain: opts.strikes?.length ? computeMaxPain(opts.strikes) : null,
  };
}
