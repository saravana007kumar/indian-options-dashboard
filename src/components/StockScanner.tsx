"use client";

import { useCallback, useEffect, useState, Fragment } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type MomentumRow = {
  symbol: string;
  name: string;
  sector: string;
  kind: "stock" | "sector";
  close: number;
  ret1d: number;
  ret2d: number;
  day1Up: boolean;
  day2Up: boolean;
  weekHigh: number;
  monthHigh: number;
  pctVsWeekHigh: number;
  pctVsMonthHigh: number;
  crossingWeekHigh: boolean;
  crossingMonthHigh: boolean;
  nearWeekHigh: boolean;
  nearMonthHigh: boolean;
  nearBothHighs: boolean;
  volumeRatio: number;
  volumeZScore?: number;
  volumeSpike?: boolean;
  volumeSpikeSeverity?: "normal" | "watch" | "high" | "critical";
  mtfConfirmed: boolean;
  confirmCount: number;
  momentumScore: number;
  rank: number;
  weekBreakoutStocks?: number;
  monthBreakoutStocks?: number;
  breadthUniverse?: number;
  weekBreakoutList?: Array<{ symbol: string; name: string; score: number }>;
  monthBreakoutList?: Array<{ symbol: string; name: string; score: number }>;
  dataOk?: boolean;
};

type Payload = {
  ok: boolean;
  scannedAt: string;
  mode: string;
  provider: string;
  universeSize?: number;
  rows: MomentumRow[];
  summary: {
    total: number;
    mtf: number;
    weekBreakouts: number;
    monthBreakouts: number;
    nearBoth: number;
    volumeSpikes?: number;
  };
  error?: string;
};

type UniverseMode = "nifty50" | "largecap" | "midcap" | "smallcap" | "nifty500" | "sectors";

type FlagKey =
  | "day1"
  | "day2"
  | "week"
  | "month"
  | "nearWeek"
  | "nearMonth"
  | "nearBoth"
  | "mtf"
  | "volSpike";

const FLAG_OPTIONS: { key: FlagKey; label: string }[] = [
  { key: "day1", label: "1 day up" },
  { key: "day2", label: "2 days up" },
  { key: "week", label: "Week high breakout" },
  { key: "month", label: "Month high breakout" },
  { key: "nearWeek", label: "Near week high" },
  { key: "nearMonth", label: "Near month high" },
  { key: "nearBoth", label: "Near both highs" },
  { key: "mtf", label: "Full MTF (all 4)" },
  { key: "volSpike", label: "Volume spike ≥2×" },
];

function volumeSpikeTone(severity?: MomentumRow["volumeSpikeSeverity"]) {
  if (severity === "critical") return "text-red-400";
  if (severity === "high") return "text-orange-300";
  if (severity === "watch") return "text-amber-300";
  return "text-zinc-300";
}

