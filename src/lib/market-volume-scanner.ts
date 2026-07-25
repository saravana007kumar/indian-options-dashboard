import fs from "fs";
import path from "path";
import { KiteClient } from "@/lib/kite";
import { formatISTDate, isMarketOpen } from "@/lib/market-hours";
import {
  momentumUniverse,
  type MomentumInstrument,
} from "@/lib/scanner-universe";

export type MarketVolumeUniverse =
  | "largecap"
  | "midcap"
  | "smallcap"
  | "nifty500";
export type MarketVolumeTimeframe = 1 | 3 | 5 | 10 | 15;

type Snapshot = {
  at: number;
  volumes: Record<string, number>;
  prices: Record<string, number>;
};

type SnapshotFile = {
  date: string;
  universe: MarketVolumeUniverse;
  snapshots: Snapshot[];
};

export type MarketVolumeRow = {
  rank: number;
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  dayChangePct: number;
  windowVolume: number;
  expectedVolume: number;
  volumeRatio: number;
  volumeZScore: number;
  baselineSamples: number;
  direction: "up" | "down" | "flat";
  isSpike: boolean;
  severity: "normal" | "watch" | "high" | "critical";
  dataOk: boolean;
};

export type MarketVolumeResult = {
  ok: boolean;
  scannedAt: string;
  sessionDate: string;
  marketOpen: boolean;
  kiteConnected: boolean;
  universe: MarketVolumeUniverse;
  universeSize: number;
  quoted: number;
  timeframeMinutes: MarketVolumeTimeframe;
  threshold: number;
  lookbackWindows: number;
  snapshotCount: number;
  warmup: boolean;
  warmupMessage: string | null;
  rows: MarketVolumeRow[];
  summary: {
    ready: number;
    spikes: number;
    critical: number;
    upSpikes: number;
    downSpikes: number;
    strongestSymbol: string | null;
    strongestRatio: number;
  };
  sectors: Array<{
    sector: string;
    stocks: number;
    ready: number;
    spikes: number;
    averageRatio: number;
    strongestSymbol: string | null;
    strongestRatio: number;
  }>;
  note: string;
};

const MIN_SNAPSHOT_GAP_MS = 45_000;
const MAX_SNAPSHOTS = 600;
const fileLocks = new Map<string, Promise<void>>();

function snapshotPath(
  date: string,
  universe: MarketVolumeUniverse
): string {
  return path.join(
    process.cwd(),
    "data",
    "market-volume",
    `${date}-${universe}.json`
  );
}

function readSnapshots(
  date: string,
  universe: MarketVolumeUniverse
): SnapshotFile {
  const file = snapshotPath(date, universe);
  try {
    if (!fs.existsSync(file)) return { date, universe, snapshots: [] };
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as SnapshotFile;
    if (
      parsed.date !== date ||
      parsed.universe !== universe ||
      !Array.isArray(parsed.snapshots)
    ) {
      return { date, universe, snapshots: [] };
    }
    return {
      date,
      universe,
      snapshots: parsed.snapshots
        .filter(
          (snapshot) =>
            Number.isFinite(snapshot.at) &&
            snapshot.volumes &&
            snapshot.prices
        )
        .sort((a, b) => a.at - b.at)
        .slice(-MAX_SNAPSHOTS),
    };
  } catch {
    return { date, universe, snapshots: [] };
  }
}

async function writeSnapshots(data: SnapshotFile): Promise<void> {
  const file = snapshotPath(data.date, data.universe);
  const prior = fileLocks.get(file) || Promise.resolve();
  const next = prior.then(async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    fs.writeFileSync(
      temp,
      JSON.stringify(
        { ...data, snapshots: data.snapshots.slice(-MAX_SNAPSHOTS) },
        null,
        0
      ),
      "utf8"
    );
    fs.renameSync(temp, file);
  });
  fileLocks.set(file, next);
  try {
    await next;
  } finally {
    if (fileLocks.get(file) === next) fileLocks.delete(file);
  }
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
  return Math.sqrt(
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
      values.length
  );
}

function safeChange(current: number, prior: number): number {
  return prior > 0 ? ((current - prior) / prior) * 100 : 0;
}

