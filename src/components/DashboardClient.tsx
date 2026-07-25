"use client";

import { useCallback, useEffect, useState } from "react";
import { SummaryCards } from "@/components/SummaryCards";
import { NiftySpotChart } from "@/components/NiftySpotChart";
import { StraddleChart } from "@/components/StraddleChart";
import { DayEndSummaryTable } from "@/components/DayEndSummaryTable";
import { EventMessagePanel } from "@/components/EventMessagePanel";
import { Button } from "@/components/ui/badge";
import { isMarketOpen, lastFridayIST, todayIST } from "@/lib/market-hours";
import {
  STRIKE_FILTER_OPTIONS,
  type StrikeFilter,
} from "@/lib/strike-filter";
import { OI_SYMBOLS, getSymbol, type OiSymbolId } from "@/lib/symbols";
import { pickNearestExpiryForDate } from "@/lib/expiry-utils";

type DashboardData = {
  date?: string;
  expiry?: string | null;
  strike?: StrikeFilter;
  strikeDataAvailable?: boolean;
  isToday?: boolean;
  snapshots: Array<Record<string, unknown>>;
  latest: Record<string, unknown> | null;
  analytics: Record<string, unknown>;
  probabilities: Array<Record<string, unknown>>;
  count: number;
};

type HistoryDate = { date: string; count: number };

