import { KiteClient, type KiteCandle } from "@/lib/kite";
import { NIFTY50_UNIVERSE } from "@/lib/scanner-universe";
import { isWithinMarketSession } from "@/lib/market-hours";

export type VolumeTimeframe = "1m" | "3m" | "5m" | "10m" | "15m";

export type VolumeSpikeRow = {
  rank: number;
  symbol: string;
  name: string;
  sector: string;
  timestamp: string | null;
  ltp: number;
  priceChangePct: number;
  candleChangePct: number;
  cumulativeVolume: number;
  barVolume: number;
  averageBarVolume: number;
  medianBarVolume: number;
  volumeRatio: number;
  volumeZScore: number;
  isSpike: boolean;
  severity: "normal" | "watch" | "high" | "critical";
  direction: "up" | "down" | "flat";
  dataOk: boolean;
};

export type VolumeSpikeResult = {
  ok: boolean;
  scannedAt: string;
  sessionDate: string;
  timeframe: VolumeTimeframe;
  interval: string;
  threshold: number;
  lookbackBars: number;
  provider: "kite";
  kiteConnected: boolean;
  universeSize: number;
  rows: VolumeSpikeRow[];
  summary: {
    scanned: number;
    spikes: number;
    critical: number;
    upSpikes: number;
    downSpikes: number;
    strongestRatio: number;
    strongestSymbol: string | null;
  };
  sectors: Array<{
    sector: string;
    stocks: number;
    spikes: number;
    averageRatio: number;
    strongestSymbol: string | null;
    strongestRatio: number;
  }>;
  note: string;
};

const TIMEFRAMES: Record<
  VolumeTimeframe,
  { interval: string; minutes: number }
> = {
  "1m": { interval: "minute", minutes: 1 },
  "3m": { interval: "3minute", minutes: 3 },
  "5m": { interval: "5minute", minutes: 5 },
  "10m": { interval: "10minute", minutes: 10 },
  "15m": { interval: "15minute", minutes: 15 },
};

// Nifty 50 top-weight basket. Keep symbol order as weight rank.
// Weights move daily; the scanner intentionally tracks the stable top-ten basket
// rather than presenting stale percentage weights.
const TOP_WEIGHT_SYMBOLS = [
  "HDFCBANK",
  "RELIANCE",
  "ICICIBANK",
  "BHARTIARTL",
  "INFY",
  "LT",
  "SBIN",
  "ITC",
  "TCS",
  "AXISBANK",
] as const;

const TOP_WEIGHT_UNIVERSE = TOP_WEIGHT_SYMBOLS.map((symbol) =>
  NIFTY50_UNIVERSE.find((stock) => stock.symbol === symbol)
).filter(
  (stock): stock is (typeof NIFTY50_UNIVERSE)[number] => stock != null
);

const CACHE_TTL_MS = 45_000;
const cache = new Map<
  string,
  { at: number; result: Omit<VolumeSpikeResult, "threshold"> }
>();
const PROFILE_TTL_MS = 12 * 60 * 60 * 1000;
const historicalProfileCache = new Map<
  string,
  { at: number; bySlot: Map<string, number[]> }
>();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values: number[], average: number): number {
  if (values.length < 2) return 0;
  const variance =
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
    values.length;
  return Math.sqrt(variance);
}

function addCalendarDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0));
  return value.toISOString().slice(0, 10);
}

function istDate(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function istTime(date: Date): string {
  return date.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function completedCandles(
  candles: KiteCandle[],
  date: string,
  minutes: number
): KiteCandle[] {
  const session = candles
    .filter(
      (candle) =>
        istDate(candle.time) === date && isWithinMarketSession(candle.time)
    )
    .sort((a, b) => a.time.getTime() - b.time.getTime());

  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
  if (date !== today || !session.length) return session;

  const latest = session[session.length - 1];
  if (Date.now() < latest.time.getTime() + minutes * 60_000) {
    return session.slice(0, -1);
  }
  return session;
}

async function mapWithRateLimit<T, R>(
  items: T[],
  workers: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      out[index] = await fn(items[index]);
      // Kite historical endpoint is rate-limited; two workers × 650ms is ~3/s.
      await sleep(650);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(workers, items.length) }, () => worker())
  );
  return out;
}