function windowMetrics(
  snapshots: Snapshot[],
  symbol: string,
  timeframeMinutes: number,
  lookbackWindows: number
) {
  const values = snapshots
    .map((snapshot) => ({
      at: snapshot.at,
      volume: snapshot.volumes[symbol],
      price: snapshot.prices[symbol],
    }))
    .filter(
      (value): value is { at: number; volume: number; price: number } =>
        Number.isFinite(value.volume) &&
        value.volume >= 0 &&
        Number.isFinite(value.price)
    );
  if (values.length < 2) return null;

  const latest = values[values.length - 1];
  const target = latest.at - timeframeMinutes * 60_000;
  let start = values[0];
  for (let i = values.length - 2; i >= 0; i--) {
    if (values[i].at <= target) {
      start = values[i];
      break;
    }
  }
  const durationMinutes = Math.max(0.5, (latest.at - start.at) / 60_000);
  const windowVolume = Math.max(0, latest.volume - start.volume);

  const historicalRates: number[] = [];
  for (let i = 1; i < values.length; i++) {
    if (values[i].at > start.at) break;
    const elapsed = (values[i].at - values[i - 1].at) / 60_000;
    const delta = values[i].volume - values[i - 1].volume;
    if (elapsed >= 0.4 && elapsed <= 5 && delta >= 0) {
      historicalRates.push(delta / elapsed);
    }
  }
  const baseline = historicalRates.slice(-lookbackWindows);
  if (baseline.length < 3) {
    return {
      latest,
      start,
      windowVolume,
      expectedVolume: 0,
      ratio: 0,
      zScore: 0,
      baselineSamples: baseline.length,
      ready: false,
    };
  }

  const medianRate = median(baseline);
  const averageRate = mean(baseline);
  const deviation = standardDeviation(baseline, averageRate);
  const currentRate = windowVolume / durationMinutes;
  const expectedVolume = medianRate * durationMinutes;
  return {
    latest,
    start,
    windowVolume,
    expectedVolume,
    ratio: expectedVolume > 0 ? windowVolume / expectedVolume : 0,
    zScore: deviation > 0 ? (currentRate - averageRate) / deviation : 0,
    baselineSamples: baseline.length,
    ready: expectedVolume > 0,
  };
}

async function getUniverse(
  universe: MarketVolumeUniverse
): Promise<MomentumInstrument[]> {
  return momentumUniverse(universe);
}

