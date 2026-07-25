"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Timeframe = "1m" | "3m" | "5m" | "10m" | "15m";
type Severity = "normal" | "watch" | "high" | "critical";

type Row = {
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
  severity: Severity;
  direction: "up" | "down" | "flat";
  dataOk: boolean;
};

type Payload = {
  ok: boolean;
  scannedAt: string;
  sessionDate: string;
  timeframe: Timeframe;
  interval?: string;
  threshold: number;
  lookbackBars: number;
  provider: string;
  kiteConnected: boolean;
  universeSize: number;
  rows: Row[];
  summary?: {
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
  note?: string;
  error?: string;
};

const TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: "1m", label: "1m" },
  { id: "3m", label: "3m" },
  { id: "5m", label: "5m" },
  { id: "10m", label: "10m" },
  { id: "15m", label: "15m" },
];

function defaultSessionDate(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  let daysBack = mins < 9 * 60 + 20 ? 1 : 0;
  const candidate = new Date(ist);
  candidate.setUTCDate(candidate.getUTCDate() - daysBack);
  while (candidate.getUTCDay() === 0 || candidate.getUTCDay() === 6) {
    daysBack += 1;
    candidate.setTime(ist.getTime());
    candidate.setUTCDate(candidate.getUTCDate() - daysBack);
  }
  return candidate.toISOString().slice(0, 10);
}

function compact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 10_000_000) return `${(value / 10_000_000).toFixed(2)}Cr`;
  if (value >= 100_000) return `${(value / 100_000).toFixed(2)}L`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(0);
}

