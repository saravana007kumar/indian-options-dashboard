"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type Timeframe = 1 | 3 | 5 | 15;
type StrikeRange = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | "all";

const STRIKE_RANGE_OPTIONS: { value: StrikeRange; label: string }[] = [
  { value: "all", label: "All" },
  ...([1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const).map((value) => ({
    value,
    label: `±${value}`,
  })),
];
type VegaPoint = {
  ts: number;
  time: string;
  spot: number;
  future: number;
  atmStrike: number;
  callVega: number;
  putVega: number;
  vegaGap: number;
  callIv: number | null;
  putIv: number | null;
  callContracts: number;
  putContracts: number;
  bias: "put-leading" | "call-leading" | "balanced";
};

type VegaChainLeg = {
  premium: number;
  iv: number | null;
  vega: number | null;
  oi: number;
  volume: number;
};

type VegaChainRow = {
  strike: number;
  call: VegaChainLeg | null;
  put: VegaChainLeg | null;
  callMinusPutVega: number;
  totalVega: number;
  isAtm: boolean;
};

type Payload = {
  ok: boolean;
  kiteConnected: boolean;
  date: string;
  expiry: string;
  availableExpiries: string[];
  timeframe: Timeframe;
  strikeRange: StrikeRange;
  atmMode: "auto" | "fixed";
  fixedStrike: number | null;
  points: VegaPoint[];
  latest: VegaPoint | null;
  chain: VegaChainRow[];
  chainSummary: {
    strikes: number;
    callVega: number;
    putVega: number;
    vegaGap: number;
    callOi: number;
    putOi: number;
  } | null;
  note: string;
  error?: string;
};

function todayIST(): string {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
}

function priorSession(): string {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  while (date.getDay() === 0 || date.getDay() === 6) {
    date.setDate(date.getDate() - 1);
  }
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function biasColor(bias?: VegaPoint["bias"]) {
  if (bias === "put-leading") return "text-emerald-400";
  if (bias === "call-leading") return "text-rose-400";
  return "text-zinc-300";
}

function compact(value: number): string {
  if (!Number.isFinite(value) || value === 0) return "—";
  if (Math.abs(value) >= 10_000_000)
    return `${(value / 10_000_000).toFixed(2)}Cr`;
  if (Math.abs(value) >= 100_000)
    return `${(value / 100_000).toFixed(2)}L`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(0);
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
    <div className="rounded-lg border border-terminal-border bg-terminal-panel/50 px-3 py-2">
      <div className="text-[9px] uppercase tracking-wide text-zinc-600">
        {label}
      </div>
      <div className={`mt-0.5 font-mono text-base font-semibold ${color}`}>
        {value}
      </div>
    </div>
  );
}

export default function VegaAnalysisTerminal() {
  const inFlight = useRef(false);
  const [mode, setMode] = useState<"live" | "historical">("live");
  const [date, setDate] = useState(priorSession);
  const [expiry, setExpiry] = useState("");
  const [timeframe, setTimeframe] = useState<Timeframe>(1);
  const [strikeRange, setStrikeRange] = useState<StrikeRange>(4);
  const [atmMode, setAtmMode] = useState<"auto" | "fixed">("auto");
  const [fixedStrike, setFixedStrike] = useState("");
  const [showTable, setShowTable] = useState(true);
  const [chainSearch, setChainSearch] = useState("");
  const [chainSide, setChainSide] = useState<"all" | "call" | "put">("all");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const selectedDate = mode === "live" ? todayIST() : date;

  const load = useCallback(
    async (force = false) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          date: selectedDate,
          timeframe: String(timeframe),
          strikeRange: String(strikeRange),
          atmMode,
        });
        if (expiry) qs.set("expiry", expiry);
        if (atmMode === "fixed" && Number(fixedStrike) > 0) {
          qs.set("fixedStrike", fixedStrike);
        }
        if (force) qs.set("force", "1");
        const response = await fetch(`/api/vega-analysis?${qs}`, {
          cache: "no-store",
        });
        const payload = (await response.json()) as Payload;
        if (!response.ok && payload.kiteConnected !== false) {
          throw new Error(payload.error || "Vega analysis failed");
        }
        setData(payload);
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Vega analysis failed"
        );
      } finally {
        inFlight.current = false;
        setLoading(false);
      }
    },
    [
      selectedDate,
      timeframe,
      strikeRange,
      atmMode,
      fixedStrike,
      expiry,
    ]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (mode !== "live") return;
    const timer = window.setInterval(() => void load(true), 60_000);
    return () => window.clearInterval(timer);
  }, [mode, load]);

  const points = useMemo(
    () =>
      (data?.points || []).map((point) => ({
        ...point,
        future: Number((point.future ?? point.spot).toFixed(1)),
        callVega: Number(point.callVega.toFixed(2)),
        putVega: Number(point.putVega.toFixed(2)),
        vegaGap: Number(point.vegaGap.toFixed(2)),
      })),
    [data?.points]
  );
  const latest = data?.latest;
  const chainRows = useMemo(() => {
    const strikeQuery = Number(chainSearch);
    return (data?.chain || []).filter((row) => {
      if (chainSearch && Number.isFinite(strikeQuery) && row.strike !== strikeQuery)
        return false;
      if (chainSide === "call" && (row.call?.vega || 0) <= (row.put?.vega || 0))
        return false;
      if (chainSide === "put" && (row.put?.vega || 0) <= (row.call?.vega || 0))
        return false;
      return true;
    });
  }, [data?.chain, chainSearch, chainSide]);
  const vegaDomain = useMemo(() => {
    if (!points.length) return [-1, 1] as [number, number];
    const values = points.flatMap((point) => [
      point.callVega,
      point.putVega,
      point.vegaGap,
    ]);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const pad = Math.max(1, (max - min) * 0.12);
    return [Math.floor(min - pad), Math.ceil(max + pad)] as [number, number];
  }, [points]);
  const futureDomain = useMemo((): [number, number] | ["auto", "auto"] => {
    if (!points.length) return ["auto", "auto"];
    const values = points.map((point) => point.future);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const pad = Math.max(20, (max - min) * 0.08);
    return [Math.floor(min - pad), Math.ceil(max + pad)];
  }, [points]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
            NIFTY Vega Analysis
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Total Call Vega vs Put Vega across ATM window · first tick = 0 ·
            futures overlay
          </p>
        </div>
        <div className="flex items-center gap-2">
          {data?.kiteConnected === false && (
            <a
              href="/api/kite/login"
              className="rounded border border-amber-800 bg-amber-950/30 px-3 py-1.5 text-xs text-amber-300"
            >
              Login Zerodha
            </a>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void load(true)}
            className="rounded bg-sky-700 px-3 py-1.5 text-sm text-white hover:bg-sky-600 disabled:opacity-40"
          >
            {loading ? "Calculating…" : "Refresh"}
          </button>
        </div>
      </div>

      <section className="rounded-lg border border-terminal-border bg-[#0c0e12] p-3">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <div className="mb-1 text-[9px] uppercase text-zinc-600">Mode</div>
            <div className="flex rounded border border-terminal-border p-0.5">
              {(["live", "historical"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setMode(value);
                    setExpiry("");
                    setData(null);
                  }}
                  className={`rounded px-3 py-1.5 text-xs capitalize ${
                    mode === value
                      ? "bg-sky-800 text-sky-100"
                      : "text-zinc-500 hover:text-zinc-300"
                  }`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          {mode === "historical" && (
            <label className="text-[9px] uppercase text-zinc-600">
              Session
              <input
                type="date"
                value={date}
                max={todayIST()}
                onChange={(event) => {
                  setDate(event.target.value);
                  setExpiry("");
                  setData(null);
                }}
                className="mt-1 block rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
              />
            </label>
          )}

          <label className="text-[9px] uppercase text-zinc-600">
            Expiry
            <select
              value={expiry}
              onChange={(event) => setExpiry(event.target.value)}
              className="mt-1 block min-w-36 rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
            >
              {!expiry && <option value="">Auto weekly</option>}
              {(data?.availableExpiries || []).map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>

          <div>
            <div className="mb-1 text-[9px] uppercase text-zinc-600">
              Timeframe
            </div>
            <div className="flex rounded border border-terminal-border p-0.5">
              {([1, 3, 5, 15] as Timeframe[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTimeframe(value)}
                  className={`rounded px-2 py-1.5 font-mono text-[11px] ${
                    timeframe === value
                      ? "bg-emerald-800 text-emerald-100"
                      : "text-zinc-500"
                  }`}
                >
                  {value}m
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[9px] uppercase text-zinc-600">
              Strikes
            </div>
            <div className="flex max-w-xl flex-wrap rounded border border-terminal-border p-0.5">
              {STRIKE_RANGE_OPTIONS.map(({ value, label }) => (
                <button
                  key={String(value)}
                  type="button"
                  onClick={() => setStrikeRange(value)}
                  className={`rounded px-2 py-1.5 font-mono text-[11px] ${
                    strikeRange === value
                      ? "bg-violet-800 text-violet-100"
                      : "text-zinc-500"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[9px] uppercase text-zinc-600">ATM</div>
            <div className="flex rounded border border-terminal-border p-0.5">
              {(["auto", "fixed"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setAtmMode(value)}
                  className={`rounded px-2 py-1.5 text-[11px] capitalize ${
                    atmMode === value
                      ? "bg-zinc-700 text-zinc-100"
                      : "text-zinc-500"
                  }`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          {atmMode === "fixed" && (
            <input
              type="number"
              step={50}
              value={fixedStrike}
              onChange={(event) => setFixedStrike(event.target.value)}
              placeholder="e.g. 24500"
              className="w-28 rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
            />
          )}

          <label className="ml-auto flex items-center gap-1.5 pb-1 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={showTable}
              onChange={(event) => setShowTable(event.target.checked)}
              className="accent-sky-500"
            />
            Chart + Table
          </label>
        </div>
      </section>

      {error && (
        <div className="rounded border border-red-900/60 bg-red-950/20 px-3 py-2 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <Stat
          label="Future"
          value={
            latest
              ? Number(latest.future ?? latest.spot).toFixed(1)
              : "—"
          }
        />
        <Stat
          label="Δ Call Vega"
          value={
            latest
              ? `${latest.callVega >= 0 ? "+" : ""}${latest.callVega.toFixed(2)}`
              : "—"
          }
          color="text-rose-400"
        />
        <Stat
          label="Δ Put Vega"
          value={
            latest
              ? `${latest.putVega >= 0 ? "+" : ""}${latest.putVega.toFixed(2)}`
              : "—"
          }
          color="text-emerald-400"
        />
        <Stat
          label="Put − Call"
          value={
            latest
              ? `${latest.vegaGap >= 0 ? "+" : ""}${latest.vegaGap.toFixed(2)}`
              : "—"
          }
          color={
            latest && latest.vegaGap >= 0 ? "text-emerald-300" : "text-rose-300"
          }
        />
        <Stat
          label="Call IV avg"
          value={latest?.callIv != null ? `${latest.callIv.toFixed(2)}%` : "—"}
          color="text-rose-300"
        />
        <Stat
          label="Put IV avg"
          value={latest?.putIv != null ? `${latest.putIv.toFixed(2)}%` : "—"}
          color="text-emerald-300"
        />
        <Stat label="ATM strike" value={String(latest?.atmStrike || "—")} />
        <Stat
          label="Vega bias"
          value={latest?.bias.replace("-", " ") || "—"}
          color={biasColor(latest?.bias)}
        />
      </div>

      <section className="overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-terminal-border px-3 py-2">
          <div>
            <div className="font-mono text-[11px] uppercase text-zinc-300">
              Total Call Vega vs Put Vega · first tick = 0
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-zinc-600">
              {selectedDate} · expiry {data?.expiry || "—"} ·{" "}
              {strikeRange === "all"
                ? "all listed strikes"
                : `ATM ±${strikeRange} rolling`}{" "}
              · {timeframe}m · sum of leg vegas · rebased
              {mode === "live" ? " · auto refresh 60s" : ""}
            </div>
          </div>
          <div className="flex items-center gap-4 text-[10px]">
            <span className="text-zinc-400">- - Future</span>
            <span className="text-rose-400">● Call Vega</span>
            <span className="text-emerald-400">● Put Vega</span>
            <span className="text-violet-400">● Put−Call</span>
          </div>
        </div>

        <div className="h-[430px] p-3">
          {loading && !points.length ? (
            <div className="flex h-full items-center justify-center text-sm text-zinc-500">
              Loading spot and option candles, solving IV and vega…
            </div>
          ) : !points.length ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-zinc-500">
              No option-vega points are available. For historical dates, Kite
              can reconstruct only contracts that are still present in the
              current instrument master.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={points}
                margin={{ top: 10, right: 18, left: 8, bottom: 5 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="#242833"
                  vertical={false}
                />
                <XAxis
                  dataKey="time"
                  tick={{ fill: "#71717a", fontSize: 10 }}
                  tickLine={false}
                  axisLine={{ stroke: "#27272a" }}
                  minTickGap={40}
                />
                <YAxis
                  yAxisId="future"
                  orientation="left"
                  domain={futureDomain}
                  tick={{ fill: "#71717a", fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                  width={54}
                  tickFormatter={(value: number) =>
                    Number(value).toLocaleString("en-IN", {
                      maximumFractionDigits: 0,
                    })
                  }
                />
                <YAxis
                  yAxisId="vega"
                  orientation="right"
                  domain={vegaDomain}
                  tick={{ fill: "#71717a", fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                  width={42}
                />
                <Tooltip
                  contentStyle={{
                    background: "#09090b",
                    border: "1px solid #27272a",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  labelStyle={{ color: "#a1a1aa" }}
                  formatter={(value: number, name: string) => {
                    if (name === "future") {
                      return [Number(value).toFixed(1), "Future"];
                    }
                    if (name === "callVega") {
                      return [Number(value).toFixed(2), "Call Vega"];
                    }
                    if (name === "putVega") {
                      return [Number(value).toFixed(2), "Put Vega"];
                    }
                    return [Number(value).toFixed(2), "Put-Call Difference"];
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <ReferenceLine yAxisId="vega" y={0} stroke="#52525b" />
                <Area
                  yAxisId="vega"
                  type="monotone"
                  dataKey="callVega"
                  name="Call Vega"
                  stroke="#ef4444"
                  fill="#ef4444"
                  fillOpacity={0.18}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                />
                <Area
                  yAxisId="vega"
                  type="monotone"
                  dataKey="putVega"
                  name="Put Vega"
                  stroke="#22c55e"
                  fill="#22c55e"
                  fillOpacity={0.18}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="vega"
                  type="monotone"
                  dataKey="vegaGap"
                  name="Put-Call Difference"
                  stroke="#a78bfa"
                  strokeWidth={1.2}
                  strokeOpacity={0.55}
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="future"
                  type="monotone"
                  dataKey="future"
                  name="Future"
                  stroke="#71717a"
                  strokeWidth={1.6}
                  strokeDasharray="5 4"
                  dot={false}
                  activeDot={{ r: 3 }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-terminal-border px-3 py-2">
          <div>
            <div className="font-mono text-[11px] uppercase text-zinc-300">
              Full NIFTY Vega Option Chain · All Listed Strikes
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-zinc-600">
              {data?.expiry || "—"} · current quote snapshot · absolute vega = S·N'(d1)·√T
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={chainSide}
              onChange={(event) =>
                setChainSide(event.target.value as "all" | "call" | "put")
              }
              className="rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
            >
              <option value="all">All strikes</option>
              <option value="call">Call Vega leading</option>
              <option value="put">Put Vega leading</option>
            </select>
            <input
              value={chainSearch}
              onChange={(event) => setChainSearch(event.target.value)}
              inputMode="numeric"
              placeholder="Exact strike"
              className="w-28 rounded border border-terminal-border bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
            />
          </div>
        </div>

        {data?.chainSummary && (
          <div className="grid grid-cols-2 gap-px border-b border-terminal-border bg-terminal-border md:grid-cols-6">
            {[
              ["Listed strikes", String(data.chainSummary.strikes), "text-zinc-200"],
              ["All Call Vega", data.chainSummary.callVega.toFixed(3), "text-rose-400"],
              ["All Put Vega", data.chainSummary.putVega.toFixed(3), "text-emerald-400"],
              [
                "PE − CE Vega",
                `${data.chainSummary.vegaGap >= 0 ? "+" : ""}${data.chainSummary.vegaGap.toFixed(3)}`,
                data.chainSummary.vegaGap >= 0 ? "text-emerald-300" : "text-rose-300",
              ],
              ["Total Call OI", compact(data.chainSummary.callOi), "text-rose-300"],
              ["Total Put OI", compact(data.chainSummary.putOi), "text-emerald-300"],
            ].map(([label, value, color]) => (
              <div key={label} className="bg-[#0c0e12] px-3 py-2">
                <div className="text-[9px] uppercase text-zinc-600">{label}</div>
                <div className={`font-mono text-sm font-semibold ${color}`}>
                  {value}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="max-h-[650px] overflow-auto">
          <table className="w-full min-w-[1240px] border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-zinc-950 text-[10px] uppercase text-zinc-500">
              <tr className="border-b border-terminal-border">
                <th className="px-3 py-2 text-right text-rose-500">CE OI</th>
                <th className="px-3 py-2 text-right text-rose-500">CE Volume</th>
                <th className="px-3 py-2 text-right text-rose-500">CE Vega</th>
                <th className="px-3 py-2 text-right text-rose-500">CE IV</th>
                <th className="px-3 py-2 text-right text-rose-500">CE Premium</th>
                <th className="px-3 py-2 text-center text-amber-400">Strike</th>
                <th className="px-3 py-2 text-right text-emerald-500">PE Premium</th>
                <th className="px-3 py-2 text-right text-emerald-500">PE IV</th>
                <th className="px-3 py-2 text-right text-emerald-500">PE Vega</th>
                <th className="px-3 py-2 text-right text-emerald-500">PE Volume</th>
                <th className="px-3 py-2 text-right text-emerald-500">PE OI</th>
                <th className="px-3 py-2 text-right">CE−PE Vega</th>
              </tr>
            </thead>
            <tbody>
              {chainRows.map((row) => (
                <tr
                  key={row.strike}
                  className={`border-b border-zinc-800/70 hover:bg-zinc-900/50 ${
                    row.isAtm ? "bg-amber-950/20" : ""
                  }`}
                >
                  <td className="px-3 py-2 text-right font-mono text-zinc-400">
                    {compact(row.call?.oi || 0)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-500">
                    {compact(row.call?.volume || 0)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-rose-400">
                    {row.call?.vega != null ? row.call.vega.toFixed(3) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-rose-300">
                    {row.call?.iv != null ? `${row.call.iv.toFixed(2)}%` : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-300">
                    {row.call?.premium.toFixed(2) || "—"}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <span
                      className={`inline-flex min-w-20 justify-center rounded border px-2 py-1 font-mono font-semibold ${
                        row.isAtm
                          ? "border-amber-600 bg-amber-950/40 text-amber-300"
                          : "border-zinc-800 text-zinc-200"
                      }`}
                    >
                      {row.strike}
                      {row.isAtm ? " ATM" : ""}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-300">
                    {row.put?.premium.toFixed(2) || "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-emerald-300">
                    {row.put?.iv != null ? `${row.put.iv.toFixed(2)}%` : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-400">
                    {row.put?.vega != null ? row.put.vega.toFixed(3) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-500">
                    {compact(row.put?.volume || 0)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-zinc-400">
                    {compact(row.put?.oi || 0)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono ${
                      row.callMinusPutVega >= 0
                        ? "text-rose-300"
                        : "text-emerald-300"
                    }`}
                  >
                    {row.callMinusPutVega >= 0 ? "+" : ""}
                    {row.callMinusPutVega.toFixed(3)}
                  </td>
                </tr>
              ))}
              {!chainRows.length && (
                <tr>
                  <td
                    colSpan={12}
                    className="px-3 py-10 text-center text-zinc-600"
                  >
                    {mode === "historical"
                      ? "The full chain is a live quote snapshot. Switch to Live mode to view every listed strike."
                      : "No full-chain quotes are available for this expiry."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {showTable && (
        <section className="overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
          <div className="border-b border-terminal-border px-3 py-2 font-mono text-[11px] uppercase text-zinc-300">
            Vega session data
          </div>
          <div className="max-h-[520px] overflow-auto">
            <table className="w-full min-w-[980px] border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-zinc-950 text-left text-[10px] uppercase text-zinc-500">
                <tr className="border-b border-terminal-border">
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2 text-right">Future</th>
                  <th className="px-3 py-2 text-right">ATM</th>
                  <th className="px-3 py-2 text-right text-rose-400">
                    Call Vega
                  </th>
                  <th className="px-3 py-2 text-right text-emerald-400">
                    Put Vega
                  </th>
                  <th className="px-3 py-2 text-right">Put−Call</th>
                  <th className="px-3 py-2 text-right">Call IV</th>
                  <th className="px-3 py-2 text-right">Put IV</th>
                  <th className="px-3 py-2 text-right">CE/PE legs</th>
                  <th className="px-3 py-2">Bias</th>
                </tr>
              </thead>
              <tbody>
                {points.map((point) => (
                  <tr
                    key={point.ts}
                    className="border-b border-zinc-800/70 hover:bg-zinc-900/50"
                  >
                    <td className="px-3 py-2 font-mono text-zinc-300">
                      {point.time}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-zinc-200">
                      {Number(point.future ?? point.spot).toFixed(1)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-amber-300">
                      {point.atmStrike}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-rose-400">
                      {point.callVega >= 0 ? "+" : ""}
                      {point.callVega.toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-emerald-400">
                      {point.putVega >= 0 ? "+" : ""}
                      {point.putVega.toFixed(2)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono ${
                        point.vegaGap >= 0 ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {point.vegaGap >= 0 ? "+" : ""}
                      {point.vegaGap.toFixed(3)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-zinc-400">
                      {point.callIv != null ? `${point.callIv.toFixed(2)}%` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-zinc-400">
                      {point.putIv != null ? `${point.putIv.toFixed(2)}%` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-zinc-600">
                      {point.callContracts}/{point.putContracts}
                    </td>
                    <td
                      className={`px-3 py-2 text-[10px] uppercase ${biasColor(
                        point.bias
                      )}`}
                    >
                      {point.bias.replace("-", " ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data?.note && (
            <div className="border-t border-terminal-border px-3 py-2 font-mono text-[10px] text-zinc-600">
              {data.note}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
