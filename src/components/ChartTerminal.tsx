"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  normalizeOverlay,
  CHART_TIMEFRAMES,
  type ChartTfId,
  type OverlayPoint,
} from "@/lib/chart-terminal-shared";
import { expiryToIsoDate } from "@/lib/expiry-utils";
import {
  OverlaySvgChart,
  SERIES_META,
  type ChartStyle,
  type SeriesKey,
  type ZoomRange,
} from "@/components/OverlaySvgChart";

type Payload = {
  ok?: boolean;
  error?: string;
  date?: string;
  from?: string;
  to?: string;
  range?: "intraday" | "history";
  interval?: string;
  timeframe?: string;
  symbol?: string;
  expiry?: string | null;
  kiteConnected?: boolean;
  loginUrl?: string | null;
  points?: OverlayPoint[];
  latest?: OverlayPoint | null;
  note?: string;
};

type RangeMode = "intraday" | "history";
type LayoutMode = "overlay" | "side" | "stacked";
type PremiumMode = "combined" | "separate" | "both";

const ALL: SeriesKey[] = ["spot", "straddle", "ce", "pe", "vix", "iv"];

const CHART_STYLES: { id: ChartStyle; label: string; short: string }[] = [
  { id: "line", label: "Line", short: "Line" },
  { id: "markers", label: "Line+", short: "Mark" },
  { id: "column", label: "Column", short: "Col" },
  { id: "candle", label: "Candle", short: "Cndl" },
  { id: "bar", label: "Bar", short: "Bar" },
];

const TABLE_TIMEFRAMES = CHART_TIMEFRAMES.filter((t) => t.intraday);

function defaultPaneStyles(style: ChartStyle): Record<SeriesKey, ChartStyle> {
  return {
    spot: style,
    straddle: style,
    ce: style,
    pe: style,
    vix: style,
    iv: style,
  };
}

function visibilityForPremium(mode: PremiumMode): Pick<
  Record<SeriesKey, boolean>,
  "straddle" | "ce" | "pe"
> {
  if (mode === "combined") return { straddle: true, ce: false, pe: false };
  if (mode === "separate") return { straddle: false, ce: true, pe: true };
  return { straddle: true, ce: true, pe: true };
}

function todayIST() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function previousWeekday(dateStr: string): string {
  let value = addDays(dateStr, -1);
  while (true) {
    const [year, month, day] = value.split("-").map(Number);
    const weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return value;
    value = addDays(value, -1);
  }
}

function fmt(n: number | null | undefined, d = 2) {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-IN", { maximumFractionDigits: d });
}

async function fetchSeries(qs: URLSearchParams): Promise<Payload> {
  const res = await fetch(`/api/chart-terminal?${qs}`, { cache: "no-store" });
  const json = (await res.json()) as Payload;
  if (!res.ok || json.ok === false) {
    throw new Error(json.error || "Failed to load");
  }
  return json;
}