function Flag({ on, label }: { on: boolean; label: string }) {
  return (
    <span
      className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium ${
        on ? "bg-emerald-500/20 text-emerald-400" : "bg-zinc-800 text-zinc-600"
      }`}
    >
      {label}
    </span>
  );
}

function StatChip({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-lg border border-terminal-border bg-zinc-900/50 px-3 py-2">
      <p className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`font-mono text-lg font-semibold ${accent || "text-zinc-100"}`}>{value}</p>
    </div>
  );
}

export function StockScanner() {
  const [mode, setMode] = useState<UniverseMode>("nifty50");
  const [flags, setFlags] = useState<Record<FlagKey, boolean>>({
    day1: false,
    day2: false,
    week: false,
    month: false,
    nearWeek: false,
    nearMonth: false,
    nearBoth: false,
    mtf: false,
    volSpike: false,
  });
  const [matchAll, setMatchAll] = useState(true);
  const [minConfirm, setMinConfirm] = useState(0);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  /** Expanded sector → which list to show */
  const [expanded, setExpanded] = useState<{
    symbol: string;
    kind: "week" | "month";
  } | null>(null);

  const refresh = useCallback(
    async (force = false) => {
      setLoading(true);
      setExpanded(null);
      try {
        const q = new URLSearchParams({
          mode,
          minConfirm: String(minConfirm),
          match: matchAll ? "all" : "any",
          refresh: force ? "1" : "0",
        });
        for (const opt of FLAG_OPTIONS) {
          if (flags[opt.key]) q.set(opt.key, "1");
        }
        const res = await fetch(`/api/scanner?${q}`, { cache: "no-store" });
        const json = (await res.json()) as Payload;
        // Ignore stale responses if user already switched universe
        if (json.mode && json.mode !== mode) return;
        setData(json);
      } catch (e) {
        setData({
          ok: false,
          scannedAt: new Date().toISOString(),
          mode,
          provider: "yahoo",
          rows: [],
          summary: {
            total: 0,
            mtf: 0,
            weekBreakouts: 0,
            monthBreakouts: 0,
            nearBoth: 0,
            volumeSpikes: 0,
          },
          error: e instanceof Error ? e.message : "Failed",
        });
      } finally {
        setLoading(false);
      }
    },
    [mode, flags, matchAll, minConfirm]
  );

  // Clear previous universe rows immediately when mode changes (avoids showing stocks under Sectors)
  useEffect(() => {
    setData(null);
    setExpanded(null);
  }, [mode]);

  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  const rows =
    data?.mode === mode ? data.rows || [] : [];
  const summary = data?.mode === mode ? data.summary : undefined;
  const activeFlagCount = FLAG_OPTIONS.filter((f) => flags[f.key]).length;

  function toggleFlag(key: FlagKey) {
    setFlags((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function clearFlags() {
    setFlags({
      day1: false,
      day2: false,
      week: false,
      month: false,
      nearWeek: false,
      nearMonth: false,
      nearBoth: false,
      mtf: false,
      volSpike: false,
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-100">Momentum Scanner</h2>
          <p className="text-sm text-zinc-500">
            Universes · breakouts · volume spikes ≥2× avg · score 0–100 (Yahoo)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm"
            value={mode}
            onChange={(e) => setMode(e.target.value as UniverseMode)}
          >
            <option value="nifty50">Nifty 50 core</option>
            <option value="largecap">Large Cap (Nifty 100)</option>
            <option value="midcap">Mid Cap (Nifty Midcap 100)</option>
            <option value="smallcap">Small Cap (Nifty Smallcap 100)</option>
            <option value="nifty500">Nifty 500</option>
            <option value="sectors">All sectors / indices</option>
          </select>
          <label className="text-xs text-zinc-400">
            Min confirms
            <select
              className="ml-1 rounded-md border border-terminal-border bg-zinc-900 px-2 py-1"
              value={minConfirm}
              onChange={(e) => setMinConfirm(Number(e.target.value))}
            >
              <option value={0}>0+</option>
              <option value={2}>2+</option>
              <option value={3}>3+</option>
              <option value={4}>4</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => void refresh(true)}
            className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500"
          >
            {loading ? "Scanning…" : "Scan now"}
          </button>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Flag filters {activeFlagCount ? `(${activeFlagCount} on)` : ""}</CardTitle>
          <div className="flex items-center gap-3 text-xs text-zinc-400">
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="match"
                checked={matchAll}
                onChange={() => setMatchAll(true)}
              />
              Match ALL selected
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="match"
                checked={!matchAll}
                onChange={() => setMatchAll(false)}
              />
              Match ANY selected
            </label>
            <button type="button" className="text-sky-400 hover:underline" onClick={clearFlags}>
              Clear flags
            </button>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2 pb-4">
          {FLAG_OPTIONS.map((opt) => (
            <label
              key={opt.key}
              className={`cursor-pointer select-none rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                flags[opt.key]
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                  : "border-terminal-border bg-zinc-900/60 text-zinc-400 hover:border-zinc-600"
              }`}
            >
              <input
                type="checkbox"
                className="mr-1.5 align-middle"
                checked={flags[opt.key]}
                onChange={() => toggleFlag(opt.key)}
              />
              {opt.label}
            </label>
          ))}
        </CardContent>
      </Card>

      {summary && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-7">
          <StatChip label="Universe" value={String(data?.universeSize ?? "—")} />
          <StatChip label="Hits" value={String(summary.total)} />
          <StatChip label="Full MTF" value={String(summary.mtf)} accent="text-emerald-400" />
          <StatChip label="Week BO" value={String(summary.weekBreakouts)} accent="text-sky-400" />
          <StatChip label="Month BO" value={String(summary.monthBreakouts)} accent="text-violet-400" />
          <StatChip label="Near both" value={String(summary.nearBoth)} accent="text-amber-300" />
          <StatChip
            label="Vol spikes"
            value={String(summary.volumeSpikes ?? 0)}
            accent="text-orange-300"
          />
        </div>
      )}

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4 text-xs text-zinc-500">
          <span>
            Provider: <span className="text-zinc-300">{data?.provider || "yahoo"}</span>
          </span>
          <span>
            Scanned:{" "}
            <span className="text-zinc-300">
              {data?.scannedAt ? new Date(data.scannedAt).toLocaleTimeString("en-IN") : "—"}
            </span>
          </span>
          {mode === "sectors" && (
            <span className="text-amber-400/80">
              Sector scan includes stock breadth (week/month BO counts) — first run may take a few minutes
            </span>
          )}
          {mode === "nifty500" && (
            <span className="text-amber-400/80">Nifty 500 scan can take 1–3 min (cached 5 min)</span>
          )}
        </CardContent>
      </Card>

      {data?.error && (
        <Card>
          <CardContent className="p-4 text-sm text-rose-300">{data.error}</CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            {mode === "sectors"
              ? "Sector / index indices"
              : "Ranked stocks by momentum score"}
          </CardTitle>
          {mode === "sectors" ? (
            <p className="text-xs font-normal text-zinc-500">
              Showing NSE sector indices (e.g. NIFTYIT, BANKNIFTY) — not individual stocks.
              Click Wk stocks / Mo stocks to expand the constituent stock list for that sector.
            </p>
          ) : (
            <p className="text-xs font-normal text-zinc-500">
              Stock universe:{" "}
              {mode === "nifty50"
                ? "Nifty 50"
                : mode === "largecap"
                  ? "Nifty 100"
                  : mode === "midcap"
                    ? "Nifty Midcap 100"
                    : mode === "smallcap"
                      ? "Nifty Smallcap 100"
                      : "Nifty 500"}
            </p>
          )}
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[1200px] text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wide text-zinc-500">
              <tr className="border-b border-terminal-border">
                <th className="sticky left-0 z-10 bg-zinc-950 px-2 py-2">#</th>
                <th className="sticky left-8 z-10 bg-zinc-950 px-2 py-2">Symbol</th>
                <th className="px-2 py-2 text-right">Close</th>
                <th className="px-2 py-2 text-right">1D%</th>
                <th className="px-2 py-2 text-right">2D%</th>
                <th className="px-2 py-2">Flags</th>
                <th className="px-2 py-2 text-right">vs Wk%</th>
                <th className="px-2 py-2 text-right">vs Mo%</th>
                <th className="px-2 py-2 text-right" title="Stocks crossing week high">
                  Wk stocks
                </th>
                <th className="px-2 py-2 text-right" title="Stocks crossing month high">
                  Mo stocks
                </th>
                <th
                  className="px-2 py-2 text-right"
                  title="Today volume ÷ 20-day average. Spike when ≥2×"
                >
                  Vol×
                </th>
                <th className="px-2 py-2 text-right">Z</th>
                <th className="px-2 py-2 text-right">Score</th>
                <th className="px-2 py-2">MTF</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-2 py-8 text-center text-zinc-500">
                    {loading
                      ? mode === "sectors"
                        ? "Loading sector indices + stock breadth (first run may take a few minutes)…"
                        : "Fetching Yahoo daily bars…"
                      : "No matches for selected flags."}
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const showWeek =
                    expanded?.symbol === r.symbol && expanded.kind === "week";
                  const showMonth =
                    expanded?.symbol === r.symbol && expanded.kind === "month";
                  const weekList = r.weekBreakoutList || [];
                  const monthList = r.monthBreakoutList || [];
                  const stockList = showWeek ? weekList : showMonth ? monthList : [];

                  return (
                    <Fragment key={`${r.kind}-${r.symbol}`}>
                      <tr
                        className={`border-b border-zinc-800/70 hover:bg-zinc-900/40 ${
                          r.volumeSpike ? "bg-orange-950/10" : ""
                        }`}
                      >
                        <td className="sticky left-0 z-10 bg-zinc-950/95 px-2 py-2 font-mono text-zinc-500">
                          {r.rank}
                        </td>
                        <td className="sticky left-8 z-10 bg-zinc-950/95 px-2 py-2">
                          <div className="font-medium text-zinc-100">
                            {r.symbol}
                            {r.kind === "sector" && (
                              <span className="ml-2 rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                                INDEX
                              </span>
                            )}
                            {r.dataOk === false ? (
                              <span className="ml-2 text-[10px] text-rose-400">no data</span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {r.sector} · {r.name}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          {r.close ? r.close.toLocaleString("en-IN") : "—"}
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono ${
                            r.ret1d >= 0 ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {r.close ? `${r.ret1d >= 0 ? "+" : ""}${r.ret1d.toFixed(2)}` : "—"}
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono ${
                            r.ret2d >= 0 ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {r.close ? `${r.ret2d >= 0 ? "+" : ""}${r.ret2d.toFixed(2)}` : "—"}
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex flex-wrap gap-1">
                            <Flag on={r.day1Up} label="1D" />
                            <Flag on={r.day2Up} label="2D" />
                            <Flag on={r.crossingWeekHigh} label="Wk" />
                            <Flag on={r.crossingMonthHigh} label="Mo" />
                            <span
                              className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                r.volumeSpike
                                  ? "bg-orange-500/20 text-orange-300"
                                  : "bg-zinc-800 text-zinc-600"
                              }`}
                              title={
                                r.volumeSpike
                                  ? `Volume spike ${r.volumeRatio.toFixed(2)}× vs 20-day avg · z ${
                                      r.volumeZScore?.toFixed(2) ?? "—"
                                    }`
                                  : "No volume spike"
                              }
                            >
                              Vol
                            </span>
                          </div>
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono text-xs ${
                            r.pctVsWeekHigh >= 0 ? "text-emerald-400" : "text-zinc-400"
                          }`}
                        >
                          {r.close
                            ? `${r.pctVsWeekHigh >= 0 ? "+" : ""}${r.pctVsWeekHigh.toFixed(2)}`
                            : "—"}
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono text-xs ${
                            r.pctVsMonthHigh >= 0 ? "text-emerald-400" : "text-zinc-400"
                          }`}
                        >
                          {r.close
                            ? `${r.pctVsMonthHigh >= 0 ? "+" : ""}${r.pctVsMonthHigh.toFixed(2)}`
                            : "—"}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-sky-300">
                          {r.weekBreakoutStocks != null ? (
                            <button
                              type="button"
                              title="Show week-breakout stocks"
                              className={`underline-offset-2 hover:underline ${
                                showWeek ? "text-sky-200" : ""
                              }`}
                              onClick={() =>
                                setExpanded(
                                  showWeek
                                    ? null
                                    : { symbol: r.symbol, kind: "week" }
                                )
                              }
                            >
                              {r.weekBreakoutStocks}
                              {r.breadthUniverse != null ? `/${r.breadthUniverse}` : ""}
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-violet-300">
                          {r.monthBreakoutStocks != null ? (
                            <button
                              type="button"
                              title="Show month-breakout stocks"
                              className={`underline-offset-2 hover:underline ${
                                showMonth ? "text-violet-200" : ""
                              }`}
                              onClick={() =>
                                setExpanded(
                                  showMonth
                                    ? null
                                    : { symbol: r.symbol, kind: "month" }
                                )
                              }
                            >
                              {r.monthBreakoutStocks}
                              {r.breadthUniverse != null ? `/${r.breadthUniverse}` : ""}
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono text-xs font-semibold ${volumeSpikeTone(
                            r.volumeSpike ? r.volumeSpikeSeverity : "normal"
                          )}`}
                          title={
                            r.volumeSpike
                              ? `${r.volumeSpikeSeverity} volume spike`
                              : "Volume vs 20-day average"
                          }
                        >
                          {r.close ? (
                            <>
                              {r.volumeRatio.toFixed(2)}
                              {r.volumeSpike ? "×" : ""}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-xs text-violet-300">
                          {r.close && r.volumeZScore != null
                            ? r.volumeZScore.toFixed(2)
                            : "—"}
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-semibold text-sky-300">
                          {r.close ? r.momentumScore.toFixed(0) : "—"}
                        </td>
                        <td className="px-2 py-2">
                          {r.mtfConfirmed ? (
                            <span className="font-semibold text-emerald-400">YES</span>
                          ) : (
                            <span className="text-zinc-600">{r.confirmCount}/4</span>
                          )}
                        </td>
                      </tr>
                      {(showWeek || showMonth) && (
                        <tr className="border-b border-zinc-800/70 bg-zinc-950/60">
                          <td colSpan={14} className="px-3 py-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs font-medium text-zinc-400">
                                {showWeek ? "Week" : "Month"} breakout stocks in{" "}
                                <span className="text-zinc-200">{r.symbol}</span>
                                {" · "}
                                {stockList.length} listed
                                {r.breadthUniverse != null
                                  ? ` of ${r.breadthUniverse} in pool`
                                  : ""}
                              </p>
                              <button
                                type="button"
                                className="text-[11px] text-zinc-500 hover:text-zinc-300"
                                onClick={() => setExpanded(null)}
                              >
                                Close
                              </button>
                            </div>
                            {stockList.length === 0 ? (
                              <p className="mt-2 text-xs text-zinc-600">
                                No stocks crossed this high in the mapped universe.
                              </p>
                            ) : (
                              <div className="mt-2 overflow-x-auto">
                                <table className="w-full min-w-[480px] text-left text-xs">
                                  <thead className="text-[10px] uppercase text-zinc-600">
                                    <tr>
                                      <th className="py-1 pr-3">#</th>
                                      <th className="py-1 pr-3">Stock</th>
                                      <th className="py-1 pr-3">Name</th>
                                      <th className="py-1 text-right">Score</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {stockList.map((s, i) => (
                                      <tr
                                        key={s.symbol}
                                        className="border-t border-zinc-800/80 text-zinc-300"
                                      >
                                        <td className="py-1 pr-3 font-mono text-zinc-600">
                                          {i + 1}
                                        </td>
                                        <td className="py-1 pr-3 font-medium text-zinc-100">
                                          {s.symbol}
                                        </td>
                                        <td className="py-1 pr-3 text-zinc-500">{s.name}</td>
                                        <td className="py-1 text-right font-mono text-sky-300">
                                          {s.score.toFixed(0)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