export function DashboardClient({ initial }: { initial: DashboardData | null }) {
  const [data, setData] = useState<DashboardData | null>(initial);
  const [selectedSymbol, setSelectedSymbol] = useState<OiSymbolId>("NIFTY");
  const [selectedDate, setSelectedDate] = useState(todayIST());
  const [selectedExpiry, setSelectedExpiry] = useState<string>("");
  const [expiries, setExpiries] = useState<string[]>([]);
  const [expiryCounts, setExpiryCounts] = useState<Record<string, number>>({});
  const [selectedStrike, setSelectedStrike] = useState<StrikeFilter>("all");
  const [historyDates, setHistoryDates] = useState<HistoryDate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [seedMsg, setSeedMsg] = useState("");
  const [lastRefresh, setLastRefresh] = useState("");
  const [brokerStatus, setBrokerStatus] = useState<"checking" | "connected" | "disconnected">("checking");
  const [brokerName, setBrokerName] = useState("kite");
  const [brokerReason, setBrokerReason] = useState("");
  const [loginUrl, setLoginUrl] = useState("/api/kite/login");

  const isToday = selectedDate === todayIST();
  const symbolMeta = getSymbol(selectedSymbol);
  const symbolLabel = selectedSymbol === "SENSEX" ? "Sensex" : "Nifty";

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const res = await fetch("/api/status", { cache: "no-store" });
        const json = await res.json();
        if (!active) return;
        setBrokerStatus(json.connected ? "connected" : "disconnected");
        setBrokerName(json.broker || "kite");
        setBrokerReason(json.reason || "");
        if (json.loginUrl) setLoginUrl(json.loginUrl);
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

  const loadExpiries = useCallback(async (date: string, symbol = selectedSymbol) => {
    try {
      const res = await fetch(`/api/expiries?date=${date}&symbol=${symbol}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        const list = (json.expiries || []) as string[];
        const withData = (json.withData || {}) as Record<string, number>;
        setExpiries(list);
        setExpiryCounts(withData);
        return { list, withData };
      }
    } catch {
      /* ignore */
    }
    return { list: [] as string[], withData: {} as Record<string, number> };
  }, [selectedSymbol]);

  const loadHistoryDates = useCallback(async (symbol = selectedSymbol) => {
    try {
      const res = await fetch(`/api/history/dates?symbol=${symbol}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setHistoryDates(json.dates || []);
      }
    } catch {
      /* ignore */
    }
  }, [selectedSymbol]);

  const refresh = useCallback(
    async (
      date = selectedDate,
      expiry = selectedExpiry,
      strike = selectedStrike,
      symbol = selectedSymbol
    ) => {
      setLoading(true);
      setError("");
      try {
        const q = new URLSearchParams({ date, strike, symbol });
        if (expiry) q.set("expiry", expiry);
        let res = await fetch(`/api/snapshots?${q}`, { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load snapshots");
        let json = await res.json();

        if (strike !== "all" && json.strikeDataAvailable === false) {
          const bf = new URLSearchParams({ date, symbol });
          if (expiry) bf.set("expiry", expiry);
          await fetch(`/api/backfill-strikes?${bf}`, { method: "POST" });
          res = await fetch(`/api/snapshots?${q}`, { cache: "no-store" });
          json = await res.json();
        }

        setData(json);
        setLastRefresh(new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [selectedDate, selectedExpiry, selectedStrike, selectedSymbol]
  );

  const collect = useCallback(
    async (demo = false, silent = false) => {
      if (!silent) setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ force: "1", symbol: selectedSymbol });
        if (demo) params.set("demo", "1");
        if (selectedExpiry) params.set("expiry", selectedExpiry);
        await fetch(`/api/cron/collect?${params}`, { method: "POST" });
        setSelectedDate(todayIST());
        await loadExpiries(todayIST(), selectedSymbol);
        await refresh(todayIST(), selectedExpiry, selectedStrike, selectedSymbol);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Collect failed");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [loadExpiries, refresh, selectedExpiry, selectedSymbol, selectedStrike]
  );

  const seed = useCallback(
    async (date?: string) => {
      setLoading(true);
      setError("");
      setSeedMsg("");
      try {
        const params = new URLSearchParams({ force: "1", symbol: selectedSymbol });
        if (date) params.set("date", date);
        if (selectedExpiry) params.set("expiry", selectedExpiry);
        const res = await fetch(`/api/seed?${params}`, { method: "POST" });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Seed failed");
        await loadHistoryDates(selectedSymbol);
        const target = json.date === "today" ? todayIST() : json.date;
        if (json.expiry) setSelectedExpiry(json.expiry);
        setSelectedDate(target);
        await loadExpiries(target, selectedSymbol);
        await refresh(target, json.expiry || selectedExpiry, selectedStrike, selectedSymbol);
        setSeedMsg(`Seeded ${json.seeded} snapshots for ${json.expiry}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Seed failed");
      } finally {
        setLoading(false);
      }
    },
    [loadHistoryDates, loadExpiries, refresh, selectedExpiry, selectedStrike, selectedSymbol]
  );

  const seedFriday = useCallback(async () => {
    setLoading(true);
    setError("");
    setSeedMsg("");
    try {
      const params = new URLSearchParams({
        preset: "friday",
        force: "1",
        symbol: selectedSymbol,
      });
      if (selectedExpiry) params.set("expiry", selectedExpiry);
      const res = await fetch(`/api/seed?${params}`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Seed failed");
      await loadHistoryDates(selectedSymbol);
      setSelectedDate(json.date);
      if (json.expiry) setSelectedExpiry(json.expiry);
      await loadExpiries(json.date, selectedSymbol);
      await refresh(json.date, json.expiry || selectedExpiry, selectedStrike, selectedSymbol);
      setSeedMsg(`Seeded ${json.seeded} snapshots for Friday ${json.date}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Seed failed");
    } finally {
      setLoading(false);
    }
  }, [loadHistoryDates, loadExpiries, refresh, selectedExpiry, selectedStrike, selectedSymbol]);

  useEffect(() => {
    void loadHistoryDates(selectedSymbol);
  }, [loadHistoryDates, selectedSymbol]);

  useEffect(() => {
    setSelectedExpiry("");
    void loadExpiries(selectedDate, selectedSymbol).then(({ list, withData }) => {
      if (!list.length) return;
      setSelectedExpiry(pickNearestExpiryForDate(selectedDate, list, withData));
    });
  }, [selectedDate, selectedSymbol, loadExpiries]);

  useEffect(() => {
    if (selectedExpiry) {
      void refresh(selectedDate, selectedExpiry, selectedStrike, selectedSymbol);
    }
  }, [selectedDate, selectedExpiry, selectedStrike, selectedSymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isToday) return;
    // Firstock has no OI push feed — poll every 30s during market hours (same cadence as live quote refresh)
    const id = setInterval(() => {
      if (isMarketOpen()) void collect(false, true);
      else void refresh(todayIST(), selectedExpiry, selectedStrike);
    }, 30_000);
    return () => clearInterval(id);
  }, [collect, refresh, isToday, selectedExpiry, selectedStrike]);

  const exportParams = new URLSearchParams({ format: "csv", date: selectedDate });
  if (selectedExpiry) exportParams.set("expiry", selectedExpiry);
  exportParams.set("symbol", selectedSymbol);
  const exportCsv = `/api/export?${exportParams}`;
  const exportXlsx = `/api/export?${new URLSearchParams({ ...Object.fromEntries(exportParams), format: "xlsx" })}`;

  const snapshots = (data?.snapshots || []) as Array<{
    timestamp: string;
    niftySpot: number;
    pcr: number;
    totalCallOi: number;
    totalPutOi: number;
    callOiChange: number;
    putOiChange: number;
    netOiFlow: number;
    netOiFlowPct: number | null;
    pcrChange: number | null;
    spotMove: number | null;
    spotMovePct: number | null;
    bullScore: number;
    bearScore: number;
    marketBias: string;
  }>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-terminal-border p-0.5">
          {OI_SYMBOLS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelectedSymbol(s.id as OiSymbolId)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                selectedSymbol === s.id
                  ? "bg-blue-600 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {s.id}
            </button>
          ))}
        </div>
        <span
          className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
            brokerStatus === "connected"
              ? "bg-terminal-green/15 text-terminal-green"
              : brokerStatus === "disconnected"
                ? "bg-terminal-red/15 text-terminal-red"
                : "bg-zinc-700/40 text-zinc-400"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              brokerStatus === "connected"
                ? "bg-terminal-green"
                : brokerStatus === "disconnected"
                  ? "bg-terminal-red"
                  : "animate-pulse bg-zinc-400"
            }`}
          />
          {brokerStatus === "connected"
            ? `${brokerName === "kite" ? "Zerodha" : "Firstock"} Connected`
            : brokerStatus === "disconnected"
              ? brokerReason === "login_required"
                ? "Zerodha Login Required"
                : `${brokerName === "kite" ? "Zerodha" : "Firstock"} Disconnected`
              : "Checking broker…"}
        </span>
        {brokerStatus === "disconnected" && brokerName === "kite" && (
          <a
            href={loginUrl}
            className="rounded-full bg-blue-600/20 px-2.5 py-1 text-xs font-medium text-blue-400 hover:bg-blue-600/30"
          >
            Login Zerodha
          </a>
        )}

        <div className="flex items-center gap-2">
          <label htmlFor="history-date" className="text-xs text-zinc-500">
            Date
          </label>
          <select
            id="history-date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm text-zinc-200"
          >
            {!historyDates.some((d) => d.date === todayIST()) && (
              <option value={todayIST()}>Today (no data)</option>
            )}
            {historyDates.map((d) => (
              <option key={d.date} value={d.date}>
                {d.date === todayIST() ? `Today · ${d.date}` : d.date} ({d.count})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="expiry-select" className="text-xs text-zinc-500">
            Expiry
          </label>
          <select
            id="expiry-select"
            value={selectedExpiry}
            onChange={(e) => setSelectedExpiry(e.target.value)}
            className="min-w-[160px] rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm text-zinc-200"
          >
            {expiries.length === 0 && <option value="">Loading expiries…</option>}
            {expiries.map((ex) => {
              const n = expiryCounts[ex];
              const label = n ? `${ex} (${n} snapshots)` : `${ex} (no data)`;
              return (
                <option key={ex} value={ex}>
                  {label}
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="strike-select" className="text-xs text-zinc-500">
            Strike
          </label>
          <select
            id="strike-select"
            value={selectedStrike}
            onChange={(e) => setSelectedStrike(e.target.value as StrikeFilter)}
            className="min-w-[150px] rounded-md border border-terminal-border bg-zinc-900 px-2 py-1.5 text-sm text-zinc-200"
          >
            {STRIKE_FILTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {!isToday && (
          <button
            type="button"
            onClick={() => setSelectedDate(todayIST())}
            className="text-xs text-blue-400 hover:underline"
          >
            Back to today
          </button>
        )}

        {isToday && (
          <>
            <Button onClick={() => collect(false)} disabled={loading || !selectedExpiry}>
              Collect Now
            </Button>
            <Button
              onClick={() => collect(true)}
              disabled={loading || !selectedExpiry}
              className="bg-zinc-700 hover:bg-zinc-600"
            >
              Collect (Demo)
            </Button>
            <Button
              onClick={() => seed()}
              disabled={loading || !selectedExpiry}
              className="bg-zinc-700 hover:bg-zinc-600"
            >
              Seed Demo Day
            </Button>
            <Button
              onClick={seedFriday}
              disabled={loading || !selectedExpiry}
              className="bg-zinc-700 hover:bg-zinc-600"
            >
              Seed Friday ({lastFridayIST()})
            </Button>
          </>
        )}

        <a href={exportCsv} className="text-sm text-blue-400 hover:underline">
          Export CSV
        </a>
        <a href={exportXlsx} className="text-sm text-blue-400 hover:underline">
          Export Excel
        </a>
        <a href="/api/export?format=csv&scope=all" className="text-sm text-blue-400 hover:underline">
          Export All History
        </a>

        <span className="ml-auto text-xs text-zinc-500">
          {loading
            ? "Updating…"
            : `${isToday ? "Live · auto 30s" : "Historical"} · ${selectedDate}${selectedExpiry ? ` · ${selectedExpiry}` : ""}${selectedStrike !== "all" ? ` · ${STRIKE_FILTER_OPTIONS.find((o) => o.id === selectedStrike)?.label}` : ""} · ${data?.count || 0} snapshots · refresh ${lastRefresh || "—"}`}
        </span>
      </div>

      {!isToday && (
        <p className="rounded-md border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-sm text-yellow-200">
          Time travel: viewing <strong>{selectedDate}</strong>
          {selectedExpiry && (
            <>
              {" "}
              · expiry <strong>{selectedExpiry}</strong>
            </>
          )}
          . Auto-collect is paused.
        </p>
      )}

      {error && <p className="text-red-400">{error}</p>}
      {seedMsg && <p className="text-emerald-400">{seedMsg}</p>}

      {selectedExpiry && !expiryCounts[selectedExpiry] && (
        <p className="rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-sm text-blue-200">
          No snapshots for <strong>{selectedExpiry}</strong> on {selectedDate}. Choose{" "}
          <strong>Seed Demo Day</strong> or <strong>Collect</strong> to load this expiry.
        </p>
      )}

      <SummaryCards
        latest={
          data?.latest
            ? {
                niftySpot: data.latest.niftySpot as number,
                pcr: data.latest.pcr as number,
                netOiFlow: data.latest.netOiFlow as number,
                marketBias: data.latest.marketBias as string,
              }
            : null
        }
        analytics={
          (data?.analytics as {
            dayHighFlow: number;
            dayLowFlow: number;
            strongestBull: { timestamp: string; bullScore: number } | null;
            strongestBear: { timestamp: string; bearScore: number } | null;
          }) || {
            dayHighFlow: 0,
            dayLowFlow: 0,
            strongestBull: null,
            strongestBear: null,
          }
        }
        symbolLabel={symbolLabel}
      />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 space-y-4">
          <NiftySpotChart
            snapshots={(data?.snapshots || snapshots) as never}
            symbolLabel={symbolLabel}
            strikeStep={symbolMeta.strikeStep}
          />

          {selectedExpiry && (
            <StraddleChart
              date={selectedDate}
              expiry={selectedExpiry}
              isToday={isToday}
              symbol={selectedSymbol}
            />
          )}
        </div>

        {data && selectedExpiry && (
          <EventMessagePanel
            className="w-full shrink-0 lg:sticky lg:top-3 lg:w-[300px]"
            snapshots={(data.snapshots || []) as Array<Record<string, unknown>>}
            strikeStep={symbolMeta.strikeStep}
            symbolLabel={symbolLabel}
            date={selectedDate}
            expiry={selectedExpiry}
            symbol={selectedSymbol}
          />
        )}
      </div>

      {data && selectedExpiry && (
        <DayEndSummaryTable
          snapshots={(data.snapshots || []) as Array<Record<string, unknown>>}
          date={selectedDate}
          expiry={selectedExpiry}
          symbol={selectedSymbol}
          symbolLabel={symbolLabel}
        />
      )}
    </div>
  );
}
