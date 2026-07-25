"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CandlestickShape, ChartTypeToggle } from "@/components/charts/Candlestick";
import { spotCandlesFromSnapshots, type ChartIntervalMin } from "@/lib/oi-aggregate";
import { formatNum } from "@/lib/utils";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type StraddleLatest = {
  timestamp: string;
  spot: number;
  strike: number;
  cePrice: number;
  pePrice: number;
  straddlePrice: number;
  syntheticFuture: number;
  daysToExpiry: number;
  source: string;
};

type StraddleData = {
  points: Array<{
    timestamp: string;
    spot: number;
    strike: number;
    cePrice: number;
    pePrice: number;
    straddlePrice: number;
    syntheticFuture: number;
  }>;
  latest: StraddleLatest | null;
  expiry: string;
  count: number;
};

type AnalogDay = {
  date: string;
  dte: number;
  time: string;
  premiumThen: number;
  distance: number;
  eodPremium: number | null;
  eodChange: number | null;
  eodChangePct: number | null;
  spot: number | null;
  vix: number | null;
};

type EodProjection = {
  ok: boolean;
  error?: string;
  symbol: string;
  currentPremium: number;
  currentTime: string;
  timeBucket: string;
  dte: number;
  analogsUsed: number;
  projectedEodMedian: number | null;
  projectedEodMean: number | null;
  projectedEodP25: number | null;
  projectedEodP75: number | null;
  expectedChange: number | null;
  expectedChangePct: number | null;
  settleBias: "Higher" | "Lower" | "Flat" | "N/A";
  hitRateHigher: number | null;
  hitRateLower: number | null;
  analogs: AnalogDay[];
};

function formatChartTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="min-w-[100px] flex-1 border-r border-terminal-border px-3 py-2 last:border-r-0">
      <p className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`font-mono text-sm font-semibold ${accent || "text-zinc-100"}`}>{value}</p>
    </div>
  );
}

function biasClass(b: string) {
  if (b === "Higher") return "text-emerald-400";
  if (b === "Lower") return "text-rose-400";
  return "text-zinc-300";
}

