"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isMarketOpen, todayIST } from "@/lib/market-hours";
import { OI_SYMBOLS, type OiSymbolId } from "@/lib/symbols";

type Probabilities = {
  rejection: number;
  breakout: number;
  retest: number;
  fakeout: number;
  absorption: number;
};

type WallResult = {
  strike: number;
  spot: number;
  distance: number;
  trend: string;
  call_oi: number;
  put_oi: number;
  call_oi_chg: number;
  put_oi_chg: number;
  atr: number;
  momentum: number;
  dte: number;
  wall_type: string;
  probabilities: Probabilities | null;
  wall_strength: {
    score: number;
    total_oi: number;
    oi_change_abs: number;
    historical_hold_rate: number;
  } | null;
  reasoning: {
    narrative: string;
    observations: string[];
    dominant: string;
    match_count: number;
    oi_regime: string;
    oi_bias: string;
  } | null;
  match_count: number;
  dominant: string | null;
  dominant_pct: number;
  ok: boolean;
  error?: string;
};

type LiveScan = {
  ok: boolean;
  symbol: string;
  date?: string;
  timeTravel?: boolean;
  spot: number;
  expiry: string | null;
  asOf: string;
  scanned: number;
  marketOpen: boolean;
  primary: WallResult | null;
  walls: WallResult[];
  engineError?: string | null;
  error?: string;
};

type AccuracyPayload = {
  summary?: {
    trials: number;
    accuracy: number;
    top2Accuracy: number;
    avgConfHit: number;
    avgConfMiss: number;
  };
  report?: {
    byBehaviour: Record<
      string,
      { predicted: number; actual: number; correct: number; precision: number; recall: number }
    >;
    trials: Array<{
      ts: string;
      strike: number;
      predicted: string;
      actual: string;
      hit: boolean;
      predictedPct: number;
    }>;
  };
  error?: string;
  engineError?: string | null;
};

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

function ProbBar({ label, value }: { label: string; value: number }) {
  const w = Math.max(2, Math.round(value * 100));
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs text-zinc-400">
        <span className="capitalize">{label}</span>
        <span className="font-mono text-zinc-200">{pct(value)}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded bg-zinc-800">
        <div className="h-full rounded bg-emerald-500/80" style={{ width: `${w}%` }} />
      </div>
    </div>
  );
}

function wallLabel(t: string) {
  if (t === "call_max") return "Call wall";
  if (t === "put_max") return "Put wall";
  if (t === "atm") return "ATM";
  return "Nearby";
}

export type ProbabilityModelPanelProps = {
  /** When set, syncs with OI Dashboard date/symbol/expiry (time travel). */
  embedded?: boolean;
  symbol?: OiSymbolId;
  date?: string;
  expiry?: string;
  className?: string;
};

