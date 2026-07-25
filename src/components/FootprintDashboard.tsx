"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FootprintBar, Timeframe } from "@/lib/footprint";
import { TIMEFRAMES } from "@/lib/footprint";

type Status = {
  configured?: boolean;
  connected: boolean;
  loginUrl: string;
  broker?: string;
  futures?: { symbol: string; token: number; expiry: string } | null;
};

type FootprintPayload = {
  ok?: boolean;
  mode?: "candle" | "tick";
  date?: string;
  tf?: string;
  symbol?: string;
  expiry?: string;
  barCount?: number;
  bars?: FootprintBar[];
  note?: string;
  error?: string;
  loginUrl?: string;
};

function todayIST() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function formatBarTime(iso: string, tf: Timeframe) {
  const d = new Date(iso);
  if (tf === "day") {
    return d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  }
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function FootprintColumn({
  bar,
  maxVol,
  selected,
  onSelect,
  tf,
}: {
  bar: FootprintBar;
  maxVol: number;
  selected: boolean;
  onSelect: () => void;
  tf: Timeframe;
}) {
  const bull = bar.close >= bar.open;
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex min-w-[88px] flex-col border-r border-terminal-border/80 ${
        selected ? "bg-sky-950/40" : "hover:bg-zinc-900/50"
      }`}
    >
      <div
        className={`border-b border-terminal-border px-1 py-1 text-center font-mono text-[10px] ${
          bull ? "text-buy" : "text-sell"
        }`}
      >
        {formatBarTime(bar.time, tf)}
      </div>
      <div className="flex flex-1 flex-col justify-end gap-px px-0.5 py-1">
        {bar.cells.map((c) => {
          const intensity = maxVol > 0 ? Math.min(1, c.volume / maxVol) : 0;
          const bg =
            c.delta >= 0
              ? `rgba(63, 185, 80, ${0.12 + intensity * 0.55})`
              : `rgba(248, 81, 73, ${0.12 + intensity * 0.55})`;
          const isPoc = c.price === bar.poc;
          return (
            <div
              key={c.price}
              className={`relative flex items-center justify-between gap-0.5 px-0.5 font-mono text-[9px] leading-tight ${
                isPoc ? "ring-1 ring-amber-400/70" : ""
              }`}
              style={{ background: bg, minHeight: 14 }}
              title={`P ${c.price} · bid ${c.bid} ask ${c.ask} Δ ${c.delta}`}
            >
              <span
                className={
                  c.imbalanceBid ? "font-semibold text-sell" : "text-zinc-400"
                }
              >
                {c.bid}
              </span>
              <span className="text-[8px] text-zinc-600">×</span>
              <span
                className={
                  c.imbalanceAsk ? "font-semibold text-buy" : "text-zinc-300"
                }
              >
                {c.ask}
              </span>
            </div>
          );
        })}
      </div>
      <div className="border-t border-terminal-border px-1 py-1 text-center font-mono text-[10px]">
        <div className={bar.delta >= 0 ? "text-buy" : "text-sell"}>
          Δ {bar.delta >= 0 ? "+" : ""}
          {bar.delta}
        </div>
        <div className="text-zinc-500">V {bar.volume}</div>
      </div>
    </button>
  );
}

export function FootprintDashboard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [date, setDate] = useState(todayIST());
  const [tf, setTf] = useState<Timeframe>("5m");
  const [step, setStep] = useState(1);
  const [data, setData] = useState<FootprintPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const refreshStatus = async () => {
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      setStatus((await res.json()) as Status);
    } catch {
      setStatus(null);
    }
  };

  const loadFootprint = async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({
        date,
        tf,
        step: String(step),
      });
      const res = await fetch(`/api/footprint?${q}`, { cache: "no-store" });
      const json = (await res.json()) as FootprintPayload;
      setData(json);
      setSelectedIdx(json.bars?.length ? json.bars.length - 1 : null);
      // scroll to end (latest bars)
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
        }
      });
    } catch (e) {
      setData({
        error: e instanceof Error ? e.message : "Failed to load footprint",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshStatus();
  }, []);

  useEffect(() => {
    if (status?.connected) void loadFootprint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.connected, date, tf, step]);

  const bars = data?.bars || [];
  const maxVol = useMemo(() => {
    let m = 1;
    for (const b of bars) {
      for (const c of b.cells) m = Math.max(m, c.volume);
    }
    return m;
  }, [bars]);

  const selected = selectedIdx != null ? bars[selectedIdx] : null;
  const cumDelta = useMemo(() => {
    let s = 0;
    return bars.map((b) => {
      s += b.delta;
      return s;
    });
  }, [bars]);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-terminal-border pb-3">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">
            Nifty Futures Footprint
          </h2>
          <p className="mt-1 max-w-2xl text-xs text-zinc-500">
            Volume footprint on NFO Nifty Futures (1m–1D + history). Uses the same
            Zerodha login as the OI Dashboard. Historical bars are candle-derived
            (Kite has no tick history).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(data?.symbol || status?.futures?.symbol) && (
            <span className="rounded-lg border border-terminal-border bg-terminal-panel px-2.5 py-1.5 font-mono text-zinc-200">
              {data?.symbol || status?.futures?.symbol}
              {(data?.expiry || status?.futures?.expiry) && (
                <span className="ml-2 text-zinc-500">
                  exp {data?.expiry || status?.futures?.expiry}
                </span>
              )}
            </span>
          )}
          {status?.connected ? (
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-400">
              Zerodha connected
            </span>
          ) : (
            <a
              href={status?.loginUrl || "/api/kite/login"}
              className="rounded-lg bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
            >
              Login Zerodha
            </a>
          )}
          <button
            type="button"
            onClick={() => void loadFootprint()}
            disabled={loading || !status?.connected}
            className="rounded-lg border border-terminal-border px-3 py-1.5 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="rounded border border-terminal-border px-2 py-1 text-xs text-zinc-400"
            onClick={() => setDate((d) => shiftDate(d, -1))}
          >
            ←
          </button>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-md border border-terminal-border bg-zinc-900 px-2 py-1 text-sm"
          />
          <button
            type="button"
            className="rounded border border-terminal-border px-2 py-1 text-xs text-zinc-400"
            onClick={() => setDate((d) => shiftDate(d, 1))}
          >
            →
          </button>
          <button
            type="button"
            className="text-xs text-sky-400 hover:underline"
            onClick={() => setDate(todayIST())}
          >
            Today
          </button>
        </div>

        <div className="flex flex-wrap gap-1 rounded-lg border border-terminal-border p-0.5">
          {TIMEFRAMES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTf(t.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                tf === t.id
                  ? "bg-zinc-100 text-zinc-900"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-xs text-zinc-400">
          Price step
          <select
            value={step}
            onChange={(e) => setStep(Number(e.target.value))}
            className="rounded border border-terminal-border bg-zinc-900 px-2 py-1"
          >
            <option value={0.5}>0.5</option>
            <option value={1}>1</option>
            <option value={5}>5</option>
            <option value={10}>10</option>
          </select>
        </label>

        {data?.mode && (
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
              data.mode === "tick"
                ? "bg-violet-500/20 text-violet-300"
                : "bg-amber-500/15 text-amber-200"
            }`}
          >
            {data.mode === "tick" ? "Tick (true)" : "Candle-derived"}
          </span>
        )}
      </div>

      {data?.note && (
        <p className="rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-100/80">
          {data.note}
        </p>
      )}

      {data?.error && (
        <p className="rounded-md border border-rose-900/40 bg-rose-950/30 px-3 py-2 text-sm text-rose-300">
          {data.error}
          {data.loginUrl && (
            <>
              {" "}
              <a href={data.loginUrl} className="underline">
                Login
              </a>
            </>
          )}
        </p>
      )}

      <div className="grid flex-1 gap-4 lg:grid-cols-[1fr_240px]">
        <div className="overflow-hidden rounded-xl border border-terminal-border bg-terminal-panel/40">
          <div className="flex items-center justify-between border-b border-terminal-border px-3 py-2 text-xs text-zinc-500">
            <span>
              {data?.symbol || "—"} · {bars.length} bars · {tf}
            </span>
            <span>bid × ask · POC ring · green=ask / red=bid</span>
          </div>
          <div
            ref={scrollRef}
            className="flex max-h-[70vh] overflow-x-auto overflow-y-auto"
          >
            {!bars.length && !loading && (
              <div className="flex w-full items-center justify-center p-12 text-sm text-zinc-500">
                {status?.connected
                  ? "No bars for this date (holiday / no session)."
                  : "Login with Zerodha to load Nifty Futures footprint."}
              </div>
            )}
            {bars.map((bar, i) => (
              <FootprintColumn
                key={`${bar.time}-${i}`}
                bar={bar}
                maxVol={maxVol}
                selected={selectedIdx === i}
                onSelect={() => setSelectedIdx(i)}
                tf={tf}
              />
            ))}
          </div>
        </div>

        <aside className="space-y-3 rounded-xl border border-terminal-border bg-terminal-panel/40 p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            Selected bar
          </p>
          {selected ? (
            <div className="space-y-2 text-sm">
              <div className="font-mono text-zinc-200">
                {formatBarTime(selected.time, tf)}
              </div>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs text-zinc-400">
                <dt>O</dt>
                <dd className="font-mono text-zinc-200">{selected.open.toFixed(1)}</dd>
                <dt>H</dt>
                <dd className="font-mono text-zinc-200">{selected.high.toFixed(1)}</dd>
                <dt>L</dt>
                <dd className="font-mono text-zinc-200">{selected.low.toFixed(1)}</dd>
                <dt>C</dt>
                <dd className="font-mono text-zinc-200">{selected.close.toFixed(1)}</dd>
                <dt>Volume</dt>
                <dd className="font-mono text-zinc-200">{selected.volume}</dd>
                <dt>Delta</dt>
                <dd
                  className={`font-mono ${
                    selected.delta >= 0 ? "text-buy" : "text-sell"
                  }`}
                >
                  {selected.delta >= 0 ? "+" : ""}
                  {selected.delta}
                </dd>
                <dt>POC</dt>
                <dd className="font-mono text-amber-300">{selected.poc}</dd>
                <dt>Cum Δ</dt>
                <dd className="font-mono text-zinc-200">
                  {selectedIdx != null ? cumDelta[selectedIdx] : "—"}
                </dd>
              </dl>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">Click a column</p>
          )}

          <div className="border-t border-terminal-border pt-3 text-[11px] leading-relaxed text-zinc-500">
            <p className="mb-1 font-medium text-zinc-400">How to read</p>
            <ul className="list-inside list-disc space-y-1">
              <li>Left = bid (sell aggression)</li>
              <li>Right = ask (buy aggression)</li>
              <li>Amber ring = POC (max volume)</li>
              <li>Bold = imbalance (≥3:1)</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
