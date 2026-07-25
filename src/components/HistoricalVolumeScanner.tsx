"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Universe = "largecap" | "midcap" | "smallcap" | "nifty500";
type Timeframe = 1 | 3 | 5 | 10 | 15;
type Event = {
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

type Result = {
  date: string;
  universe: Universe;
  timeframeMinutes: Timeframe;
  threshold: number;
  lookbackSessions: number;
  completedAt: string;
  universeSize: number;
  scannedStocks: number;
  barsAnalyzed: number;
  events: Event[];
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

type Job = {
  jobId: string;
  status: "queued" | "running" | "complete" | "failed";
  progress: number;
  processed: number;
  total: number;
  message: string;
  result?: Result;
  error?: string;
};

function priorSessionDate(): string {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  while (date.getDay() === 0 || date.getDay() === 6) {
    date.setDate(date.getDate() - 1);
  }
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function compact(value: number): string {
  if (value >= 10_000_000) return `${(value / 10_000_000).toFixed(2)}Cr`;
  if (value >= 100_000) return `${(value / 100_000).toFixed(2)}L`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(0);
}

function eventTone(event: Event): string {
  if (event.severity === "critical")
    return "border-red-700 bg-red-950/40 text-red-300";
  if (event.severity === "high")
    return "border-orange-700 bg-orange-950/30 text-orange-300";
  return "border-amber-800 bg-amber-950/20 text-amber-300";
}

export default function HistoricalVolumeScanner() {
  const [date, setDate] = useState(priorSessionDate);
  const [universe, setUniverse] = useState<Universe>("nifty500");
  const [timeframe, setTimeframe] = useState<Timeframe>(5);
  const [threshold, setThreshold] = useState(2);
  const [lookback, setLookback] = useState(20);
  const [job, setJob] = useState<Job | null>(null);
  const [starting, setStarting] = useState(false);
  const [query, setQuery] = useState("");
  const [direction, setDirection] = useState("all");

  const poll = useCallback(async (id: string) => {
    const response = await fetch(
      `/api/market-volume/history?jobId=${encodeURIComponent(id)}`,
      { cache: "no-store" }
    );
    const payload = (await response.json()) as Job & { error?: string };
    if (!response.ok) throw new Error(payload.error || "Unable to read scan");
    setJob(payload);
    return payload;
  }, []);

  useEffect(() => {
    if (!job || (job.status !== "queued" && job.status !== "running")) return;
    const timer = window.setInterval(() => {
      void poll(job.jobId).catch((error) => {
        setJob((current) =>
          current
            ? {
                ...current,
                status: "failed",
                error:
                  error instanceof Error ? error.message : "Progress check failed",
              }
            : current
        );
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [job?.jobId, job?.status, poll]);

  const start = useCallback(
    async (force = false) => {
      setStarting(true);
      try {
        const response = await fetch("/api/market-volume/history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date,
            universe,
            timeframe,
            threshold,
            lookback,
            force,
          }),
        });
        const payload = (await response.json()) as Job & { error?: string };
        if (!response.ok && !payload.jobId) {
          throw new Error(payload.error || "Unable to start scan");
        }
        setJob(payload);
      } catch (error) {
        setJob({
          jobId: "",
          status: "failed",
          progress: 0,
          processed: 0,
          total: 0,
          message: "Historical scan failed",
          error: error instanceof Error ? error.message : "Historical scan failed",
        });
      } finally {
        setStarting(false);
      }
    },
    [date, universe, timeframe, threshold, lookback]
  );

  const events = useMemo(() => {
    const search = query.trim().toLowerCase();
    return (job?.result?.events || []).filter((event) => {
      if (direction !== "all" && event.direction !== direction) return false;
      return (
        !search ||
        event.symbol.toLowerCase().includes(search) ||
        event.name.toLowerCase().includes(search) ||
        event.sector.toLowerCase().includes(search)
      );
    });
  }, [job?.result?.events, query, direction]);

  const running = job?.status === "queued" || job?.status === "running";
  const summary = job?.result?.summary;

  return (
    <section className="space-y-3 rounded-lg border border-terminal-border bg-[#0c0e12] p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-zinc-100">
            Historical Volume Spike Archive
          </h3>
          <p className="mt-0.5 text-xs text-zinc-500">
            Finds every spike candle on a selected session using same-time
            volume from prior sessions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void start(false)}
          disabled={starting || running}
          className="rounded bg-violet-700 px-3 py-1.5 text-sm text-white hover:bg-violet-600 disabled:opacity-40"
        >
          {starting ? "Starting…" : running ? "Scanning…" : "Scan history"}
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded border border-terminal-border bg-terminal-panel/30 p-3">
        <label className="text-[10px] uppercase text-zinc-500">
          Session date
          <input
            type="date"
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
              setJob(null);
            }}
            className="mt-1 block rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
          />
        </label>
        <label className="text-[10px] uppercase text-zinc-500">
          Universe
          <select
            value={universe}
            onChange={(event) => {
              setUniverse(event.target.value as Universe);
              setJob(null);
            }}
            className="mt-1 block rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
          >
            <option value="largecap">Large Cap · Nifty 100</option>
            <option value="midcap">Mid Cap 100</option>
            <option value="smallcap">Small Cap 100</option>
            <option value="nifty500">Nifty 500 · All caps</option>
          </select>
        </label>
        <label className="text-[10px] uppercase text-zinc-500">
          Candle
          <select
            value={timeframe}
            onChange={(event) => {
              setTimeframe(Number(event.target.value) as Timeframe);
              setJob(null);
            }}
            className="mt-1 block rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
          >
            {[1, 3, 5, 10, 15].map((value) => (
              <option key={value} value={value}>
                {value} minute
              </option>
            ))}
          </select>
        </label>
        <label className="text-[10px] uppercase text-zinc-500">
          Spike threshold
          <select
            value={threshold}
            onChange={(event) => {
              setThreshold(Number(event.target.value));
              setJob(null);
            }}
            className="mt-1 block rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
          >
            {[1.5, 2, 2.5, 3].map((value) => (
              <option key={value} value={value}>
                {value.toFixed(1)}×
              </option>
            ))}
          </select>
        </label>
        <label className="text-[10px] uppercase text-zinc-500">
          Prior sessions
          <select
            value={lookback}
            onChange={(event) => {
              setLookback(Number(event.target.value));
              setJob(null);
            }}
            className="mt-1 block rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
          >
            {[10, 15, 20, 25].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
      </div>

      {job && (
        <div className="rounded border border-terminal-border bg-zinc-950/50 p-3">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span
              className={
                job.status === "failed" ? "text-red-300" : "text-zinc-300"
              }
            >
              {job.error || job.message}
            </span>
            <span className="font-mono text-zinc-500">
              {job.processed}/{job.total || "—"} · {job.progress}%
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded bg-zinc-800">
            <div
              className={`h-full transition-all ${
                job.status === "failed" ? "bg-red-600" : "bg-violet-600"
              }`}
              style={{ width: `${job.progress}%` }}
            />
          </div>
        </div>
      )}

      {job?.result && (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
            {[
              ["Stocks", String(job.result.scannedStocks)],
              ["Bars analyzed", job.result.barsAnalyzed.toLocaleString("en-IN")],
              ["Spike candles", String(summary?.spikes || 0)],
              ["Critical", String(summary?.critical || 0)],
              [
                "Up / Down",
                `${summary?.upSpikes || 0} / ${summary?.downSpikes || 0}`,
              ],
              [
                "Strongest",
                summary?.strongestSymbol
                  ? `${summary.strongestSymbol} ${summary.strongestRatio.toFixed(
                      1
                    )}×`
                  : "—",
              ],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded border border-terminal-border bg-terminal-panel/40 px-3 py-2"
              >
                <div className="text-[9px] uppercase text-zinc-600">{label}</div>
                <div className="mt-0.5 font-mono text-sm text-zinc-200">
                  {value}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-zinc-600">
              {job.result.date} · {job.result.timeframeMinutes}m candles ·{" "}
              {job.result.lookbackSessions} prior sessions
            </span>
            <div className="flex gap-2">
              <select
                value={direction}
                onChange={(event) => setDirection(event.target.value)}
                className="rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
              >
                <option value="all">All directions</option>
                <option value="up">Up candles</option>
                <option value="down">Down candles</option>
                <option value="flat">Flat candles</option>
              </select>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Stock or sector"
                className="w-36 rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
              />
            </div>
          </div>

          <div className="max-h-[620px] overflow-auto rounded border border-terminal-border">
            <table className="w-full min-w-[1050px] border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-zinc-950 text-[10px] uppercase text-zinc-500">
                <tr className="border-b border-terminal-border">
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Stock</th>
                  <th className="px-3 py-2">Sector</th>
                  <th className="px-3 py-2 text-right">Close</th>
                  <th className="px-3 py-2 text-right">Candle %</th>
                  <th className="px-3 py-2 text-right">Bar volume</th>
                  <th className="px-3 py-2 text-right">Median</th>
                  <th className="px-3 py-2 text-right">Ratio</th>
                  <th className="px-3 py-2 text-right">Z-score</th>
                  <th className="px-3 py-2">Signal</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr
                    key={`${event.symbol}-${event.timestamp}`}
                    className="border-b border-zinc-800/70 hover:bg-zinc-900/50"
                  >
                    <td className="px-3 py-2 font-mono text-zinc-600">
                      {event.rank}
                    </td>
                    <td className="px-3 py-2 font-mono text-sky-300">
                      {event.time}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-zinc-100">
                        {event.symbol}
                      </div>
                      <div className="max-w-44 truncate text-[10px] text-zinc-600">
                        {event.name}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-zinc-500">{event.sector}</td>
                    <td className="px-3 py-2 text-right font-mono text-zinc-300">
                      {event.close.toLocaleString("en-IN")}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono ${
                        event.candleChangePct > 0
                          ? "text-emerald-400"
                          : event.candleChangePct < 0
                            ? "text-red-400"
                            : "text-zinc-500"
                      }`}
                    >
                      {event.candleChangePct > 0 ? "+" : ""}
                      {event.candleChangePct.toFixed(2)}%
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-zinc-300">
                      {compact(event.barVolume)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-zinc-500">
                      {compact(event.medianVolume)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold text-amber-300">
                      {event.volumeRatio.toFixed(2)}×
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-violet-300">
                      {event.volumeZScore.toFixed(2)}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${eventTone(
                          event
                        )}`}
                      >
                        {event.direction} {event.severity}
                      </span>
                    </td>
                  </tr>
                ))}
                {!events.length && (
                  <tr>
                    <td
                      colSpan={11}
                      className="px-3 py-8 text-center text-zinc-600"
                    >
                      No historical spike candles match the filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="font-mono text-[10px] text-zinc-600">
            {job.result.note}
          </div>
        </>
      )}
    </section>
  );
}
