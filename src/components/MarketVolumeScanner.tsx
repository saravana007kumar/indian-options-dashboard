"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import HistoricalVolumeScanner from "@/components/HistoricalVolumeScanner";

type Universe = "largecap" | "midcap" | "smallcap" | "nifty500";
type Timeframe = 1 | 3 | 5 | 10 | 15;

type Row = {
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

type Payload = {
  ok: boolean;
  scannedAt: string;
  sessionDate: string;
  marketOpen: boolean;
  kiteConnected: boolean;
  universe: Universe;
  universeSize: number;
  quoted: number;
  timeframeMinutes: Timeframe;
  threshold: number;
  lookbackWindows: number;
  snapshotCount: number;
  warmup: boolean;
  warmupMessage: string | null;
  rows: Row[];
  summary?: {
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
  note?: string;
  error?: string;
};

const UNIVERSES: { id: Universe; label: string; description: string }[] = [
  { id: "largecap", label: "Large Cap", description: "Nifty 100" },
  { id: "midcap", label: "Mid Cap", description: "Midcap 100" },
  { id: "smallcap", label: "Small Cap", description: "Smallcap 100" },
  { id: "nifty500", label: "Nifty 500", description: "All market caps" },
];

const TIMEFRAMES: Timeframe[] = [1, 3, 5, 10, 15];

function compact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 10_000_000) return `${(value / 10_000_000).toFixed(2)}Cr`;
  if (value >= 100_000) return `${(value / 100_000).toFixed(2)}L`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(0);
}