function signed(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(decimals)}`;
}

function changeColor(value: number) {
  if (value > 0) return "text-emerald-400";
  if (value < 0) return "text-red-400";
  return "text-zinc-500";
}

function severityStyle(severity: Severity) {
  if (severity === "critical")
    return "border-red-700/70 bg-red-950/40 text-red-300";
  if (severity === "high")
    return "border-orange-700/70 bg-orange-950/30 text-orange-300";
  if (severity === "watch")
    return "border-amber-800/70 bg-amber-950/20 text-amber-300";
  return "border-zinc-800 bg-zinc-900/40 text-zinc-500";
}

function Stat({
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

export default function VolumeSpikeTerminal() {
  const inFlight = useRef(false);
  const [date, setDate] = useState(defaultSessionDate);
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [threshold, setThreshold] = useState(2);
  const [lookback, setLookback] = useState(20);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [spikesOnly, setSpikesOnly] = useState(false);
  const [sector, setSector] = useState("all");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(
    async (force = false) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setLoading(true);
      try {
        const qs = new URLSearchParams({
          date,
          timeframe,
          threshold: String(threshold),
          lookback: String(lookback),
          refresh: force ? "1" : "0",
        });
        const response = await fetch(`/api/volume-spike?${qs}`, {
          cache: "no-store",
        });
        const payload = (await response.json()) as Payload;
        setData(payload);
      } catch (error) {
        setData({
          ok: false,
          scannedAt: new Date().toISOString(),
          sessionDate: date,
          timeframe,
          threshold,
          lookbackBars: lookback,
          provider: "kite",
          kiteConnected: false,
          universeSize: 0,
          rows: [],
          sectors: [],
          error: error instanceof Error ? error.message : "Scan failed",
        });
      } finally {
        inFlight.current = false;
        setLoading(false);
      }
    },
    [date, timeframe, threshold, lookback]
  );

  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => void refresh(false), 90_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, refresh]);

  const sectors = useMemo(
    () => [...new Set((data?.rows || []).map((row) => row.sector))].sort(),
    [data?.rows]
  );

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (data?.rows || []).filter((row) => {
      if (spikesOnly && !row.isSpike) return false;
      if (sector !== "all" && row.sector !== sector) return false;
      if (
        query &&
        !row.symbol.toLowerCase().includes(query) &&
        !row.name.toLowerCase().includes(query)
      )
        return false;
      return true;
    });
  }, [data?.rows, spikesOnly, sector, search]);

  const summary = data?.summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
            Volume Spike Terminal
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Top 10 Nifty stocks by index-weight rank · completed-bar volume
            versus same-time historical median · Kite NSE
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data?.kiteConnected === false && (
            <a
              href="/api/kite/login"
              className="rounded-md border border-amber-800/60 bg-amber-950/40 px-2.5 py-1.5 text-xs text-amber-300"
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
            Auto 90s
          </label>
          <button
            type="button"
            onClick={() => void refresh(true)}
            disabled={loading}
            className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm text-white hover:bg-emerald-600 disabled:opacity-40"
          >
            {loading ? "Scanning…" : "Scan now"}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-terminal-border bg-terminal-panel/40 p-3">
        <label className="font-mono text-[10px] uppercase text-zinc-500">
          Session
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="ml-2 rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
          />
        </label>

        <span className="font-mono text-[10px] uppercase text-zinc-500">
          TF
        </span>
        <div className="flex rounded border border-terminal-border p-0.5">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.id}
              type="button"
              onClick={() => setTimeframe(tf.id)}
              className={`rounded px-2 py-1 font-mono text-[11px] ${
                timeframe === tf.id
                  ? "bg-emerald-800/80 text-emerald-100"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {tf.label}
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
          Same-slot baseline
          <select
            value={lookback}
            onChange={(event) => setLookback(Number(event.target.value))}
            className="ml-2 rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
          >
            <option value={10}>10 sessions</option>
            <option value={20}>20 sessions</option>
            <option value={30}>30 sessions</option>
            <option value={50}>50 sessions</option>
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

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
        <Stat
          label="Scanned"
          value={`${summary?.scanned ?? 0}/${data?.universeSize ?? 0}`}
        />
        <Stat
          label="Spikes"
          value={String(summary?.spikes ?? 0)}
          color="text-amber-300"
        />
        <Stat
          label="Critical"
          value={String(summary?.critical ?? 0)}
          color="text-red-400"
        />
        <Stat
          label="Up spikes"
          value={String(summary?.upSpikes ?? 0)}
          color="text-emerald-400"
        />
        <Stat
          label="Down spikes"
          value={String(summary?.downSpikes ?? 0)}
          color="text-red-400"
        />
        <Stat
          label="Strongest"
          value={summary?.strongestSymbol || "—"}
          color="text-sky-300"
        />
        <Stat
          label="Peak ratio"
          value={`${(summary?.strongestRatio || 0).toFixed(2)}×`}
          color="text-violet-300"
        />
      </div>

      {data?.sectors?.length ? (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          {data.sectors.slice(0, 12).map((item) => (
            <button
              type="button"
              key={item.sector}
              onClick={() =>
                setSector((current) =>
                  current === item.sector ? "all" : item.sector
                )
              }
              className={`rounded border px-2.5 py-2 text-left ${
                sector === item.sector
                  ? "border-sky-600 bg-sky-950/30"
                  : "border-terminal-border bg-zinc-950/40 hover:border-zinc-700"
              }`}
            >
              <div className="truncate text-[10px] uppercase text-zinc-500">
                {item.sector}
              </div>
              <div className="mt-1 flex items-center justify-between font-mono text-xs">
                <span className="text-amber-300">{item.spikes} spikes</span>
                <span className="text-zinc-400">
                  {item.strongestRatio.toFixed(1)}×
                </span>
              </div>
            </button>
          ))}
        </div>
      ) : null}

      {data?.error && (
        <div className="rounded-md border border-red-900/50 bg-red-950/30 px-3 py-2 text-sm text-red-300">
          {data.error}
        </div>
      )}

      <section className="overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-terminal-border px-3 py-2">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-300">
              Constituent volume radar
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-zinc-600">
              {date} · {timeframe} · ratio uses same-time median from up to{" "}
              {lookback} prior sessions
              {data?.scannedAt
                ? ` · scanned ${new Date(data.scannedAt).toLocaleTimeString(
                    "en-IN",
                    { timeZone: "Asia/Kolkata" }
                  )}`
                : ""}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={sector}
              onChange={(event) => setSector(event.target.value)}
              className="rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
            >
              <option value="all">All sectors</option>
              {sectors.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search stock"
              className="w-32 rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300 placeholder:text-zinc-700"
            />
          </div>
        </div>

        <div className="max-h-[650px] overflow-auto">
          <table className="w-full min-w-[1120px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-zinc-950 text-[10px] uppercase tracking-wide text-zinc-500">
              <tr className="border-b border-terminal-border">
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">Stock</th>
                <th className="px-3 py-2">Sector</th>
                <th className="px-3 py-2 text-right">LTP</th>
                <th className="px-3 py-2 text-right">Day %</th>
                <th className="px-3 py-2 text-right">Bar %</th>
                <th className="px-3 py-2 text-right">Bar volume</th>
                <th className="px-3 py-2 text-right">Median</th>
                <th className="px-3 py-2 text-right">Vol ratio</th>
                <th className="px-3 py-2 text-right">Z-score</th>
                <th className="px-3 py-2 text-right">Day volume</th>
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
                    <div className="max-w-48 truncate text-[10px] text-zinc-600">
                      {row.name}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-zinc-500">{row.sector}</td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-200">
                    {row.ltp ? row.ltp.toLocaleString("en-IN") : "—"}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono ${changeColor(
                      row.priceChangePct
                    )}`}
                  >
                    {signed(row.priceChangePct)}%
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono ${changeColor(
                      row.candleChangePct
                    )}`}
                  >
                    {signed(row.candleChangePct)}%
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-300">
                    {compact(row.barVolume)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-500">
                    {compact(row.medianBarVolume)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono font-semibold ${
                      row.volumeRatio >= threshold
                        ? "text-amber-300"
                        : "text-zinc-400"
                    }`}
                  >
                    {row.dataOk ? `${row.volumeRatio.toFixed(2)}×` : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-violet-300">
                    {row.dataOk ? row.volumeZScore.toFixed(2) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-500">
                    {compact(row.cumulativeVolume)}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`inline-flex rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${severityStyle(
                        row.severity
                      )}`}
                    >
                      {row.isSpike
                        ? `${row.direction} ${row.severity}`
                        : row.severity}
                    </span>
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr>
                  <td
                    colSpan={12}
                    className="px-3 py-10 text-center text-zinc-600"
                  >
                    No constituent data matches these filters.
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
    </div>
  );
}
