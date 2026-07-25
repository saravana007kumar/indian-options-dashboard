import fs from "fs";
import path from "path";
import { KiteClient, type KiteCandle } from "@/lib/kite";
import { isWithinMarketSession } from "@/lib/market-hours";
import {
  momentumUniverse,
  type MomentumInstrument,
} from "@/lib/scanner-universe";
import type {
  MarketVolumeTimeframe,
  MarketVolumeUniverse,
} from "@/lib/market-volume-scanner";

export type HistoricalVolumeEvent = {
  rank: number;
  symbol: string;
  name: string;
  sector: string;
  timestamp: string;
  time: string;
  close: number;
  candleChangePct: number;
  barVolume: number;
  medianVolume: number;
  volumeRatio: number;
  volumeZScore: number;
  baselineSamples: number;
  direction: "up" | "down" | "flat";
  severity: "watch" | "high" | "critical";
};

export type HistoricalVolumeResult = {
  date: string;
  universe: MarketVolumeUniverse;
  timeframeMinutes: MarketVolumeTimeframe;
  threshold: number;
  lookbackSessions: number;
  completedAt: string;
  universeSize: number;
  scannedStocks: number;
  barsAnalyzed: number;
  events: HistoricalVolumeEvent[];
  summary: {
    spikes: number;
    critical: number;
    upSpikes: number;
    downSpikes: number;
    strongestSymbol: string | null;
    strongestRatio: number;
  };
  note: string;
};

export type HistoricalVolumeJob = {
  jobId: string;
  status: "queued" | "running" | "complete" | "failed";
  progress: number;
  processed: number;
  total: number;
  message: string;
  startedAt: string;
  updatedAt: string;
  result?: HistoricalVolumeResult;
  error?: string;
};

type JobOptions = {
  date: string;
  universe: MarketVolumeUniverse;
  timeframeMinutes: MarketVolumeTimeframe;
  threshold: number;
  lookbackSessions: number;
  force?: boolean;
};

const jobs = new Map<string, HistoricalVolumeJob>();
const INTERVALS: Record<MarketVolumeTimeframe, string> = {
  1: "minute",
  3: "3minute",
  5: "5minute",
  10: "10minute",
  15: "15minute",
};

function addCalendarDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days, 12));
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

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function mean(values: number[]): number {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}