export function ProbabilityModelPanel({
  embedded = false,
  symbol: symbolProp,
  date: dateProp,
  expiry: expiryProp,
  className = "",
}: ProbabilityModelPanelProps) {
  const [symbolLocal, setSymbolLocal] = useState<OiSymbolId>("NIFTY");
  const symbol = symbolProp ?? symbolLocal;
  const date = dateProp ?? todayIST();
  const expiry = expiryProp ?? "";
  const isToday = date === todayIST();

  const [live, setLive] = useState(true);
  const [scan, setScan] = useState<LiveScan | null>(null);
  const [accuracy, setAccuracy] = useState<AccuracyPayload | null>(null);
  const [selectedStrike, setSelectedStrike] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [accLoading, setAccLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lastScan, setLastScan] = useState("");
  const busy = useRef(false);

  const runScan = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setErr(null);
    try {
      const q = new URLSearchParams({
        symbol,
        date,
        approach: "50",
        collect: isToday && isMarketOpen() ? "1" : "0",
      });
      if (expiry) q.set("expiry", expiry);
      const res = await fetch(`/api/oi-wall/live-scan?${q}`, { cache: "no-store" });
      const json = (await res.json()) as LiveScan;
      if (!res.ok && !json.walls?.length) {
        throw new Error(json.error || json.engineError || `HTTP ${res.status}`);
      }
      if (json.engineError && !json.walls?.some((w) => w.ok)) {
        throw new Error(json.engineError);
      }
      setScan(json);
      setLastScan(new Date().toLocaleTimeString("en-IN", { hour12: false }));
      setSelectedStrike((prev) => {
        if (prev && json.walls?.some((w) => w.strike === prev)) return prev;
        return json.primary?.strike ?? json.walls?.[0]?.strike ?? null;
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setLoading(false);
      busy.current = false;
    }
  }, [symbol, date, expiry, isToday]);

  const runAccuracy = useCallback(async () => {
    setAccLoading(true);
    try {
      const q = new URLSearchParams({
        symbol,
        date,
        approach: "50",
        step: "3",
        max: "24",
      });
      if (expiry) q.set("expiry", expiry);
      const res = await fetch(`/api/oi-wall/accuracy?${q}`, { cache: "no-store" });
      const json = (await res.json()) as AccuracyPayload;
      if (!res.ok && !json.summary) {
        setAccuracy({ error: json.error || json.engineError || `HTTP ${res.status}` });
      } else {
        setAccuracy(json);
      }
    } catch (e) {
      setAccuracy({ error: e instanceof Error ? e.message : "Accuracy failed" });
    } finally {
      setAccLoading(false);
    }
  }, [symbol, date, expiry]);

  useEffect(() => {
    void runScan();
    void runAccuracy();
  }, [runScan, runAccuracy]);

  useEffect(() => {
    if (!live || !isToday) return;
    const id = setInterval(() => void runScan(), 30_000);
    return () => clearInterval(id);
  }, [live, isToday, runScan]);

  const active =
    scan?.walls?.find((w) => w.strike === selectedStrike) || scan?.primary || null;

  return (
    <div
      className={`space-y-4 rounded-xl border border-terminal-border bg-terminal-panel/30 p-4 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">
            OI Wall Probability
            {!isToday && (
              <span className="ml-2 rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-200">
                Time travel · {date}
              </span>
            )}
            {isToday && live && (
              <span className="ml-2 rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
                Live
              </span>
            )}
          </h2>
          <p className="mt-1 text-xs text-zinc-500">
            {isToday
              ? "Live scan of nearby 50-pt walls with historical probabilities."
              : "Replay walls as they looked on this date — plus how accurate predictions were vs what price did next."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!embedded && (
            <div className="flex rounded-lg border border-terminal-border p-0.5">
              {OI_SYMBOLS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSymbolLocal(s.id as OiSymbolId)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                    symbol === s.id
                      ? "bg-zinc-100 text-zinc-900"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {s.id}
                </button>
              ))}
            </div>
          )}
          {isToday && (
            <button
              type="button"
              onClick={() => setLive((v) => !v)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                live
                  ? "bg-emerald-600/90 text-white"
                  : "border border-zinc-700 text-zinc-400"
              }`}
            >
              {live ? "● Live" : "○ Paused"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void runScan();
              void runAccuracy();
            }}
            disabled={loading}
            className="rounded-lg bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-900 disabled:opacity-50"
          >
            {loading ? "Scanning…" : "Scan now"}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 text-[11px] text-zinc-500">
        <span>
          Spot{" "}
          <span className="font-mono text-zinc-200">
            {scan?.spot != null ? scan.spot.toFixed(2) : "—"}
          </span>
        </span>
        <span>
          As of{" "}
          <span className="font-mono text-zinc-300">
            {scan?.asOf
              ? new Date(scan.asOf).toLocaleTimeString("en-IN", { hour12: false })
              : "—"}
          </span>
        </span>
        <span>
          Scan <span className="font-mono text-zinc-300">{lastScan || "—"}</span>
        </span>
        <span>
          Walls <span className="font-mono text-zinc-300">{scan?.scanned ?? 0}</span>
        </span>
      </div>

      {/* Accuracy strip */}
      <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            Historical accuracy · {date}
          </p>
          {accLoading && <span className="text-[11px] text-zinc-500">Scoring…</span>}
        </div>
        {accuracy?.error && (
          <p className="mt-1 text-xs text-rose-400">{accuracy.error}</p>
        )}
        {accuracy?.summary && (
          <div className="mt-2 flex flex-wrap gap-4">
            <div>
              <p className="font-mono text-2xl text-emerald-400">
                {accuracy.summary.accuracy}
                <span className="text-sm text-zinc-500">%</span>
              </p>
              <p className="text-[10px] text-zinc-500">Hit rate (top-1)</p>
            </div>
            <div>
              <p className="font-mono text-xl text-zinc-200">
                {accuracy.summary.top2Accuracy}
                <span className="text-sm text-zinc-500">%</span>
              </p>
              <p className="text-[10px] text-zinc-500">Top-2 accuracy</p>
            </div>
            <div>
              <p className="font-mono text-xl text-zinc-200">{accuracy.summary.trials}</p>
              <p className="text-[10px] text-zinc-500">Trials replayed</p>
            </div>
            <div>
              <p className="font-mono text-sm text-zinc-300">
                conf hit {accuracy.summary.avgConfHit}% · miss {accuracy.summary.avgConfMiss}%
              </p>
              <p className="text-[10px] text-zinc-500">Avg predicted confidence</p>
            </div>
          </div>
        )}
        {accuracy?.report?.trials?.length ? (
          <div className="mt-2 max-h-28 overflow-y-auto">
            <table className="w-full text-[10px] text-zinc-400">
              <thead>
                <tr className="text-zinc-600">
                  <th className="py-0.5 text-left font-medium">Time</th>
                  <th className="text-left font-medium">Strike</th>
                  <th className="text-left font-medium">Predicted</th>
                  <th className="text-left font-medium">Actual</th>
                  <th className="text-left font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {accuracy.report.trials.slice(0, 12).map((t) => (
                  <tr key={`${t.ts}-${t.strike}`} className="border-t border-zinc-800/80">
                    <td className="py-0.5 font-mono">
                      {new Date(t.ts).toLocaleTimeString("en-IN", {
                        hour12: false,
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="font-mono">{t.strike}</td>
                    <td>
                      {t.predicted} ({Math.round(t.predictedPct * 100)}%)
                    </td>
                    <td>{t.actual}</td>
                    <td className={t.hit ? "text-emerald-400" : "text-rose-400"}>
                      {t.hit ? "hit" : "miss"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {err && (
        <p className="rounded-lg border border-rose-900/50 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
          {err}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            Nearby walls
          </p>
          {scan?.walls?.map((w) => (
            <button
              key={w.strike}
              type="button"
              onClick={() => setSelectedStrike(w.strike)}
              className={`w-full rounded-lg border px-2.5 py-1.5 text-left ${
                w.strike === selectedStrike
                  ? "border-emerald-600/60 bg-emerald-950/30"
                  : "border-transparent hover:bg-zinc-800/50"
              }`}
            >
              <div className="flex justify-between text-sm">
                <span className="font-mono text-zinc-100">{w.strike}</span>
                <span className="text-[10px] uppercase text-zinc-500">
                  {wallLabel(w.wall_type)}
                </span>
              </div>
              <div className="mt-0.5 flex justify-between text-[11px] text-zinc-500">
                <span className="font-mono">
                  {w.distance > 0 ? "+" : ""}
                  {w.distance.toFixed(0)}
                </span>
                <span className="font-mono text-emerald-400/90">
                  {w.ok && w.dominant ? `${w.dominant} ${pct(w.dominant_pct)}` : "—"}
                </span>
              </div>
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {active?.reasoning && (
            <div>
              <p className="text-[11px] uppercase tracking-wide text-zinc-500">
                Reasoning · {active.strike}
                <span className="ml-2 font-normal normal-case text-zinc-600">
                  Trend {active.trend} · ATR {active.atr.toFixed(1)} · Mom{" "}
                  {active.momentum.toFixed(1)} · DTE {active.dte}
                </span>
              </p>
              <p className="mt-1 text-sm leading-relaxed text-zinc-200">
                {active.reasoning.narrative}
              </p>
              {active.reasoning.observations?.length ? (
                <ul className="mt-2 list-inside list-disc space-y-0.5 text-xs text-zinc-400">
                  {active.reasoning.observations.map((o) => (
                    <li key={o}>{o}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <p className="text-[11px] uppercase tracking-wide text-zinc-500">
                Probabilities
              </p>
              {active?.probabilities
                ? (Object.entries(active.probabilities) as [string, number][]).map(
                    ([k, v]) => <ProbBar key={k} label={k} value={v} />
                  )
                : (
                  <p className="text-xs text-zinc-500">—</p>
                )}
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-zinc-500">
                Wall strength
              </p>
              <p className="mt-1 font-mono text-3xl text-emerald-400">
                {active?.wall_strength
                  ? Math.round(active.wall_strength.score * 100)
                  : "—"}
                <span className="text-base text-zinc-500"> / 100</span>
              </p>
              {active?.wall_strength && (
                <dl className="mt-2 grid grid-cols-2 gap-1 text-[11px] text-zinc-400">
                  <dt>Hold rate</dt>
                  <dd className="font-mono text-zinc-200">
                    {pct(active.wall_strength.historical_hold_rate)}
                  </dd>
                  <dt>Matches</dt>
                  <dd className="font-mono text-zinc-200">{active.match_count}</dd>
                </dl>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