export function StraddleChart({
  date,
  expiry,
  isToday,
  symbol = "NIFTY",
}: {
  date: string;
  expiry: string;
  isToday: boolean;
  symbol?: string;
}) {
  const [data, setData] = useState<StraddleData | null>(null);
  const [loading, setLoading] = useState(true);
  const [projection, setProjection] = useState<EodProjection | null>(null);
  const [manualPremium, setManualPremium] = useState("");
  const [chartType, setChartType] = useState<"line" | "candle">("line");
  const [intervalMin, setIntervalMin] = useState<ChartIntervalMin>(5);

  const refresh = useCallback(async () => {
    if (!expiry) return;
    try {
      const q = new URLSearchParams({ date, expiry, symbol });
      if (isToday) q.set("collect", "1");
      const res = await fetch(`/api/straddle?${q}`, { cache: "no-store" });
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [date, expiry, isToday, symbol]);

  const loadProjection = useCallback(async (premium: number, dte: number) => {
    if (!premium || premium <= 0) {
      setProjection(null);
      return;
    }
    const q = new URLSearchParams({
      premium: String(premium),
      dte: String(dte),
      symbol,
      nearestN: "20",
    });
    const res = await fetch(`/api/straddle-eod?${q}`, { cache: "no-store" });
    if (res.ok) setProjection(await res.json());
  }, [symbol]);

  useEffect(() => {
    setLoading(true);
    void refresh();
    if (!isToday) return;
    const id = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(id);
  }, [refresh, isToday]);

  useEffect(() => {
    const latest =
      data?.latest && data.latest.cePrice > 0 && data.latest.pePrice > 0 ? data.latest : null;
    if (latest) {
      void loadProjection(latest.straddlePrice, latest.daysToExpiry);
      return;
    }
    const manual = Number(manualPremium);
    if (manual > 0) {
      void loadProjection(manual, 1);
    }
  }, [data, manualPremium, loadProjection]);

  const points = useMemo(
    () => (data?.points || []).filter((p) => p.cePrice > 0 && p.pePrice > 0),
    [data]
  );
  const latest = data?.latest && data.latest.cePrice > 0 && data.latest.pePrice > 0 ? data.latest : null;

  const lineData = useMemo(
    () =>
      points.map((p) => ({
        time: formatChartTime(p.timestamp),
        straddle: p.straddlePrice,
        strike: p.strike,
      })),
    [points]
  );

  const candleData = useMemo(() => {
    return spotCandlesFromSnapshots(
      points.map((p) => ({
        timestamp: p.timestamp,
        niftySpot: p.straddlePrice,
      })),
      intervalMin,
      formatChartTime
    ).map((c, i) => {
      const idx = Math.min(
        Math.floor(((i + 1) * points.length) / Math.max(1, Math.ceil(points.length / (intervalMin === 3 ? 1 : intervalMin === 5 ? 2 : 5)))) - 1,
        points.length - 1
      );
      return {
        ...c,
        straddle: c.close,
        strike: points[Math.max(0, idx)]?.strike,
      };
    });
  }, [points, intervalMin]);

  const chartData = chartType === "candle" ? candleData : lineData;
  const prices = points.map((p) => p.straddlePrice);
  const yMin = prices.length ? Math.floor(Math.min(...prices) - 2) : 0;
  const yMax = prices.length
    ? Math.ceil(
        Math.max(
          ...prices,
          projection?.projectedEodP75 ?? 0,
          projection?.projectedEodMedian ?? 0
        ) + 2
      )
    : 200;

  if (!expiry) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-2">
        <div>
          <CardTitle>Rolling ATM Straddle</CardTitle>
          <p className="text-xs text-zinc-500">
            {symbol} · Exp {expiry} · ATM strike rolls with spot
            {latest?.source === "kite"
              ? " · Zerodha"
              : latest?.source === "firstock"
                ? " · Firstock"
                : latest
                  ? " · Demo"
                  : ""}
            {isToday && " · auto 15s"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <ChartTypeToggle value={chartType} onChange={setChartType} />
          {chartType === "candle" && (
            <div className="flex rounded-md border border-terminal-border p-0.5">
              {([3, 5, 15] as ChartIntervalMin[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setIntervalMin(m)}
                  className={`rounded px-2 py-1 ${
                    intervalMin === m ? "bg-zinc-700 text-zinc-100" : "text-zinc-500"
                  }`}
                >
                  {m}m
                </button>
              ))}
            </div>
          )}
          <span className="rounded-md border border-terminal-border bg-zinc-900 px-2 py-1 text-zinc-400">
            Equity
          </span>
          <span className="rounded-md border border-blue-600/50 bg-blue-600/20 px-2 py-1 text-blue-300">
            {symbol}
          </span>
        </div>
      </CardHeader>
      <CardContent>
        {loading && !points.length ? (
          <p className="py-8 text-center text-sm text-zinc-500">Loading straddle data…</p>
        ) : !points.length ? (
          <div className="space-y-3 py-6 text-center">
            <p className="text-sm text-zinc-500">
              No live straddle yet. Click <strong>Collect Now</strong> during market hours — or enter
              current ATM premium to project EOD from history.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <input
                type="number"
                min={0}
                step={1}
                placeholder="Current ATM premium"
                value={manualPremium}
                onChange={(e) => setManualPremium(e.target.value)}
                className="w-44 rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm"
              />
              <button
                type="button"
                className="rounded-md bg-sky-600 px-3 py-1.5 text-sm text-white hover:bg-sky-500"
                onClick={() => void loadProjection(Number(manualPremium) || 0, 1)}
              >
                Project EOD
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="relative h-64 sm:h-80">
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="select-none text-5xl font-bold text-zinc-800/40">{symbol}</span>
              </div>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis
                    dataKey="time"
                    tick={{ fill: "#71717a", fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: "#1e293b" }}
                    interval="preserveStartEnd"
                    minTickGap={50}
                  />
                  <YAxis
                    domain={[yMin, yMax]}
                    tick={{ fill: "#71717a", fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    width={44}
                    label={{
                      value: "Straddle Price",
                      angle: -90,
                      position: "insideLeft",
                      fill: "#71717a",
                      fontSize: 10,
                      dx: 10,
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "#0f1623",
                      border: "1px solid #1e293b",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(v: number, name: string, props: { payload?: Record<string, number> }) => {
                      if (chartType === "candle" && props.payload) {
                        const p = props.payload;
                        if (name === "hl" || name === "close") {
                          return [
                            `O ${p.open?.toFixed(1)} H ${p.high?.toFixed(1)} L ${p.low?.toFixed(1)} C ${p.close?.toFixed(1)}`,
                            "Candle",
                          ];
                        }
                      }
                      return [
                        `${Number(v).toFixed(2)} (ATM ${props.payload?.strike ?? "—"})`,
                        "Straddle",
                      ];
                    }}
                  />
                  {prices.length > 1 && (
                    <ReferenceLine
                      y={prices[0]}
                      stroke="#eab308"
                      strokeDasharray="4 4"
                      strokeOpacity={0.5}
                    />
                  )}
                  {projection?.projectedEodMedian != null && (
                    <ReferenceLine
                      y={projection.projectedEodMedian}
                      stroke="#a78bfa"
                      strokeDasharray="6 3"
                      label={{
                        value: "EOD proj",
                        fill: "#a78bfa",
                        fontSize: 10,
                        position: "insideTopRight",
                      }}
                    />
                  )}
                  {chartType === "candle" ? (
                    <Bar
                      dataKey="hl"
                      isAnimationActive={false}
                      maxBarSize={14}
                      shape={<CandlestickShape />}
                    />
                  ) : (
                    <Line
                      type="monotone"
                      dataKey="straddle"
                      stroke="#22d3ee"
                      strokeWidth={2.5}
                      dot={false}
                      activeDot={{ r: 4, fill: "#22d3ee" }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-terminal-border pt-3 text-xs text-zinc-500">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-4 rounded-sm bg-cyan-400" /> Straddle Price
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-4 rounded-sm bg-violet-400" /> Hist EOD projection
              </span>
            </div>

            {latest && (
              <div className="mt-3 flex flex-wrap overflow-hidden rounded-lg border border-terminal-border bg-terminal-panel/60">
                <Stat label="Straddle Price" value={latest.straddlePrice.toFixed(1)} accent="text-cyan-400" />
                <Stat label={`${symbol} Spot`} value={formatNum(latest.spot)} />
                <Stat label="Synthetic Future" value={latest.syntheticFuture.toFixed(2)} />
                <Stat label="ATM Strike" value={String(latest.strike)} accent="text-yellow-400" />
                <Stat label={`${latest.strike} CE`} value={latest.cePrice.toFixed(2)} accent="text-blue-400" />
                <Stat label={`${latest.strike} PE`} value={latest.pePrice.toFixed(2)} accent="text-purple-400" />
                <Stat label="Days to Expiry" value={String(latest.daysToExpiry)} />
                <Stat
                  label="Last Updated"
                  value={new Date(latest.timestamp).toLocaleString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: true,
                    timeZone: "Asia/Kolkata",
                  })}
                />
              </div>
            )}
          </>
        )}

        {/* Historical nearest-price EOD projection */}
        {projection && (
          <div className="mt-4 space-y-3 rounded-lg border border-violet-500/30 bg-violet-500/5 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-violet-200">EOD projection from history</h4>
                <p className="text-xs text-zinc-500">
                  Nearest past ATM straddles at ~{projection.timeBucket} (DTE {projection.dte}) → their
                  15:25 close · {projection.analogsUsed} analogs
                </p>
              </div>
              {projection.ok && (
                <span className={`text-sm font-semibold ${biasClass(projection.settleBias)}`}>
                  Bias: {projection.settleBias}
                  {projection.expectedChangePct != null
                    ? ` (${projection.expectedChangePct >= 0 ? "+" : ""}${projection.expectedChangePct}%)`
                    : ""}
                </span>
              )}
            </div>

            {!projection.ok ? (
              <p className="text-sm text-rose-300">{projection.error}</p>
            ) : (
              <>
                <div className="flex flex-wrap overflow-hidden rounded-lg border border-terminal-border bg-terminal-panel/60">
                  <Stat
                    label="Now"
                    value={projection.currentPremium.toFixed(1)}
                    accent="text-cyan-400"
                  />
                  <Stat
                    label="EOD median"
                    value={projection.projectedEodMedian?.toFixed(1) ?? "—"}
                    accent="text-violet-300"
                  />
                  <Stat label="EOD mean" value={projection.projectedEodMean?.toFixed(1) ?? "—"} />
                  <Stat
                    label="P25–P75"
                    value={`${projection.projectedEodP25?.toFixed(0) ?? "—"}–${projection.projectedEodP75?.toFixed(0) ?? "—"}`}
                  />
                  <Stat
                    label="Expected Δ"
                    value={
                      projection.expectedChange != null
                        ? `${projection.expectedChange >= 0 ? "+" : ""}${projection.expectedChange.toFixed(1)}`
                        : "—"
                    }
                    accent={biasClass(projection.settleBias)}
                  />
                  <Stat
                    label="Hist ↑ / ↓"
                    value={`${projection.hitRateHigher ?? 0}% / ${projection.hitRateLower ?? 0}%`}
                  />
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-xs">
                    <thead className="uppercase text-zinc-500">
                      <tr className="border-b border-terminal-border">
                        <th className="px-2 py-1.5">Date</th>
                        <th className="px-2 py-1.5">DTE</th>
                        <th className="px-2 py-1.5 text-right">Then</th>
                        <th className="px-2 py-1.5 text-right">Dist</th>
                        <th className="px-2 py-1.5 text-right">EOD 15:25</th>
                        <th className="px-2 py-1.5 text-right">Δ</th>
                        <th className="px-2 py-1.5 text-right">Δ%</th>
                        <th className="px-2 py-1.5 text-right">VIX</th>
                      </tr>
                    </thead>
                    <tbody>
                      {projection.analogs.slice(0, 12).map((a) => (
                        <tr key={a.date} className="border-b border-zinc-800/60">
                          <td className="px-2 py-1 font-mono text-zinc-200">{a.date}</td>
                          <td className="px-2 py-1 font-mono">{a.dte}</td>
                          <td className="px-2 py-1 text-right font-mono text-cyan-300">
                            {a.premiumThen.toFixed(1)}
                          </td>
                          <td className="px-2 py-1 text-right font-mono text-zinc-500">
                            {a.distance.toFixed(1)}
                          </td>
                          <td className="px-2 py-1 text-right font-mono text-violet-300">
                            {a.eodPremium != null ? a.eodPremium.toFixed(1) : "—"}
                          </td>
                          <td
                            className={`px-2 py-1 text-right font-mono ${
                              (a.eodChange ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            {a.eodChange != null
                              ? `${a.eodChange >= 0 ? "+" : ""}${a.eodChange.toFixed(1)}`
                              : "—"}
                          </td>
                          <td
                            className={`px-2 py-1 text-right font-mono ${
                              (a.eodChangePct ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            {a.eodChangePct != null
                              ? `${a.eodChangePct >= 0 ? "+" : ""}${a.eodChangePct.toFixed(1)}%`
                              : "—"}
                          </td>
                          <td className="px-2 py-1 text-right font-mono text-orange-300/90">
                            {a.vix != null ? a.vix.toFixed(1) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
