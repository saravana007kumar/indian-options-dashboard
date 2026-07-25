"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Bar,
  BarChart,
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

type Meta = {
  symbols: string[];
  dtes: number[];
  times: string[];
  symbol: string;
  dte: number;
  time: string;
  lastN: number;
  threshold: number;
  live: number;
  totalRows: number;
  dateMin: string;
  dateMax: string;
};

type Metrics = {
  label: string;
  compare: number;
  mean: number;
  median: number;
  vsMedianPct: number;
  percentile: number;
  verdict: string;
};

type SeriesPoint = {
  date: string;
  premium: number;
  vix: number | null;
  spot: number | null;
  strike: number | null;
};

type Payload = {
  ok: boolean;
  error: string | null;
  meta: Meta | null;
  metrics: Metrics | null;
  series: SeriesPoint[];
  byTime: { time: string; mean: number }[];
  table: Array<{
    date: string;
    time: string;
    dte: number;
    premium: number;
    spot: number | null;
    strike: number | null;
    vix: number | null;
    vs_median_pct: number;
    verdict: string;
  }>;
};

function Stat({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="min-w-[110px] flex-1 border-r border-terminal-border px-3 py-2 last:border-r-0">
      <p className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`font-mono text-sm font-semibold ${accent || "text-zinc-100"}`}>{value}</p>
    </div>
  );
}

function verdictColor(v: string) {
  if (v === "HIGH") return "text-rose-400";
  if (v === "LOW") return "text-emerald-400";
  return "text-amber-300";
}