export default function ChartTerminal() {
  const today = todayIST();
  const [rangeMode, setRangeMode] = useState<RangeMode>("intraday");
  const [intradayHistorical, setIntradayHistorical] = useState(false);
  const [date, setDate] = useState(today);
  const [selectedExpiry, setSelectedExpiry] = useState("");
  const [expiryOptions, setExpiryOptions] = useState<string[]>([]);
  const [expiryCounts, setExpiryCounts] = useState<Record<string, number>>({});
  const [liveExpiryOptions, setLiveExpiryOptions] = useState<string[]>([]);
  const [recommendedExpiry, setRecommendedExpiry] = useState("");
  const [from, setFrom] = useState(addDays(today, -60));
  const [to, setTo] = useState(today);
  const [timeframe, setTimeframe] = useState<ChartTfId>("5m");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("candle");
  const [paneStyles, setPaneStyles] = useState<Record<SeriesKey, ChartStyle>>(
    () => defaultPaneStyles("candle")
  );
  const [syncChartStyle, setSyncChartStyle] = useState(true);
  const [syncZoom, setSyncZoom] = useState(true);
  const [zoomRange, setZoomRange] = useState<ZoomRange | null>(null);
  const [paneZooms, setPaneZooms] = useState<
    Partial<Record<SeriesKey, ZoomRange | null>>
  >({});
  const [symbol, setSymbol] = useState("NIFTY");
  const [mode, setMode] = useState<"absolute" | "normalized">("absolute");
  const [layout, setLayout] = useState<LayoutMode>("side");
  const [syncDateTf, setSyncDateTf] = useState(true);
  const [syncCursor, setSyncCursor] = useState(true);
  const [cursorIndex, setCursorIndex] = useState<number | null>(null);
  const [paneCursors, setPaneCursors] = useState<
    Partial<Record<SeriesKey, number | null>>
  >({});
  const [paneDates, setPaneDates] = useState<Record<SeriesKey, string>>({
    spot: today,
    straddle: today,
    ce: today,
    pe: today,
    vix: today,
    iv: today,
  });
  const [premiumMode, setPremiumMode] = useState<PremiumMode>("both");
  const [visible, setVisible] = useState<Record<SeriesKey, boolean>>({
    spot: true,
    straddle: true,
    ce: true,
    pe: true,
    vix: true,
    iv: true,
  });
  const [data, setData] = useState<Payload | null>(null);
  const [changeData, setChangeData] = useState<Payload | null>(null);
  const [tableTimeframe, setTableTimeframe] = useState<ChartTfId>("5m");
  const [tableLoading, setTableLoading] = useState(false);
  const [tableError, setTableError] = useState<string | null>(null);
  const [tableRefreshTick, setTableRefreshTick] = useState(0);
  const [tableUpdatedAt, setTableUpdatedAt] = useState<number | null>(null);
  const [paneData, setPaneData] = useState<Partial<Record<SeriesKey, Payload>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildQs = useCallback(
    (overrideDate?: string) => {
      const qs = new URLSearchParams({ symbol, tf: timeframe });
      if (rangeMode === "history") {
        qs.set("range", "history");
        qs.set("from", from);
        qs.set("to", to);
        qs.set("interval", timeframe === "day" ? "day" : timeframe === "60m" ? "60minute" : timeframe);
      } else {
        qs.set("range", "intraday");
        qs.set("date", overrideDate || date);
        if (selectedExpiry) qs.set("expiry", selectedExpiry);
      }
      return qs;
    },
    [symbol, rangeMode, from, to, timeframe, date, selectedExpiry]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (
        layout !== "overlay" &&
        !syncDateTf &&
        rangeMode === "intraday"
      ) {
        const entries = await Promise.all(
          ALL.map(async (k) => {
            const payload = await fetchSeries(buildQs(paneDates[k]));
            return [k, payload] as const;
          })
        );
        const map: Partial<Record<SeriesKey, Payload>> = {};
        for (const [k, p] of entries) map[k] = p;
        setPaneData(map);
        setData(map.spot || entries[0]?.[1] || null);
      } else {
        const payload = await fetchSeries(buildQs());
        setData(payload);
        setPaneData({});
      }
      setCursorIndex(null);
      setPaneCursors({});
      setZoomRange(null);
      setPaneZooms({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [
    layout,
    syncDateTf,
    rangeMode,
    buildQs,
    paneDates,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (rangeMode !== "intraday") return;
    let cancelled = false;
    const qs = new URLSearchParams({ date, symbol });
    void fetch(`/api/expiries?${qs}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as {
          expiries?: string[];
          withData?: Record<string, number>;
          recommended?: string;
          live?: string[];
        };
      })
      .then((payload) => {
        if (cancelled || !payload) return;
        const options = payload.expiries || [];
        setExpiryOptions(options);
        setExpiryCounts(payload.withData || {});
        setLiveExpiryOptions(payload.live || []);
        setRecommendedExpiry(payload.recommended || "");
        setSelectedExpiry((current) =>
          current &&
          options.includes(current) &&
          (!intradayHistorical ||
            (payload.withData?.[current] || 0) > 0 ||
            (payload.live || []).includes(current))
            ? current
            : ""
        );
      })
      .catch(() => {
        if (!cancelled) {
          setExpiryOptions([]);
          setExpiryCounts({});
          setLiveExpiryOptions([]);
          setRecommendedExpiry("");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rangeMode, date, symbol, intradayHistorical]);

  useEffect(() => {
    const tableDate = rangeMode === "history" ? to : date;
    if (tableDate !== today) return;
    const timer = window.setInterval(
      () => setTableRefreshTick((value) => value + 1),
      30_000
    );
    return () => window.clearInterval(timer);
  }, [rangeMode, to, date, today]);

  useEffect(() => {
    let cancelled = false;
    setTableLoading(true);
    setTableError(null);
    const qs = new URLSearchParams({
      symbol,
      tf: tableTimeframe,
      range: "intraday",
      date: rangeMode === "history" ? to : date,
      _: String(Date.now()),
    });
    if (rangeMode === "intraday" && selectedExpiry) {
      qs.set("expiry", selectedExpiry);
    }
    void fetchSeries(qs)
      .then((payload) => {
        if (!cancelled) {
          setChangeData(payload);
          setTableUpdatedAt(Date.now());
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setChangeData(null);
          setTableError(e instanceof Error ? e.message : "Table load failed");
        }
      })
      .finally(() => {
        if (!cancelled) setTableLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    symbol,
    tableTimeframe,
    rangeMode,
    to,
    date,
    selectedExpiry,
    tableRefreshTick,
  ]);

  const cleanPoints = useCallback((pts: OverlayPoint[] | undefined) => {
    return (pts || []).map((p) => ({
      ...p,
      iv: p.iv != null && p.iv > 0 && p.iv < 80 ? p.iv : null,
    }));
  }, []);

  const sharedChartData = useMemo(() => {
    const pts = cleanPoints(data?.points);
    return mode === "normalized" ? normalizeOverlay(pts) : pts;
  }, [data?.points, mode, cleanPoints]);

  const analysisPoints = useMemo(
    () => cleanPoints(data?.points),
    [data?.points, cleanPoints]
  );

  const paneChartData = useMemo(() => {
    const out: Partial<Record<SeriesKey, ReturnType<typeof normalizeOverlay> | OverlayPoint[]>> =
      {};
    for (const k of ALL) {
      const pts = cleanPoints(paneData[k]?.points || data?.points);
      out[k] = mode === "normalized" ? normalizeOverlay(pts) : pts;
    }
    return out;
  }, [paneData, data?.points, mode, cleanPoints]);

  const latest = data?.latest;

  function applyPreset(days: number) {
    const end = todayIST();
    setTo(end);
    setFrom(addDays(end, -days));
    setRangeMode("history");
    if (days >= 90 && timeframe !== "day" && timeframe !== "60m") {
      setTimeframe("day");
    }
  }

  const tfOptions = CHART_TIMEFRAMES.filter((t) =>
    rangeMode === "intraday" ? t.intraday : t.history
  );

  const panes = ALL.filter((k) => visible[k]);
  const historicalExpiryLimit = addDays(date, 7);
  const spotLabel = symbol === "SENSEX" ? "Sensex / Spot" : "Nifty / Spot";
  const seriesLabel = (key: SeriesKey) =>
    key === "spot" ? spotLabel : SERIES_META[key].label;
  const selectableExpiryOptions = intradayHistorical
    ? expiryOptions.filter(
        (expiry) =>
          (expiryCounts[expiry] || 0) > 0 ||
          (liveExpiryOptions.includes(expiry) &&
            !!expiryToIsoDate(expiry) &&
            expiryToIsoDate(expiry)! >= date &&
            expiryToIsoDate(expiry)! <= historicalExpiryLimit)
      )
    : expiryOptions;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
            Chart Terminal
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Index · Combined ATM premium · Call / Put · VIX · IV — overlay or
            side-by-side
            {data?.expiry ? (
              <span className="ml-2 font-mono text-emerald-400/90">
                · Exp {data.expiry}
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!data?.kiteConnected && (
            <a
              href={data?.loginUrl || "/api/kite/login"}
              className="rounded-md border border-amber-800/60 bg-amber-950/40 px-2.5 py-1 font-mono text-xs text-amber-300"
            >
              Login Zerodha
            </a>
          )}
          <select
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value);
              setSelectedExpiry("");
              setData(null);
            }}
            className="rounded-md border border-terminal-border bg-zinc-950 px-2 py-1.5 text-sm text-zinc-200"
          >
            <option value="NIFTY">NIFTY</option>
            <option value="SENSEX">SENSEX</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm text-white hover:bg-emerald-600 disabled:opacity-40"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>
      </div>

      {/* Layout + sync */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-terminal-border bg-terminal-panel/40 p-2">
        <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-500">
          Layout
        </span>
        <div className="flex rounded-md border border-terminal-border p-0.5">
          {(
            [
              ["overlay", "Overlay"],
              ["side", "Side by side"],
              ["stacked", "Stacked"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setLayout(id)}
              className={`rounded px-2.5 py-1 text-xs ${
                layout === id
                  ? "bg-zinc-700 text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <span className="ml-2 font-mono text-[10px] uppercase tracking-wide text-zinc-500">
          Sync
        </span>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-terminal-border px-2 py-1 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={syncDateTf}
            onChange={(e) => setSyncDateTf(e.target.checked)}
            className="accent-emerald-500"
          />
          Date & timeframe
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-terminal-border px-2 py-1 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={syncCursor}
            onChange={(e) => {
              setSyncCursor(e.target.checked);
              setCursorIndex(null);
              setPaneCursors({});
            }}
            className="accent-emerald-500"
          />
          Cursor
        </label>

        <span className="ml-2 font-mono text-[10px] uppercase tracking-wide text-zinc-500">
          View
        </span>
        <div className="flex rounded-md border border-terminal-border p-0.5">
          {CHART_STYLES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setChartStyle(t.id);
                if (syncChartStyle || layout === "overlay") {
                  setPaneStyles(defaultPaneStyles(t.id));
                }
              }}
              className={`rounded px-2.5 py-1 text-xs ${
                chartStyle === t.id
                  ? "bg-zinc-700 text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {layout !== "overlay" && (
          <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-terminal-border px-2 py-1 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={syncChartStyle}
              onChange={(e) => {
                const on = e.target.checked;
                setSyncChartStyle(on);
                if (on) setPaneStyles(defaultPaneStyles(chartStyle));
              }}
              className="accent-emerald-500"
            />
            Sync chart type
          </label>
        )}
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-terminal-border px-2 py-1 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={syncZoom}
            onChange={(e) => {
              setSyncZoom(e.target.checked);
              if (e.target.checked) setPaneZooms({});
            }}
            className="accent-emerald-500"
          />
          Sync zoom
        </label>
      </div>

      {/* Range controls */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-terminal-border bg-terminal-panel/40 p-2">
        <div className="flex rounded-md border border-terminal-border p-0.5">
          <button
            type="button"
            onClick={() => {
              setRangeMode("intraday");
              setIntradayHistorical(false);
              setDate(today);
              setSelectedExpiry("");
              if (!CHART_TIMEFRAMES.find((t) => t.id === timeframe)?.intraday) {
                setTimeframe("5m");
              }
            }}
            className={`rounded px-2.5 py-1 text-xs ${
              rangeMode === "intraday" && !intradayHistorical
                ? "bg-zinc-700 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            Live Intraday
          </button>
          <button
            type="button"
            onClick={() => {
              setRangeMode("intraday");
              setIntradayHistorical(true);
              setSelectedExpiry("");
              if (date === today) setDate(previousWeekday(today));
              if (!CHART_TIMEFRAMES.find((t) => t.id === timeframe)?.intraday) {
                setTimeframe("5m");
              }
            }}
            className={`rounded px-2.5 py-1 text-xs ${
              rangeMode === "intraday" && intradayHistorical
                ? "bg-zinc-700 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            Intraday Historical
          </button>
          <button
            type="button"
            onClick={() => {
              setRangeMode("history");
              setIntradayHistorical(false);
              if (!CHART_TIMEFRAMES.find((t) => t.id === timeframe)?.history) {
                setTimeframe("day");
              }
            }}
            className={`rounded px-2.5 py-1 text-xs ${
              rangeMode === "history"
                ? "bg-zinc-700 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            Date Range
          </button>
        </div>

        <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-500">
          TF
        </span>
        <div className="flex flex-wrap rounded-md border border-terminal-border p-0.5">
          {tfOptions.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTimeframe(t.id)}
              className={`rounded px-2 py-1 font-mono text-[11px] ${
                timeframe === t.id
                  ? "bg-emerald-800/80 text-emerald-100"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {syncDateTf || layout === "overlay" || rangeMode === "history" ? (
          rangeMode === "intraday" ? (
            intradayHistorical ? (
              <>
                <input
                  type="date"
                  value={date}
                  max={today}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setSelectedExpiry("");
                  }}
                  className="rounded-md border border-terminal-border bg-zinc-950 px-2 py-1.5 font-mono text-sm text-zinc-200"
                />
                <span className="rounded border border-emerald-900/60 bg-emerald-950/20 px-2 py-1 font-mono text-[10px] text-emerald-400">
                  {selectedExpiry
                    ? `Manual expiry · ${selectedExpiry}`
                    : `Auto nearest expiry · ${
                        data?.expiry || recommendedExpiry || "resolving…"
                      }`}
                </span>
              </>
            ) : (
              <span className="rounded border border-terminal-border bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-400">
                Today · {today}
              </span>
            )
          ) : (
            <>
              <label className="flex items-center gap-1.5 font-mono text-xs text-zinc-500">
                From
                <input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="rounded-md border border-terminal-border bg-zinc-950 px-2 py-1.5 font-mono text-sm text-zinc-200"
                />
              </label>
              <label className="flex items-center gap-1.5 font-mono text-xs text-zinc-500">
                To
                <input
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="rounded-md border border-terminal-border bg-zinc-950 px-2 py-1.5 font-mono text-sm text-zinc-200"
                />
              </label>
              <div className="flex flex-wrap gap-1">
                {[
                  ["5D", 5],
                  ["1M", 30],
                  ["3M", 90],
                  ["6M", 180],
                  ["1Y", 365],
                ].map(([label, days]) => (
                  <button
                    key={label as string}
                    type="button"
                    onClick={() => applyPreset(days as number)}
                    className="rounded border border-terminal-border px-2 py-1 font-mono text-[11px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )
        ) : (
          <span className="font-mono text-[11px] text-zinc-500">
            Per-pane dates below (intraday)
          </span>
        )}

        {rangeMode === "intraday" &&
          (syncDateTf || layout === "overlay") && (
            <label className="flex items-center gap-1.5 font-mono text-[10px] uppercase text-zinc-500">
              Expiry
              <select
                value={selectedExpiry}
                onChange={(e) => setSelectedExpiry(e.target.value)}
                className="min-w-44 rounded-md border border-terminal-border bg-zinc-950 px-2 py-1.5 font-mono text-xs normal-case text-zinc-200"
              >
                <option value="">
                  Auto nearest
                  {recommendedExpiry ? ` · ${recommendedExpiry}` : ""}
                </option>
                {selectableExpiryOptions.map((expiry) => (
                  <option key={expiry} value={expiry}>
                    {expiry}
                    {(expiryCounts[expiry] || 0) > 0
                      ? ` · ${expiryCounts[expiry]} rows`
                      : liveExpiryOptions.includes(expiry)
                        ? " · Kite API"
                        : ""}
                  </option>
                ))}
              </select>
            </label>
          )}

        <div className="ml-auto flex rounded-md border border-terminal-border p-0.5">
          <button
            type="button"
            onClick={() => setMode("absolute")}
            className={`rounded px-2.5 py-1 text-xs ${
              mode === "absolute"
                ? "bg-zinc-700 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            Absolute
          </button>
          <button
            type="button"
            onClick={() => setMode("normalized")}
            className={`rounded px-2.5 py-1 text-xs ${
              mode === "normalized"
                ? "bg-zinc-700 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            % from open
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7">
        <Metric label="Spot" value={fmt(latest?.spot, 1)} color={SERIES_META.spot.color} />
        <Metric
          label="Combined"
          value={fmt(latest?.straddle, 1)}
          color={SERIES_META.straddle.color}
        />
        <Metric
          label="Call Prem"
          value={fmt(latest?.ce, 1)}
          color={SERIES_META.ce.color}
        />
        <Metric
          label="Put Prem"
          value={fmt(latest?.pe, 1)}
          color={SERIES_META.pe.color}
        />
        <Metric label="India VIX" value={fmt(latest?.vix, 2)} color={SERIES_META.vix.color} />
        <Metric label="ATM IV %" value={fmt(latest?.iv, 2)} color={SERIES_META.iv.color} />
        <Metric
          label="Points"
          value={String(data?.points?.length ?? "—")}
          color="#a1a1aa"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div>
          <div className="mb-1 text-[9px] uppercase text-zinc-600">Premium</div>
          <div className="flex rounded border border-terminal-border p-0.5">
            {(
              [
                ["combined", "Combined"],
                ["separate", "Separate CE/PE"],
                ["both", "Both"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setPremiumMode(value);
                  setVisible((v) => ({ ...v, ...visibilityForPremium(value) }));
                }}
                className={`rounded px-2.5 py-1.5 text-xs ${
                  premiumMode === value
                    ? "bg-violet-800 text-violet-100"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-4">
          {ALL.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setVisible((v) => ({ ...v, [k]: !v[k] }))}
              className={`rounded-md border px-2.5 py-1 font-mono text-xs ${
                visible[k]
                  ? "border-zinc-600 bg-zinc-900"
                  : "border-terminal-border text-zinc-600 line-through"
              }`}
              style={visible[k] ? { color: SERIES_META[k].color } : undefined}
            >
              {seriesLabel(k)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-900/50 bg-red-950/30 px-3 py-2 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Charts */}
      {layout === "overlay" ? (
        <ChartFrame
          label={`${rangeMode} · ${symbol}`}
          note={data?.note}
          loading={loading && !sharedChartData.length}
          tall
        >
          <OverlaySvgChart
            data={sharedChartData}
            mode={mode}
            visible={visible}
            height={500}
            cursorIndex={cursorIndex}
            onCursorChange={setCursorIndex}
            showSecondaryAxis
            chartStyle={chartStyle}
            zoomRange={zoomRange}
            onZoomChange={setZoomRange}
            enableZoom
          />
        </ChartFrame>
      ) : (
        <div
          className={
            layout === "side"
              ? "grid grid-cols-1 gap-3 lg:grid-cols-2"
              : "flex flex-col gap-3"
          }
        >
          {panes.map((k) => {
            const pts = (paneChartData[k] || sharedChartData) as OverlayPoint[];
            const paneStyle = syncChartStyle ? chartStyle : paneStyles[k];
            return (
              <ChartFrame
                key={k}
                label={seriesLabel(k)}
                color={SERIES_META[k].color}
                note={
                  !syncDateTf && rangeMode === "intraday"
                    ? `Date ${paneDates[k]}`
                    : undefined
                }
                loading={loading && !pts.length}
                headerExtra={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!syncDateTf && rangeMode === "intraday" ? (
                      <input
                        type="date"
                        value={paneDates[k]}
                        onChange={(e) =>
                          setPaneDates((p) => ({ ...p, [k]: e.target.value }))
                        }
                        className="rounded border border-terminal-border bg-zinc-950 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300"
                      />
                    ) : null}
                    <div className="flex rounded border border-terminal-border p-0.5">
                      {CHART_STYLES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          title={t.label}
                          onClick={() => {
                            if (syncChartStyle) {
                              setSyncChartStyle(false);
                            }
                            setPaneStyles((p) => ({ ...p, [k]: t.id }));
                            setChartStyle(t.id);
                          }}
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                            paneStyle === t.id
                              ? "bg-zinc-700 text-zinc-100"
                              : "text-zinc-500 hover:text-zinc-300"
                          }`}
                        >
                          {t.short}
                        </button>
                      ))}
                    </div>
                  </div>
                }
              >
                <OverlaySvgChart
                  data={pts}
                  mode={mode}
                  visible={{
                    spot: true,
                    straddle: true,
                    ce: true,
                    pe: true,
                    vix: true,
                    iv: true,
                  }}
                  seriesFilter={[k]}
                  title={seriesLabel(k)}
                  height={layout === "stacked" ? 220 : 280}
                  cursorIndex={
                    syncCursor ? cursorIndex : (paneCursors[k] ?? null)
                  }
                  onCursorChange={(idx) => {
                    if (syncCursor) setCursorIndex(idx);
                    else setPaneCursors((c) => ({ ...c, [k]: idx }));
                  }}
                  showSecondaryAxis={false}
                  chartStyle={paneStyle}
                  zoomRange={
                    syncZoom ? zoomRange : (paneZooms[k] ?? null)
                  }
                  onZoomChange={(z) => {
                    if (syncZoom) setZoomRange(z);
                    else setPaneZooms((p) => ({ ...p, [k]: z }));
                  }}
                  enableZoom
                />
              </ChartFrame>
            );
          })}
        </div>
      )}

      <AnomalyMonitor
        points={analysisPoints}
        rangeMode={rangeMode}
        timeframe={timeframe}
        from={rangeMode === "history" ? from : date}
        to={rangeMode === "history" ? to : date}
      />

      <ChangeTable
        points={cleanPoints(changeData?.points)}
        date={rangeMode === "history" ? to : date}
        expiry={changeData?.expiry}
        timeframe={tableTimeframe}
        onTimeframeChange={setTableTimeframe}
        loading={tableLoading}
        error={tableError}
        updatedAt={tableUpdatedAt}
        onRefresh={() => setTableRefreshTick((value) => value + 1)}
        spotLabel={symbol === "SENSEX" ? "Sensex" : "Nifty"}
      />
    </div>
  );
}

type AnomalyKey = "straddle" | "vix" | "iv";

type Anomaly = {
  key: AnomalyKey;
  time: string;
  ts: number;
  basis: "close-to-close" | "candle change";
  direction: "rapid rise" | "rapid collapse";
  changePct: number;
  from: number;
  to: number;
  score: number;
  averagePct?: number;
  severity: "warning" | "critical";
};

const ANOMALY_CONFIG: Record<
  AnomalyKey,
  { label: string; minimumMovePct: number; color: string }
> = {
  straddle: {
    label: "ATM Straddle",
    minimumMovePct: 2,
    color: SERIES_META.straddle.color,
  },
  vix: {
    label: "India VIX",
    minimumMovePct: 1.25,
    color: SERIES_META.vix.color,
  },
  iv: {
    label: "ATM IV",
    minimumMovePct: 2,
    color: SERIES_META.iv.color,
  },
};

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function seriesOhlc(point: OverlayPoint, key: AnomalyKey) {
  if (key === "straddle") return point.straddleOhlc;
  if (key === "vix") return point.vixOhlc;
  return point.ivOhlc;
}

function detectAnomalies(points: OverlayPoint[]): Anomaly[] {
  const detected: Anomaly[] = [];

  for (const key of Object.keys(ANOMALY_CONFIG) as AnomalyKey[]) {
    const config = ANOMALY_CONFIG[key];
    const samples = points
      .map((point) => ({
        point,
        value: point[key],
      }))
      .filter(
        (sample): sample is { point: OverlayPoint; value: number } =>
          typeof sample.value === "number" &&
          Number.isFinite(sample.value) &&
          sample.value > 0
      );

    const returns: number[] = [];
    for (let i = 1; i < samples.length; i++) {
      const previous = samples[i - 1].value;
      const current = samples[i].value;
      const changePct = ((current - previous) / previous) * 100;
      const baseline = returns.slice(Math.max(0, returns.length - 30));

      if (baseline.length >= 8) {
        const center = median(baseline);
        const mad = median(baseline.map((value) => Math.abs(value - center)));
        const robustScale = Math.max(
          mad * 1.4826,
          config.minimumMovePct / 4,
          0.05
        );
        const score = Math.abs(changePct - center) / robustScale;

        if (Math.abs(changePct) >= config.minimumMovePct && score >= 4) {
          detected.push({
            key,
            time: samples[i].point.t,
            ts: samples[i].point.ts,
            basis: "close-to-close",
            direction: changePct >= 0 ? "rapid rise" : "rapid collapse",
            changePct,
            from: previous,
            to: current,
            score,
            severity:
              score >= 8 ||
              Math.abs(changePct) >= config.minimumMovePct * 3
                ? "critical"
                : "warning",
          });
        }
      }
      returns.push(changePct);
    }

    // Candle anomaly: compare this open→close body with the rolling average
    // absolute candle body for the currently selected timeframe.
    const candleBodies: number[] = [];
    for (const point of points) {
      const candle = seriesOhlc(point, key);
      if (
        !candle ||
        !Number.isFinite(candle.o) ||
        !Number.isFinite(candle.c) ||
        candle.o <= 0
      ) {
        continue;
      }

      const bodyPct = ((candle.c - candle.o) / candle.o) * 100;
      const baseline = candleBodies.slice(Math.max(0, candleBodies.length - 20));
      if (baseline.length >= 5) {
        const averagePct =
          baseline.reduce((sum, value) => sum + Math.abs(value), 0) /
          baseline.length;
        const score = Math.abs(bodyPct) / Math.max(averagePct, 0.05);
        const minimumBody = config.minimumMovePct * 0.5;

        if (Math.abs(bodyPct) >= minimumBody && score >= 2) {
          detected.push({
            key,
            time: point.t,
            ts: point.ts,
            basis: "candle change",
            direction: bodyPct >= 0 ? "rapid rise" : "rapid collapse",
            changePct: bodyPct,
            from: candle.o,
            to: candle.c,
            score,
            averagePct,
            severity:
              score >= 3.5 ||
              Math.abs(bodyPct) >= config.minimumMovePct * 3
                ? "critical"
                : "warning",
          });
        }
      }
      candleBodies.push(bodyPct);
    }
  }

  // Avoid repeated alerts from the same burst; keep the strongest within two bars.
  const deduped: Anomaly[] = [];
  for (const event of detected.sort((a, b) => b.ts - a.ts)) {
    const near = deduped.find(
      (existing) =>
        existing.key === event.key &&
        existing.basis === event.basis &&
        Math.abs(existing.ts - event.ts) <= 10 * 60_000
    );
    if (!near) {
      deduped.push(event);
    } else if (Math.abs(event.changePct) > Math.abs(near.changePct)) {
      deduped.splice(deduped.indexOf(near), 1, event);
    }
  }
  return deduped.sort((a, b) => b.ts - a.ts);
}

function AnomalyMonitor({
  points,
  rangeMode,
  timeframe,
  from,
  to,
}: {
  points: OverlayPoint[];
  rangeMode: RangeMode;
  timeframe: ChartTfId;
  from: string;
  to: string;
}) {
  const anomalies = useMemo(() => detectAnomalies(points), [points]);
  const critical = anomalies.filter((event) => event.severity === "critical");

  return (
    <section className="overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-terminal-border px-3 py-2">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-300">
            {rangeMode === "history" ? "Historical" : "Session"} anomaly monitor
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-600">
            Weekly ATM straddle · India VIX · ATM IV · {timeframe} · {from}
            {from !== to ? ` → ${to}` : ""}
          </div>
        </div>
        <div
          className={`rounded border px-2.5 py-1 font-mono text-[11px] ${
            critical.length
              ? "border-red-700/70 bg-red-950/40 text-red-300"
              : anomalies.length
                ? "border-amber-700/70 bg-amber-950/30 text-amber-300"
                : "border-emerald-800/70 bg-emerald-950/20 text-emerald-400"
          }`}
        >
          {critical.length
            ? `${critical.length} critical · ${anomalies.length} total`
            : anomalies.length
              ? `${anomalies.length} abnormal moves`
              : "No abnormal moves detected"}
        </div>
      </div>

      {anomalies.length > 0 ? (
        <div className="grid max-h-[340px] grid-cols-1 gap-2 overflow-y-auto p-3 md:grid-cols-2 xl:grid-cols-3">
          {anomalies.slice(0, 24).map((event) => {
            const config = ANOMALY_CONFIG[event.key];
            const rise = event.changePct > 0;
            return (
              <div
                key={`${event.key}-${event.basis}-${event.ts}`}
                className={`rounded border p-2.5 ${
                  event.severity === "critical"
                    ? "border-red-900/70 bg-red-950/20"
                    : "border-amber-900/60 bg-amber-950/10"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-mono text-[11px]"
                    style={{ color: config.color }}
                  >
                    {config.label}
                  </span>
                  <span
                    className={`font-mono text-[10px] uppercase ${
                      event.severity === "critical"
                        ? "text-red-400"
                        : "text-amber-400"
                    }`}
                  >
                    {event.severity}
                  </span>
                </div>
                <div
                  className={`mt-1.5 font-mono text-sm ${
                    rise ? "text-emerald-400" : "text-red-400"
                  }`}
                >
                  {event.direction} · {rise ? "+" : ""}
                  {event.changePct.toFixed(2)}%
                </div>
                <div className="mt-1 font-mono text-[10px] text-zinc-500">
                  {event.time} · {event.basis} · {event.from.toFixed(2)} →{" "}
                  {event.to.toFixed(2)}
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-zinc-600">
                  score {event.score.toFixed(1)}
                  {event.averagePct != null
                    ? ` · avg candle ${event.averagePct.toFixed(2)}% · ${event.score.toFixed(1)}× average`
                    : ""}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="px-3 py-6 text-center text-xs text-zinc-600">
          No rapid rise or collapse exceeded the robust historical threshold.
        </div>
      )}

      <div className="border-t border-terminal-border px-3 py-1.5 font-mono text-[9px] text-zinc-700">
        Close-change detection uses rolling median/MAD (30 bars), minimum move
        filters, and robust score ≥ 4. Candle detection compares open→close body
        against the prior 20-candle average and alerts at ≥2× average. Signals
        are analytical, not trade recommendations.
      </div>
    </section>
  );
}

function ChangeTable({
  points,
  date,
  expiry,
  timeframe,
  onTimeframeChange,
  loading,
  error,
  updatedAt,
  onRefresh,
  spotLabel = "Nifty",
}: {
  points: OverlayPoint[];
  date: string;
  expiry?: string | null;
  timeframe: ChartTfId;
  onTimeframeChange: (timeframe: ChartTfId) => void;
  loading?: boolean;
  error?: string | null;
  updatedAt?: number | null;
  onRefresh: () => void;
  spotLabel?: string;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-terminal-border px-3 py-2">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-300">
            Session data · 09:15–15:30 IST
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-600">
            {date}
            {expiry ? ` · weekly expiry ${expiry}` : ""}
            {" · value and change from previous bar"}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] uppercase text-zinc-600">
            Table TF
          </span>
          <div className="flex flex-wrap rounded border border-terminal-border p-0.5">
            {TABLE_TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => onTimeframeChange(tf.id)}
                className={`rounded px-2 py-1 font-mono text-[10px] ${
                  timeframe === tf.id
                    ? "bg-emerald-800/80 text-emerald-100"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
          {loading && (
            <span className="font-mono text-[11px] text-zinc-600">loading…</span>
          )}
          {!loading && updatedAt && (
            <span className="font-mono text-[10px] text-zinc-600">
              updated{" "}
              {new Date(updatedAt).toLocaleTimeString("en-IN", {
                timeZone: "Asia/Kolkata",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hour12: false,
              })}
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="rounded border border-terminal-border px-2 py-1 font-mono text-[10px] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200 disabled:opacity-40"
          >
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="border-b border-red-900/50 bg-red-950/20 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      <div className="overflow-x-auto">
        <div className="max-h-[520px] overflow-y-auto">
        <table className="w-full min-w-[1100px] border-collapse font-mono text-xs">
          <thead>
            <tr className="sticky top-0 z-10 border-b border-terminal-border bg-zinc-950 text-left text-[10px] uppercase tracking-wide text-zinc-500">
              <th className="px-3 py-2">Time</th>
              <th className="px-3 py-2" style={{ color: SERIES_META.spot.color }}>
                {spotLabel} · Value / Δ
              </th>
              <th
                className="px-3 py-2"
                style={{ color: SERIES_META.straddle.color }}
              >
                Combined · Value / Δ
              </th>
              <th className="px-3 py-2" style={{ color: SERIES_META.ce.color }}>
                Call · Value / Δ
              </th>
              <th className="px-3 py-2" style={{ color: SERIES_META.pe.color }}>
                Put · Value / Δ
              </th>
              <th className="px-3 py-2" style={{ color: SERIES_META.vix.color }}>
                India VIX · Value / Δ
              </th>
              <th className="px-3 py-2" style={{ color: SERIES_META.iv.color }}>
                ATM IV · Value / Δ
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((point, index) => (
              <tr
                key={`${point.ts}-${index}`}
                className="border-b border-terminal-border/70 last:border-0 hover:bg-zinc-900/50"
              >
                <td className="px-3 py-2 text-zinc-300">{point.t}</td>
                <BarValue
                  value={point.spot}
                  previous={index > 0 ? points[index - 1].spot : null}
                  decimals={1}
                />
                <BarValue
                  value={point.straddle}
                  previous={index > 0 ? points[index - 1].straddle : null}
                  decimals={2}
                />
                <BarValue
                  value={point.ce}
                  previous={index > 0 ? points[index - 1].ce : null}
                  decimals={2}
                />
                <BarValue
                  value={point.pe}
                  previous={index > 0 ? points[index - 1].pe : null}
                  decimals={2}
                />
                <BarValue
                  value={point.vix}
                  previous={index > 0 ? points[index - 1].vix : null}
                  decimals={2}
                />
                <BarValue
                  value={point.iv}
                  previous={index > 0 ? points[index - 1].iv : null}
                  decimals={2}
                  suffix="%"
                />
              </tr>
            ))}
            {!loading && points.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-zinc-600">
                  No session data for this date and timeframe.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
    </section>
  );
}

function BarValue({
  value,
  previous,
  decimals,
  suffix = "",
}: {
  value: number | null | undefined;
  previous: number | null | undefined;
  decimals: number;
  suffix?: string;
}) {
  if (value == null || !Number.isFinite(value)) {
    return <td className="px-3 py-2 text-zinc-700">—</td>;
  }
  const change =
    previous != null && Number.isFinite(previous) ? value - previous : null;
  const pct =
    change != null && previous != null && previous !== 0
      ? (change / previous) * 100
      : null;
  const up = change != null && change > 0;
  const down = change != null && change < 0;
  const sign = up ? "+" : "";
  const color = up ? "text-emerald-400" : down ? "text-red-400" : "text-zinc-400";
  return (
    <td className="px-3 py-2">
      <span className="text-zinc-200">{`${value.toFixed(decimals)}${suffix}`}</span>
      {change != null && (
        <span className={`ml-2 text-[10px] ${color}`}>
          {`${sign}${change.toFixed(decimals)}`}
          {pct == null ? "" : ` (${pct > 0 ? "+" : ""}${pct.toFixed(2)}%)`}
        </span>
      )}
    </td>
  );
}

function ChartFrame({
  label,
  color,
  note,
  loading,
  headerExtra,
  tall,
  children,
}: {
  label: string;
  color?: string;
  note?: string;
  loading?: boolean;
  headerExtra?: ReactNode;
  tall?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
      <div className="flex items-center justify-between gap-2 border-b border-terminal-border px-3 py-2">
        <span
          className="font-mono text-[11px] uppercase tracking-wider"
          style={{ color: color || "#71717a" }}
        >
          {label}
        </span>
        <div className="flex items-center gap-2">
          {headerExtra}
          {loading && (
            <span className="font-mono text-[11px] text-zinc-600">loading…</span>
          )}
        </div>
      </div>
      <div
        className={
          tall
            ? "h-[min(520px,70vh)] w-full min-h-[280px] p-1"
            : "aspect-[16/9] w-full min-h-[200px] p-1 lg:min-h-[240px]"
        }
      >
        {children}
      </div>
      {note && (
        <div className="border-t border-terminal-border px-3 py-1.5 font-mono text-[10px] text-zinc-600">
          {note}
        </div>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color: string;
}) {
  return (
    <div className="rounded-md border border-terminal-border bg-terminal-panel/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-0.5 font-mono text-sm" style={{ color }}>
        {value}
      </div>
    </div>
  );
}