function deviation(values: number[], average: number): number {
  if (values.length < 2) return 0;
  return Math.sqrt(
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
      values.length
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jobId(opts: JobOptions): string {
  return [
    opts.date,
    opts.universe,
    `${opts.timeframeMinutes}m`,
    `x${opts.threshold.toFixed(2).replace(".", "_")}`,
    `l${opts.lookbackSessions}`,
  ].join("-");
}

function resultPath(id: string): string {
  return path.join(
    process.cwd(),
    "data",
    "market-volume-history",
    `${id}.json`
  );
}

function readResult(id: string): HistoricalVolumeResult | null {
  const file = resultPath(id);
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8")) as HistoricalVolumeResult;
  } catch {
    return null;
  }
}

function writeResult(id: string, result: HistoricalVolumeResult) {
  const file = resultPath(id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(result), "utf8");
}

function updateJob(id: string, update: Partial<HistoricalVolumeJob>) {
  const current = jobs.get(id);
  if (!current) return;
  jobs.set(id, {
    ...current,
    ...update,
    updatedAt: new Date().toISOString(),
  });
}

function severity(
  ratio: number,
  threshold: number
): HistoricalVolumeEvent["severity"] {
  if (ratio >= Math.max(4, threshold * 2)) return "critical";
  if (ratio >= Math.max(3, threshold * 1.5)) return "high";
  return "watch";
}

function analyzeStock(
  stock: MomentumInstrument,
  candles: KiteCandle[],
  opts: JobOptions
): { events: HistoricalVolumeEvent[]; bars: number; ready: boolean } {
  const bySlot = new Map<string, number[]>();
  const target: KiteCandle[] = [];

  for (const candle of candles) {
    if (!isWithinMarketSession(candle.time) || candle.volume <= 0) continue;
    const candleDate = istDate(candle.time);
    if (candleDate === opts.date) {
      target.push(candle);
      continue;
    }
    if (candleDate > opts.date) continue;
    const slot = istTime(candle.time);
    const values = bySlot.get(slot) || [];
    values.push(candle.volume);
    bySlot.set(slot, values.slice(-opts.lookbackSessions));
  }

  const events: HistoricalVolumeEvent[] = [];
  let readyBars = 0;
  for (const candle of target) {
    const slot = istTime(candle.time);
    const baseline = bySlot.get(slot) || [];
    if (baseline.length < 5) continue;
    readyBars += 1;
    const medianVolume = median(baseline);
    if (medianVolume <= 0) continue;
    const average = mean(baseline);
    const stdDev = deviation(baseline, average);
    const volumeRatio = candle.volume / medianVolume;
    if (volumeRatio < opts.threshold) continue;
    const candleChangePct =
      candle.open > 0 ? ((candle.close - candle.open) / candle.open) * 100 : 0;
    const direction: HistoricalVolumeEvent["direction"] =
      candleChangePct > 0.02
        ? "up"
        : candleChangePct < -0.02
          ? "down"
          : "flat";
    events.push({
      rank: 0,
      symbol: stock.symbol,
      name: stock.name,
      sector: stock.sector,
      timestamp: candle.time.toISOString(),
      time: slot,
      close: candle.close,
      candleChangePct,
      barVolume: candle.volume,
      medianVolume,
      volumeRatio,
      volumeZScore: stdDev > 0 ? (candle.volume - average) / stdDev : 0,
      baselineSamples: baseline.length,
      direction,
      severity: severity(volumeRatio, opts.threshold),
    });
  }
  return { events, bars: readyBars, ready: readyBars > 0 };
}

async function runJob(id: string, opts: JobOptions) {
  try {
    const kite = new KiteClient();
    if (!kite.hasSession) throw new Error("Login to Zerodha before starting a historical scan.");
    const universe = await momentumUniverse(opts.universe);
    await kite.ensureInstruments();
    const instruments = universe
      .map((stock) => ({
        stock,
        instrument: kite.getInstrument("NSE", stock.symbol),
      }))
      .filter(
        (
          item
        ): item is {
          stock: MomentumInstrument;
          instrument: NonNullable<ReturnType<KiteClient["getInstrument"]>>;
        } => !!item.instrument
      );

    updateJob(id, {
      status: "running",
      total: instruments.length,
      message: `Loading historical candles for ${instruments.length} stocks…`,
    });

    const historyFrom = addCalendarDays(
      opts.date,
      -Math.min(60, opts.lookbackSessions * 2 + 10)
    );
    const allEvents: HistoricalVolumeEvent[] = [];
    let processed = 0;
    let scannedStocks = 0;
    let barsAnalyzed = 0;
    let cursor = 0;

    async function worker() {
      while (cursor < instruments.length) {
        const index = cursor++;
        const item = instruments[index];
        try {
          const candles = await kite.getHistorical(
            item.instrument.instrument_token,
            INTERVALS[opts.timeframeMinutes],
            historyFrom,
            opts.date,
            false
          );
          const analyzed = analyzeStock(item.stock, candles, opts);
          allEvents.push(...analyzed.events);
          barsAnalyzed += analyzed.bars;
          if (analyzed.ready) scannedStocks += 1;
        } catch {
          // One unavailable symbol must not fail the whole Nifty 500 scan.
        } finally {
          processed += 1;
          updateJob(id, {
            processed,
            progress:
              instruments.length > 0
                ? Math.round((processed / instruments.length) * 100)
                : 100,
            message: `Analyzed ${processed} of ${instruments.length} stocks`,
          });
        }
        await sleep(700);
      }
    }

    await Promise.all([worker(), worker()]);
    allEvents
      .sort(
        (a, b) =>
          b.volumeRatio - a.volumeRatio ||
          b.timestamp.localeCompare(a.timestamp)
      )
      .forEach((event, index) => {
        event.rank = index + 1;
      });
    const strongest = allEvents[0];
    const result: HistoricalVolumeResult = {
      date: opts.date,
      universe: opts.universe,
      timeframeMinutes: opts.timeframeMinutes,
      threshold: opts.threshold,
      lookbackSessions: opts.lookbackSessions,
      completedAt: new Date().toISOString(),
      universeSize: universe.length,
      scannedStocks,
      barsAnalyzed,
      events: allEvents,
      summary: {
        spikes: allEvents.length,
        critical: allEvents.filter((event) => event.severity === "critical")
          .length,
        upSpikes: allEvents.filter((event) => event.direction === "up").length,
        downSpikes: allEvents.filter((event) => event.direction === "down")
          .length,
        strongestSymbol: strongest?.symbol || null,
        strongestRatio: strongest?.volumeRatio || 0,
      },
      note:
        "Each candle is compared with the median volume of the same clock-time candle across prior sessions. Results are cached locally.",
    };
    writeResult(id, result);
    updateJob(id, {
      status: "complete",
      progress: 100,
      processed: instruments.length,
      message: `Complete: ${allEvents.length} historical spike candles found`,
      result,
    });
  } catch (error) {
    updateJob(id, {
      status: "failed",
      message: "Historical scan failed",
      error: error instanceof Error ? error.message : "Historical scan failed",
    });
  }
}

export function startHistoricalVolumeJob(
  rawOptions: JobOptions
): HistoricalVolumeJob {
  const opts: JobOptions = {
    ...rawOptions,
    threshold: Math.min(10, Math.max(1.2, rawOptions.threshold || 2)),
    lookbackSessions: Math.min(
      25,
      Math.max(5, rawOptions.lookbackSessions || 20)
    ),
  };
  const id = jobId(opts);
  const existing = jobs.get(id);
  if (existing && existing.status !== "failed" && !opts.force) return existing;

  const cached = !opts.force ? readResult(id) : null;
  if (cached) {
    const complete: HistoricalVolumeJob = {
      jobId: id,
      status: "complete",
      progress: 100,
      processed: cached.universeSize,
      total: cached.universeSize,
      message: `Cached: ${cached.events.length} historical spike candles`,
      startedAt: cached.completedAt,
      updatedAt: cached.completedAt,
      result: cached,
    };
    jobs.set(id, complete);
    return complete;
  }

  const now = new Date().toISOString();
  const job: HistoricalVolumeJob = {
    jobId: id,
    status: "queued",
    progress: 0,
    processed: 0,
    total: 0,
    message: "Preparing historical scan…",
    startedAt: now,
    updatedAt: now,
  };
  jobs.set(id, job);
  void runJob(id, opts);
  return job;
}

export function getHistoricalVolumeJob(
  id: string
): HistoricalVolumeJob | null {
  const active = jobs.get(id);
  if (active) return active;
  const cached = readResult(id);
  if (!cached) return null;
  const complete: HistoricalVolumeJob = {
    jobId: id,
    status: "complete",
    progress: 100,
    processed: cached.universeSize,
    total: cached.universeSize,
    message: `Cached: ${cached.events.length} historical spike candles`,
    startedAt: cached.completedAt,
    updatedAt: cached.completedAt,
    result: cached,
  };
  jobs.set(id, complete);
  return complete;
}
