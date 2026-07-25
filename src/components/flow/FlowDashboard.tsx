"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FlowPayload } from "@/lib/flow-engine";
import { INDIAN_SYMBOLS, TIMEFRAMES } from "@/lib/symbols";
import { formatTimeIST } from "@/lib/utils";
import { FlowSummaryCards } from "./FlowSummaryCards";
import { StrikeLadder } from "./StrikeLadder";

export function FlowDashboard() {
  const [symbol, setSymbol] = useState("NIFTY");
  const [strikes, setStrikes] = useState(8);
  const [timeframe, setTimeframe] = useState("1s");
  const [mode, setMode] = useState<"live" | string>("live");
  const [expiry, setExpiry] = useState("");
  const [expiries, setExpiries] = useState<string[]>([]);
  const [historyDates, setHistoryDates] = useState<string[]>([]);
  const [flow, setFlow] = useState<FlowPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [demo, setDemo] = useState(false);
  const [brokerStatus, setBrokerStatus] = useState<"checking" | "connected" | "disconnected">("checking");
  const [brokerName, setBrokerName] = useState("kite");
  const inFlight = useRef(false);
  const tickCount = useRef(0);

  const pollMs = TIMEFRAMES.find((t) => t.id === timeframe)?.pollMs || 1_000;

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const res = await fetch("/api/status", { cache: "no-store" });
        const json = await res.json();
        if (!active) return;
        setBrokerStatus(json.connected ? "connected" : "disconnected");
        setBrokerName(json.broker || "kite");
      } catch {
        if (active) setBrokerStatus("disconnected");
      }
    };
    void check();
    const id = setInterval(check, 60_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const loadExpiries = useCallback(async (sym: string) => {
    const res = await fetch(`/api/flow/expiries?symbol=${sym}`);
    if (res.ok) {
      const json = await res.json();
      setExpiries(json.expiries || []);
      setExpiry((prev) => (prev && json.expiries?.includes(prev) ? prev : json.expiries?.[0] || ""));
    }
  }, []);

  const refresh = useCallback(
    async (opts?: { silent?: boolean; save?: boolean }) => {
      if (inFlight.current) return;
      inFlight.current = true;
      const silent = opts?.silent ?? false;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const q = new URLSearchParams({
          symbol,
          strikes: String(strikes),
          demo: demo ? "1" : "0",
        });
        if (opts?.save) q.set("save", "1");
        if (expiry) q.set("expiry", expiry);
        if (mode !== "live") q.set("date", mode);
        const res = await fetch(`/api/flow?${q}`, { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load");
        setFlow(await res.json());
      } catch (e) {
        setError(e instanceof Error ? e.message : "Load failed");
      } finally {
        inFlight.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [symbol, strikes, expiry, mode, demo]
  );

  useEffect(() => {
    void loadExpiries(symbol);
    fetch("/api/flow/symbols", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol }),
    })
      .then((r) => r.json())
      .then((j) => setHistoryDates(j.dates || []))
      .catch(() => null);
  }, [symbol, loadExpiries]);

  useEffect(() => {
    let cancelled = false;
    tickCount.current = 0;

    if (mode !== "live") {
      void refresh({ silent: false });
      return () => {
        cancelled = true;
      };
    }

    const run = async () => {
      while (!cancelled) {
        const t0 = Date.now();
        const tick = tickCount.current;
        tickCount.current += 1;
        await refresh({ silent: tick > 0, save: tickCount.current % 60 === 0 });
        if (cancelled) break;
        const wait = Math.max(0, pollMs - (Date.now() - t0));
        await new Promise((r) => setTimeout(r, wait));
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [refresh, mode, pollMs]);

  const symLabel = INDIAN_SYMBOLS.find((s) => s.id === symbol)?.label || symbol;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-bold">{symbol}</h2>
          {mode === "live" && (
            <span className="flex items-center gap-1 rounded-full bg-buy/15 px-2 py-0.5 text-xs text-buy">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-buy" />
              Live
            </span>
          )}
          {refreshing && (
            <span className="text-xs text-zinc-500">Refreshing…</span>
          )}
          <span
            className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${
              brokerStatus === "connected"
                ? "bg-buy/15 text-buy"
                : brokerStatus === "disconnected"
                  ? "bg-sell/15 text-sell"
                  : "bg-zinc-700/40 text-zinc-400"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                brokerStatus === "connected"
                  ? "bg-buy"
                  : brokerStatus === "disconnected"
                    ? "bg-sell"
                    : "animate-pulse bg-zinc-400"
              }`}
            />
            {brokerStatus === "connected"
              ? `${brokerName === "kite" ? "Zerodha" : "Firstock"} Connected`
              : brokerStatus === "disconnected"
                ? `${brokerName === "kite" ? "Zerodha" : "Firstock"} Disconnected`
                : "Checking broker…"}
          </span>
        </div>
        <select
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm"
        >
          {INDIAN_SYMBOLS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-xs text-zinc-500">
          <input
            type="checkbox"
            checked={demo}
            onChange={(e) => setDemo(e.target.checked)}
            className="accent-blue-500"
          />
          Demo data
        </label>
        <span className="ml-auto text-xs text-zinc-500">
          {flow ? `Updated: ${formatTimeIST(flow.updatedAt)} IST` : loading ? "Loading…" : "—"}
          {flow?.source === "demo" && " · demo"}
          {mode === "live" && ` · auto ${pollMs / 1000}s`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/50 p-3">
        <div className="flex flex-wrap gap-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.id}
              type="button"
              onClick={() => setTimeframe(tf.id)}
              className={`rounded-lg px-3 py-1 text-xs font-medium ${
                timeframe === tf.id ? "bg-blue-600 text-white" : "text-zinc-400 hover:bg-zinc-800"
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-zinc-500">Strikes:</span>
          <input
            type="number"
            min={4}
            max={30}
            value={strikes}
            onChange={(e) => setStrikes(Number(e.target.value) || 8)}
            className="w-14 rounded-lg border border-border bg-terminal-panel px-2 py-1 text-center font-mono"
          />
        </div>
        <select
          value={expiry}
          onChange={(e) => setExpiry(e.target.value)}
          className="rounded-lg border border-border bg-terminal-panel px-2 py-1 text-xs"
        >
          {expiries.map((ex) => (
            <option key={ex} value={ex}>
              Exp {ex}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setMode("live")}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            mode === "live" ? "bg-blue-600 text-white" : "border border-border text-zinc-400"
          }`}
        >
          ● Live
        </button>
        {historyDates.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setMode(d)}
            className={`rounded-lg px-3 py-1.5 text-xs ${
              mode === d ? "bg-zinc-700 text-white" : "border border-border text-zinc-500"
            }`}
          >
            {new Date(d + "T12:00:00").toLocaleDateString("en-IN", {
              weekday: "short",
              month: "short",
              day: "numeric",
            })}
          </button>
        ))}
      </div>

      {error && <p className="text-red-400">{error}</p>}

      {flow && (
        <>
          <p className="text-xs text-zinc-500">
            {symLabel} · Exp {flow.expiry}
            {flow.source === "kite"
              ? " · Zerodha"
              : flow.source === "firstock"
                ? " · Firstock"
                : " · Demo"}
          </p>
          <FlowSummaryCards flow={flow} />
          <StrikeLadder flow={flow} />
        </>
      )}

      <button
        type="button"
        onClick={() => void refresh({ save: true })}
        className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium hover:bg-blue-500"
      >
        Refresh now
      </button>
    </div>
  );
}