export function HourlyStraddleHistory() {
  const [symbol, setSymbol] = useState("NIFTY");
  const [dte, setDte] = useState(1);
  const [time, setTime] = useState("09:30");
  const [lastN, setLastN] = useState(20);
  const [thresholdPct, setThresholdPct] = useState(10);
  const [live, setLive] = useState(0);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({
        symbol,
        dte: String(dte),
        time,
        lastN: String(lastN),
        threshold: String(thresholdPct / 100),
        live: String(live),
      });
      const res = await fetch(`/api/hourly-straddle?${q}`, { cache: "no-store" });
      const json = (await res.json()) as Payload;
      setData(json);
      if (json.meta) {
        if (!json.meta.symbols.includes(symbol) && json.meta.symbols[0]) {
          setSymbol(json.meta.symbols[0]);
        }
      }
    } catch (e) {
      setData({
        ok: false,
        error: e instanceof Error ? e.message : "Failed to load",
        meta: null,
        metrics: null,
        series: [],
        byTime: [],
        table: [],
      });
    } finally {
      setLoading(false);
    }
  }, [symbol, dte, time, lastN, thresholdPct, live]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const chartData = useMemo(
    () =>
      (data?.series || []).map((r) => ({
        date: r.date,
        premium: r.premium,
        vix: r.vix,
      })),
    [data]
  );

  const meta = data?.meta;
  const metrics = data?.metrics;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-zinc-100">Hourly Straddle History</h2>
        <p className="text-sm text-zinc-500">
          Merged from straddle-compare · ATM weekly · premium vs India VIX · HIGH/LOW vs median
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <label className="text-xs text-zinc-400">
            Symbol
            <select
              className="mt-1 block rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
            >
              {(meta?.symbols || ["NIFTY", "SENSEX"]).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-zinc-400">
            DTE
            <select
              className="mt-1 block rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
              value={dte}
              onChange={(e) => setDte(Number(e.target.value))}
            >
              {(meta?.dtes || [0, 1, 2, 3, 4, 5]).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-zinc-400">
            Time
            <select
              className="mt-1 block rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            >
              {(meta?.times || ["09:30"]).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-zinc-400">
            Last N weeks
            <input
              type="range"
              min={5}
              max={52}
              value={lastN}
              onChange={(e) => setLastN(Number(e.target.value))}
              className="mt-1 block w-36"
            />
            <span className="font-mono text-zinc-200">{lastN}</span>
          </label>
          <label className="text-xs text-zinc-400">
            HIGH/LOW ±%
            <input
              type="range"
              min={5}
              max={25}
              value={thresholdPct}
              onChange={(e) => setThresholdPct(Number(e.target.value))}
              className="mt-1 block w-36"
            />
            <span className="font-mono text-zinc-200">{thresholdPct}%</span>
          </label>
          <label className="text-xs text-zinc-400">
            Live premium
            <input
              type="number"
              min={0}
              step={1}
              value={live || ""}
              placeholder="optional"
              onChange={(e) => setLive(Number(e.target.value) || 0)}
              className="mt-1 block w-28 rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100"
            />
          </label>
          {meta && (
            <p className="ml-auto text-xs text-zinc-500">
              {meta.totalRows.toLocaleString()} rows · {meta.dateMin} → {meta.dateMax}
              {loading ? " · loading…" : ""}
            </p>
          )}
        </CardContent>
      </Card>

      {!data?.ok && (
        <Card>
          <CardContent className="p-4 text-sm text-rose-300">
            {data?.error || "No data"}
          </CardContent>
        </Card>
      )}

      {metrics && (
        <Card>
          <CardContent className="flex flex-wrap p-0">
            <Stat
              label={`${meta?.symbol} DTE${meta?.dte} ${metrics.label}`}
              value={metrics.compare.toFixed(1)}
            />
            <Stat label="Mean" value={metrics.mean.toFixed(1)} />
            <Stat label="Median" value={metrics.median.toFixed(1)} />
            <Stat
              label="vs median"
              value={`${metrics.vsMedianPct >= 0 ? "+" : ""}${metrics.vsMedianPct.toFixed(1)}%`}
            />
            <Stat label="Percentile" value={`${metrics.percentile.toFixed(0)}th`} />
            <Stat
              label="Verdict"
              value={metrics.verdict}
              accent={verdictColor(metrics.verdict)}
            />
          </CardContent>
        </Card>
      )}

      {chartData.length > 0 && metrics && (
        <Card>
          <CardHeader>
            <CardTitle>
              Last {chartData.length} weeks · {meta?.symbol} DTE{meta?.dte} @ {meta?.time}{" "}
              (premium vs VIX)
            </CardTitle>
          </CardHeader>
          <CardContent className="h-[420px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 10, right: 40, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis dataKey="date" tick={{ fill: "#a1a1aa", fontSize: 11 }} />
                <YAxis
                  yAxisId="premium"
                  tick={{ fill: "#a1a1aa", fontSize: 11 }}
                  label={{ value: "Premium", angle: -90, position: "insideLeft", fill: "#71717a" }}
                />
                <YAxis
                  yAxisId="vix"
                  orientation="right"
                  tick={{ fill: "#e67e22", fontSize: 11 }}
                  label={{ value: "VIX", angle: 90, position: "insideRight", fill: "#e67e22" }}
                />
                <Tooltip
                  contentStyle={{
                    background: "#18181b",
                    border: "1px solid #3f3f46",
                    borderRadius: 8,
                  }}
                />
                <Legend />
                <ReferenceLine
                  yAxisId="premium"
                  y={metrics.median}
                  stroke="#067647"
                  strokeDasharray="6 4"
                  label={{ value: "median", fill: "#067647", fontSize: 11 }}
                />
                <ReferenceLine
                  yAxisId="premium"
                  y={metrics.mean}
                  stroke="#2874a6"
                  strokeDasharray="2 4"
                  label={{ value: "mean", fill: "#2874a6", fontSize: 11 }}
                />
                {live > 0 && (
                  <ReferenceLine
                    yAxisId="premium"
                    y={live}
                    stroke="#b42318"
                    label={{ value: "live", fill: "#b42318", fontSize: 11 }}
                  />
                )}
                <Line
                  yAxisId="premium"
                  type="monotone"
                  dataKey="premium"
                  name="Straddle premium"
                  stroke="#5dade2"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
                <Line
                  yAxisId="vix"
                  type="monotone"
                  dataKey="vix"
                  name="India VIX"
                  stroke="#e67e22"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
              </ComposedChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {(data?.byTime?.length || 0) > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              {meta?.symbol} DTE{meta?.dte} — average premium by time of day
            </CardTitle>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data!.byTime}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis dataKey="time" tick={{ fill: "#a1a1aa", fontSize: 11 }} />
                <YAxis tick={{ fill: "#a1a1aa", fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    background: "#18181b",
                    border: "1px solid #3f3f46",
                    borderRadius: 8,
                  }}
                />
                <Bar dataKey="mean" name="Mean premium" fill="#5dade2" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {(data?.table?.length || 0) > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Last {data!.table.length} samples</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="text-xs uppercase text-zinc-500">
                <tr className="border-b border-terminal-border">
                  <th className="px-2 py-2">Date</th>
                  <th className="px-2 py-2">Time</th>
                  <th className="px-2 py-2">DTE</th>
                  <th className="px-2 py-2">Premium</th>
                  <th className="px-2 py-2">Spot</th>
                  <th className="px-2 py-2">Strike</th>
                  <th className="px-2 py-2">VIX</th>
                  <th className="px-2 py-2">vs med%</th>
                  <th className="px-2 py-2">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {data!.table.map((r) => (
                  <tr key={`${r.date}-${r.time}`} className="border-b border-zinc-800/80">
                    <td className="px-2 py-1.5 font-mono text-zinc-200">{r.date}</td>
                    <td className="px-2 py-1.5 font-mono text-zinc-400">{r.time}</td>
                    <td className="px-2 py-1.5 font-mono">{r.dte}</td>
                    <td className="px-2 py-1.5 font-mono text-sky-300">{r.premium}</td>
                    <td className="px-2 py-1.5 font-mono text-zinc-400">
                      {r.spot != null ? r.spot.toFixed(0) : "—"}
                    </td>
                    <td className="px-2 py-1.5 font-mono text-zinc-400">
                      {r.strike != null ? r.strike : "—"}
                    </td>
                    <td className="px-2 py-1.5 font-mono text-orange-300">
                      {r.vix != null ? r.vix.toFixed(2) : "—"}
                    </td>
                    <td className="px-2 py-1.5 font-mono">
                      {r.vs_median_pct >= 0 ? "+" : ""}
                      {r.vs_median_pct}
                    </td>
                    <td className={`px-2 py-1.5 font-semibold ${verdictColor(r.verdict)}`}>
                      {r.verdict}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