function signed(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function tone(value: number) {
  return value > 0
    ? "text-emerald-400"
    : value < 0
      ? "text-red-400"
      : "text-zinc-500";
}

function badge(row: Row) {
  if (row.severity === "critical")
    return "border-red-700 bg-red-950/40 text-red-300";
  if (row.severity === "high")
    return "border-orange-700 bg-orange-950/30 text-orange-300";
  if (row.severity === "watch")
    return "border-amber-800 bg-amber-950/20 text-amber-300";
  return "border-zinc-800 bg-zinc-900/40 text-zinc-600";
}

function Metric({
  label,
  value,
  color = "text-zinc-100",
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div className="rounded-lg border border-terminal-border bg-terminal-panel/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">
        {label}
      </div>
      <div className={`mt-0.5 font-mono text-lg font-semibold ${color}`}>
        {value}
      </div>
    </div>
  );
}

export default function MarketVolumeScanner() {
  const inFlight = useRef(false);
  const [universe, setUniverse] = useState<Universe>("nifty500");
  const [timeframe, setTimeframe] = useState<Timeframe>(5);
  const [threshold, setThreshold] = useState(2);
  const [lookback, setLookback] = useState(20);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [spikesOnly, setSpikesOnly] = useState(false);
  const [rankBy, setRankBy] = useState<"ratio" | "zscore">("ratio");
  const [potential, setPotential] = useState<"all" | "up" | "down">("all");
  const [sector, setSector] = useState("all");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        universe,
        timeframe: String(timeframe),
        threshold: String(threshold),
        lookback: String(lookback),
      });
      const response = await fetch(`/api/market-volume?${qs}`, {
        cache: "no-store",
      });
      setData((await response.json()) as Payload);
    } catch (error) {
      setData({
        ok: false,
        scannedAt: new Date().toISOString(),
        sessionDate: "",
        marketOpen: false,
        kiteConnected: true,
        universe,
        universeSize: 0,
        quoted: 0,
        timeframeMinutes: timeframe,
        threshold,
        lookbackWindows: lookback,
        snapshotCount: 0,
        warmup: true,
        warmupMessage: null,
        rows: [],
        sectors: [],
        error: error instanceof Error ? error.message : "Scan failed",
      });
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [universe, timeframe, threshold, lookback]);

  useEffect(() => {
    setData(null);
    setSector("all");
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, refresh]);

  const sectors = useMemo(
    () => [...new Set((data?.rows || []).map((row) => row.sector))].sort(),
    [data?.rows]
  );

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (data?.rows || [])
      .filter((row) => {
        if (spikesOnly && !row.isSpike) return false;
        if (potential !== "all" && row.direction !== potential) return false;
        if (sector !== "all" && row.sector !== sector) return false;
        if (
          query &&
          !row.symbol.toLowerCase().includes(query) &&
          !row.name.toLowerCase().includes(query)
        )
          return false;
        return true;
      })
      .sort((a, b) =>
        rankBy === "zscore"
          ? b.volumeZScore - a.volumeZScore ||
            b.volumeRatio - a.volumeRatio
          : b.volumeRatio - a.volumeRatio ||
            b.volumeZScore - a.volumeZScore
      )
      .map((row, index) => ({ ...row, rank: index + 1 }));
  }, [data?.rows, spikesOnly, potential, sector, search, rankBy]);

  const summary = data?.summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
            All-Market Volume Spike Scanner
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Large, mid and small caps · Nifty 500 · scalable intraday quote
            snapshots
          </p>
        </div>
        <div className="flex items-center gap-3">
          {data?.kiteConnected === false && (
            <a
              href="/api/kite/login"
              className="rounded border border-amber-800 bg-amber-950/30 px-2.5 py-1.5 text-xs text-amber-300"
            >
              Login Zerodha
            </a>
          )}
          <label className="flex items-center gap-1.5 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(event) => setAutoRefresh(event.target.checked)}
              className="accent-emerald-500"
            />
            Auto 60s
          </label>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="rounded bg-emerald-700 px-3 py-1.5 text-sm text-white hover:bg-emerald-600 disabled:opacity-40"
          >
            {loading ? "Scanning…" : "Scan now"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {UNIVERSES.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setUniverse(item.id)}
            className={`rounded-lg border px-3 py-2 text-left ${
              universe === item.id
                ? "border-sky-600 bg-sky-950/30"
                : "border-terminal-border bg-terminal-panel/40 hover:border-zinc-600"
            }`}
          >
            <div className="text-sm font-medium text-zinc-200">{item.label}</div>
            <div className="text-[10px] text-zinc-600">{item.description}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-terminal-border bg-terminal-panel/40 p-3">
        <span className="font-mono text-[10px] uppercase text-zinc-500">
          Window
        </span>
        <div className="flex rounded border border-terminal-border p-0.5">
          {TIMEFRAMES.map((minutes) => (
            <button
              key={minutes}
              type="button"
              onClick={() => setTimeframe(minutes)}
              className={`rounded px-2 py-1 font-mono text-[11px] ${
                timeframe === minutes
                  ? "bg-emerald-800/80 text-emerald-100"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {minutes}m
            </button>
          ))}
        </div>
        <label className="font-mono text-[10px] uppercase text-zinc-500">
          Spike ≥
          <select
            value={threshold}
            onChange={(event) => setThreshold(Number(event.target.value))}
            className="ml-2 rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
          >
            <option value={1.5}>1.5×</option>
            <option value={2}>2.0×</option>
            <option value={2.5}>2.5×</option>
            <option value={3}>3.0×</option>
          </select>
        </label>
        <label className="font-mono text-[10px] uppercase text-zinc-500">
          Rolling baseline
          <select
            value={lookback}
            onChange={(event) => setLookback(Number(event.target.value))}
            className="ml-2 rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
          >
            <option value={10}>10 windows</option>
            <option value={20}>20 windows</option>
            <option value={30}>30 windows</option>
            <option value={50}>50 windows</option>
          </select>
        </label>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-zinc-400">
          <input
            type="checkbox"
            checked={spikesOnly}
            onChange={(event) => setSpikesOnly(event.target.checked)}
            className="accent-red-500"
          />
          Spikes only
        </label>
      </div>

      {data?.warmupMessage && (
        <div className="rounded border border-amber-800/60 bg-amber-950/20 px-3 py-2 text-sm text-amber-300">
          {data.warmupMessage}
        </div>
      )}
      {data?.error && (
        <div className="rounded border border-red-900/60 bg-red-950/20 px-3 py-2 text-sm text-red-300">
          {data.error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <Metric label="Universe" value={String(data?.universeSize ?? 0)} />
        <Metric label="Quoted" value={String(data?.quoted ?? 0)} />
        <Metric
          label="Ready"
          value={String(summary?.ready ?? 0)}
          color="text-sky-300"
        />
        <Metric
          label="Spikes"
          value={String(summary?.spikes ?? 0)}
          color="text-amber-300"
        />
        <Metric
          label="Critical"
          value={String(summary?.critical ?? 0)}
          color="text-red-400"
        />
        <Metric
          label="Up / Down"
          value={`${summary?.upSpikes ?? 0} / ${summary?.downSpikes ?? 0}`}
          color="text-emerald-400"
        />
        <Metric
          label="Strongest"
          value={summary?.strongestSymbol || "—"}
          color="text-violet-300"
        />
        <Metric
          label="Snapshots"
          value={String(data?.snapshotCount ?? 0)}
          color="text-zinc-300"
        />
      </div>

      <section className="overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-terminal-border px-3 py-2">
          <div>
            <div className="font-mono text-[11px] uppercase text-zinc-300">
              Intraday market volume radar
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-zinc-600">
              {data?.sessionDate || "—"} · {timeframe}m window ·{" "}
              {data?.marketOpen ? "market open" : "market closed"} ·{" "}
              {data?.scannedAt
                ? new Date(data.scannedAt).toLocaleTimeString("en-IN", {
                    timeZone: "Asia/Kolkata",
                  })
                : "—"}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={rankBy}
              onChange={(event) =>
                setRankBy(event.target.value as "ratio" | "zscore")
              }
              className="rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
              title="Choose how stocks are ranked"
            >
              <option value="ratio">Rank: Volume ratio</option>
              <option value="zscore">Rank: Z-score</option>
            </select>
            <select
              value={potential}
              onChange={(event) =>
                setPotential(event.target.value as "all" | "up" | "down")
              }
              className="rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
              title="Filter by price direction during the volume window"
            >
              <option value="all">All potential</option>
              <option value="up">Upside potential</option>
              <option value="down">Downside potential</option>
            </select>
            <select
              value={sector}
              onChange={(event) => setSector(event.target.value)}
              className="rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
            >
              <option value="all">All sectors</option>
              {sectors.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search"
              className="w-32 rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
            />
          </div>
        </div>

        <div className="max-h-[700px] overflow-auto">
          <table className="w-full min-w-[1120px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-zinc-950 text-[10px] uppercase text-zinc-500">
              <tr className="border-b border-terminal-border">
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">Stock</th>
                <th className="px-3 py-2">Sector</th>
                <th className="px-3 py-2 text-right">LTP</th>
                <th className="px-3 py-2 text-right">Day %</th>
                <th className="px-3 py-2 text-right">Window volume</th>
                <th className="px-3 py-2 text-right">Expected</th>
                <th className="px-3 py-2 text-right">Ratio</th>
                <th className="px-3 py-2 text-right">Z-score</th>
                <th className="px-3 py-2 text-right">Baseline</th>
                <th className="px-3 py-2">Signal</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.symbol}
                  className={`border-b border-zinc-800/70 hover:bg-zinc-900/50 ${
                    row.isSpike ? "bg-amber-950/10" : ""
                  }`}
                >
                  <td className="px-3 py-2 font-mono text-zinc-600">
                    {row.rank}
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium text-zinc-100">{row.symbol}</div>
                    <div className="max-w-52 truncate text-[10px] text-zinc-600">
                      {row.name}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-zinc-500">{row.sector}</td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-200">
                    {row.ltp ? row.ltp.toLocaleString("en-IN") : "—"}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono ${tone(
                      row.dayChangePct
                    )}`}
                  >
                    {signed(row.dayChangePct)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-300">
                    {compact(row.windowVolume)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-500">
                    {compact(row.expectedVolume)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono font-semibold ${
                      row.isSpike ? "text-amber-300" : "text-zinc-400"
                    }`}
                  >
                    {row.dataOk ? `${row.volumeRatio.toFixed(2)}×` : "warming"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-violet-300">
                    {row.dataOk ? row.volumeZScore.toFixed(2) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-600">
                    {row.baselineSamples}/{lookback}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`inline-flex rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${badge(
                        row
                      )}`}
                    >
                      {row.isSpike
                        ? `${row.direction} ${row.severity}`
                        : row.dataOk
                          ? row.severity
                          : "warming"}
                    </span>
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr>
                  <td
                    colSpan={11}
                    className="px-3 py-10 text-center text-zinc-600"
                  >
                    No stocks match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {data?.note && (
          <div className="border-t border-terminal-border px-3 py-2 font-mono text-[10px] text-zinc-600">
            {data.note}
          </div>
        )}
      </section>
      <HistoricalVolumeScanner />
    </div>
  );
}