export async function scanMarketVolume(opts: {
  universe?: MarketVolumeUniverse;
  timeframeMinutes?: MarketVolumeTimeframe;
  threshold?: number;
  lookbackWindows?: number;
}): Promise<MarketVolumeResult> {
  const universe = opts.universe || "nifty500";
  const timeframeMinutes = opts.timeframeMinutes || 5;
  const threshold = Math.min(10, Math.max(1.2, opts.threshold || 2));
  const lookbackWindows = Math.min(
    60,
    Math.max(5, opts.lookbackWindows || 20)
  );
  const sessionDate = formatISTDate(new Date());
  const kite = new KiteClient();
  const stocks = await getUniverse(universe);

  const empty = (
    note: string,
    kiteConnected: boolean
  ): MarketVolumeResult => ({
    ok: false,
    scannedAt: new Date().toISOString(),
    sessionDate,
    marketOpen: isMarketOpen(),
    kiteConnected,
    universe,
    universeSize: stocks.length,
    quoted: 0,
    timeframeMinutes,
    threshold,
    lookbackWindows,
    snapshotCount: 0,
    warmup: true,
    warmupMessage: note,
    rows: [],
    summary: {
      ready: 0,
      spikes: 0,
      critical: 0,
      upSpikes: 0,
      downSpikes: 0,
      strongestSymbol: null,
      strongestRatio: 0,
    },
    sectors: [],
    note,
  });

  if (!kite.hasSession) {
    return empty("Login to Zerodha to collect market volume snapshots.", false);
  }

  const quoteKeys = stocks.map((stock) => `NSE:${stock.symbol}`);
  const quotes = await kite.getQuotes(quoteKeys);
  const now = Date.now();
  const volumes: Record<string, number> = {};
  const prices: Record<string, number> = {};
  const previousCloses: Record<string, number> = {};

  for (const stock of stocks) {
    const quote = quotes[`NSE:${stock.symbol}`];
    if (!quote) continue;
    const volume = Number(quote.volume || 0);
    const price = Number(quote.last_price || 0);
    const ohlc = (quote.ohlc || {}) as Record<string, number>;
    if (Number.isFinite(volume) && volume >= 0) volumes[stock.symbol] = volume;
    if (Number.isFinite(price) && price > 0) prices[stock.symbol] = price;
    previousCloses[stock.symbol] = Number(ohlc.close || 0);
  }

  const store = readSnapshots(sessionDate, universe);
  const last = store.snapshots[store.snapshots.length - 1];
  if (
    isMarketOpen() &&
    (!last || now - last.at >= MIN_SNAPSHOT_GAP_MS)
  ) {
    store.snapshots.push({ at: now, volumes, prices });
    await writeSnapshots(store);
  }

  // Always include the newest quote in analysis, even inside the persistence gap.
  const analysisSnapshots =
    !last || now - last.at >= MIN_SNAPSHOT_GAP_MS
      ? store.snapshots
      : [...store.snapshots, { at: now, volumes, prices }];

  const rows: MarketVolumeRow[] = [];
  for (const stock of stocks) {
    const metrics = windowMetrics(
      analysisSnapshots,
      stock.symbol,
      timeframeMinutes,
      lookbackWindows
    );
    const ltp = prices[stock.symbol] || metrics?.latest.price || 0;
    const priorClose = previousCloses[stock.symbol] || 0;
    const windowChangePct = metrics
      ? safeChange(metrics.latest.price, metrics.start.price)
      : 0;
    const direction: MarketVolumeRow["direction"] =
      windowChangePct > 0.02
        ? "up"
        : windowChangePct < -0.02
          ? "down"
          : "flat";
    const ratio = metrics?.ratio || 0;
    const isSpike = !!metrics?.ready && ratio >= threshold;
    const severity: MarketVolumeRow["severity"] = !isSpike
      ? ratio >= threshold * 0.75
        ? "watch"
        : "normal"
      : ratio >= Math.max(4, threshold * 2)
        ? "critical"
        : ratio >= Math.max(3, threshold * 1.5)
          ? "high"
          : "watch";
    rows.push({
      rank: 0,
      symbol: stock.symbol,
      name: stock.name,
      sector: stock.sector,
      ltp,
      dayChangePct: safeChange(ltp, priorClose),
      windowVolume: metrics?.windowVolume || 0,
      expectedVolume: metrics?.expectedVolume || 0,
      volumeRatio: ratio,
      volumeZScore: metrics?.zScore || 0,
      baselineSamples: metrics?.baselineSamples || 0,
      direction,
      isSpike,
      severity,
      dataOk: !!metrics?.ready,
    });
  }

  rows.sort((a, b) => b.volumeRatio - a.volumeRatio);
  rows.forEach((row, index) => {
    row.rank = index + 1;
  });
  const ready = rows.filter((row) => row.dataOk);
  const spikes = ready.filter((row) => row.isSpike);

  const sectorMap = new Map<
    string,
    MarketVolumeResult["sectors"][number]
  >();
  for (const row of rows) {
    const current = sectorMap.get(row.sector) || {
      sector: row.sector,
      stocks: 0,
      ready: 0,
      spikes: 0,
      averageRatio: 0,
      strongestSymbol: null,
      strongestRatio: 0,
    };
    const priorReady = current.ready;
    current.stocks += 1;
    if (row.dataOk) {
      current.averageRatio =
        (current.averageRatio * priorReady + row.volumeRatio) /
        (priorReady + 1);
      current.ready += 1;
    }
    if (row.isSpike) current.spikes += 1;
    if (row.volumeRatio > current.strongestRatio) {
      current.strongestRatio = row.volumeRatio;
      current.strongestSymbol = row.symbol;
    }
    sectorMap.set(row.sector, current);
  }

  const requiredMinutes =
    timeframeMinutes + Math.max(3, lookbackWindows) * 0.75;
  const warmup = ready.length === 0;
  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    sessionDate,
    marketOpen: isMarketOpen(),
    kiteConnected: true,
    universe,
    universeSize: stocks.length,
    quoted: Object.keys(volumes).length,
    timeframeMinutes,
    threshold,
    lookbackWindows,
    snapshotCount: store.snapshots.length,
    warmup,
    warmupMessage: warmup
      ? isMarketOpen()
        ? `Collecting baseline snapshots. Keep auto-refresh on for approximately ${Math.ceil(
            requiredMinutes
          )} minutes.`
        : "Market is closed. Snapshot collection starts at 09:15 IST."
      : null,
    rows,
    summary: {
      ready: ready.length,
      spikes: spikes.length,
      critical: spikes.filter((row) => row.severity === "critical").length,
      upSpikes: spikes.filter((row) => row.direction === "up").length,
      downSpikes: spikes.filter((row) => row.direction === "down").length,
      strongestSymbol: ready[0]?.symbol || null,
      strongestRatio: ready[0]?.volumeRatio || 0,
    },
    sectors: [...sectorMap.values()].sort(
      (a, b) => b.strongestRatio - a.strongestRatio
    ),
    note:
      "Scalable quote-snapshot detector: two batched Kite quote calls cover Nifty 500. " +
      "Volume windows and rolling baselines persist locally while the terminal is collecting.",
  };
}

export function isMarketVolumeUniverse(
  value: string
): value is MarketVolumeUniverse {
  return ["largecap", "midcap", "smallcap", "nifty500"].includes(value);
}

export function isMarketVolumeTimeframe(
  value: number
): value is MarketVolumeTimeframe {
  return [1, 3, 5, 10, 15].includes(value);
}