function applyThreshold(
  result: Omit<VolumeSpikeResult, "threshold">,
  threshold: number
): VolumeSpikeResult {
  const rows = result.rows
    .map((row) => {
      const isSpike = row.dataOk && row.volumeRatio >= threshold;
      const severity: VolumeSpikeRow["severity"] = !isSpike
        ? row.volumeRatio >= threshold * 0.75
          ? "watch"
          : "normal"
        : row.volumeRatio >= Math.max(4, threshold * 2)
          ? "critical"
          : row.volumeRatio >= Math.max(3, threshold * 1.5)
            ? "high"
            : "watch";
      return { ...row, isSpike, severity };
    })
    .sort((a, b) => b.volumeRatio - a.volumeRatio)
    .map((row, index) => ({ ...row, rank: index + 1 }));

  const spikes = rows.filter((row) => row.isSpike);
  const sectors = result.sectors.map((sector) => ({
    ...sector,
    spikes: rows.filter(
      (row) => row.sector === sector.sector && row.isSpike
    ).length,
  }));
  return {
    ...result,
    threshold,
    rows,
    sectors,
    summary: {
      ...result.summary,
      spikes: spikes.length,
      critical: spikes.filter((row) => row.severity === "critical").length,
      upSpikes: spikes.filter((row) => row.direction === "up").length,
      downSpikes: spikes.filter((row) => row.direction === "down").length,
    },
  };
}

export async function scanNiftyVolumeSpikes(opts: {
  date: string;
  timeframe?: VolumeTimeframe;
  threshold?: number;
  lookbackBars?: number;
  force?: boolean;
}): Promise<VolumeSpikeResult> {
  const timeframe = opts.timeframe || "5m";
  const tf = TIMEFRAMES[timeframe] || TIMEFRAMES["5m"];
  const lookbackBars = Math.min(60, Math.max(5, opts.lookbackBars || 20));
  const threshold = Math.min(10, Math.max(1.1, opts.threshold || 2));
  const key = `${opts.date}|${timeframe}|${lookbackBars}`;
  const cached = cache.get(key);
  if (!opts.force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return applyThreshold(cached.result, threshold);
  }

  const kite = new KiteClient();
  if (!kite.hasSession) {
    return {
      ok: false,
      scannedAt: new Date().toISOString(),
      sessionDate: opts.date,
      timeframe,
      interval: tf.interval,
      threshold,
      lookbackBars,
      provider: "kite",
      kiteConnected: false,
      universeSize: TOP_WEIGHT_UNIVERSE.length,
      rows: [],
      summary: {
        scanned: 0,
        spikes: 0,
        critical: 0,
        upSpikes: 0,
        downSpikes: 0,
        strongestRatio: 0,
        strongestSymbol: null,
      },
      sectors: [],
      note: "Login to Zerodha to scan constituent volume.",
    };
  }

  await kite.ensureInstruments();
  const instruments = TOP_WEIGHT_UNIVERSE.map((stock) => ({
    stock,
    instrument: kite.getInstrument("NSE", stock.symbol),
  })).filter(
    (
      item
    ): item is {
      stock: (typeof NIFTY50_UNIVERSE)[number];
      instrument: NonNullable<ReturnType<KiteClient["getInstrument"]>>;
    } => !!item.instrument
  );

  const quoteKeys = instruments.map(
    ({ stock }) => `NSE:${stock.symbol}`
  );
  const quotes = await kite.getQuotes(quoteKeys);

  const rows = await mapWithRateLimit(instruments, 2, async (item) => {
    const { stock, instrument } = item;
    const profileKey = `${stock.symbol}|${opts.date}|${timeframe}|${lookbackBars}`;
    const cachedProfile = historicalProfileCache.get(profileKey);
    const profile =
      cachedProfile && Date.now() - cachedProfile.at < PROFILE_TTL_MS
        ? cachedProfile.bySlot
        : null;
    const historyFrom = addCalendarDays(
      opts.date,
      -Math.min(60, lookbackBars * 2 + 10)
    );
    const allCandles = await kite.getHistorical(
      instrument.instrument_token,
      tf.interval,
      profile ? opts.date : historyFrom,
      opts.date,
      false
    );
    let bySlot = profile;
    if (!bySlot) {
      bySlot = new Map<string, number[]>();
      for (const candle of allCandles) {
        if (
          istDate(candle.time) >= opts.date ||
          !isWithinMarketSession(candle.time) ||
          candle.volume <= 0
        )
          continue;
        const slot = istTime(candle.time);
        const values = bySlot.get(slot) || [];
        values.push(candle.volume);
        bySlot.set(slot, values.slice(-lookbackBars));
      }
      historicalProfileCache.set(profileKey, {
        at: Date.now(),
        bySlot,
      });
    }
    const candles = completedCandles(
      allCandles,
      opts.date,
      tf.minutes
    );
    const latest = candles[candles.length - 1];
    const latestSlot = latest ? istTime(latest.time) : "";
    const sameSlotHistory = latest ? bySlot.get(latestSlot) || [] : [];
    // Fallback supports newly listed stocks or short histories.
    const baseline =
      sameSlotHistory.length >= 5
        ? sameSlotHistory
        : candles
            .slice(Math.max(0, candles.length - lookbackBars - 1), -1)
            .map((candle) => candle.volume)
            .filter((volume) => volume > 0);
    const averageBarVolume = mean(baseline);
    const medianBarVolume = median(baseline);
    const deviation = standardDeviation(baseline, averageBarVolume);
    const barVolume = latest?.volume || 0;
    const volumeRatio =
      medianBarVolume > 0 ? barVolume / medianBarVolume : 0;
    const volumeZScore =
      deviation > 0 ? (barVolume - averageBarVolume) / deviation : 0;
    const candleChangePct =
      latest?.open > 0
        ? ((latest.close - latest.open) / latest.open) * 100
        : 0;
    const direction: VolumeSpikeRow["direction"] =
      candleChangePct > 0.02
        ? "up"
        : candleChangePct < -0.02
          ? "down"
          : "flat";

    const quote = quotes[`NSE:${stock.symbol}`] || {};
    const ohlc = (quote.ohlc || {}) as Record<string, number>;
    const ltp = Number(quote.last_price || latest?.close || 0);
    const previousClose = Number(ohlc.close || 0);
    const priceChangePct =
      previousClose > 0 ? ((ltp - previousClose) / previousClose) * 100 : 0;

    return {
      rank: 0,
      symbol: stock.symbol,
      name: stock.name,
      sector: stock.sector,
      timestamp: latest?.time.toISOString() || null,
      ltp,
      priceChangePct,
      candleChangePct,
      cumulativeVolume: Number(quote.volume || 0),
      barVolume,
      averageBarVolume,
      medianBarVolume,
      volumeRatio,
      volumeZScore,
      isSpike: false,
      severity: "normal" as const,
      direction,
      dataOk: !!latest && baseline.length >= 5,
    };
  });

  const rankedRows = rows
    .sort((a, b) => b.volumeRatio - a.volumeRatio)
    .map((row, index) => ({ ...row, rank: index + 1 }));
  const sectorMap = new Map<string, VolumeSpikeResult["sectors"][number]>();
  for (const row of rankedRows) {
    const current = sectorMap.get(row.sector) || {
      sector: row.sector,
      stocks: 0,
      spikes: 0,
      averageRatio: 0,
      strongestSymbol: null,
      strongestRatio: 0,
    };
    current.averageRatio =
      (current.averageRatio * current.stocks + row.volumeRatio) /
      (current.stocks + 1);
    current.stocks += 1;
    if (row.volumeRatio >= threshold) current.spikes += 1;
    if (row.volumeRatio > current.strongestRatio) {
      current.strongestRatio = row.volumeRatio;
      current.strongestSymbol = row.symbol;
    }
    sectorMap.set(row.sector, current);
  }

  const strongest = rankedRows[0];
  const baseResult: Omit<VolumeSpikeResult, "threshold"> = {
    ok: true,
    scannedAt: new Date().toISOString(),
    sessionDate: opts.date,
    timeframe,
    interval: tf.interval,
    lookbackBars,
    provider: "kite",
    kiteConnected: true,
    universeSize: TOP_WEIGHT_UNIVERSE.length,
    rows: rankedRows,
    summary: {
      scanned: rankedRows.filter((row) => row.dataOk).length,
      spikes: 0,
      critical: 0,
      upSpikes: 0,
      downSpikes: 0,
      strongestRatio: strongest?.volumeRatio || 0,
      strongestSymbol: strongest?.symbol || null,
    },
    sectors: [...sectorMap.values()].sort(
      (a, b) => b.strongestRatio - a.strongestRatio
    ),
    note:
      "Spike ratio = latest completed bar volume ÷ median volume of the same clock-time bar across prior sessions. " +
      "Universe = configured Nifty top 10 by index-weight rank; data = Kite NSE candles.",
  };

  cache.set(key, { at: Date.now(), result: baseResult });
  return applyThreshold(baseResult, threshold);
}

export function isVolumeTimeframe(value: string): value is VolumeTimeframe {
  return value in TIMEFRAMES;
}
