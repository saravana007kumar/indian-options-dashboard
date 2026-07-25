"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CandlestickShape, ChartTypeToggle } from "@/components/charts/Candlestick";
import { OiHeatmapSynced, useOiHeatRows } from "@/components/OiHeatmapTable";
import {
  buildSyncedPaneSeries,
  type ChartIntervalMin,
  type OiSnapLike,
  type SyncedPaneRow,
} from "@/lib/oi-aggregate";
import { formatNum, formatTimeIST } from "@/lib/utils";
import {
  Bar,
  Brush,
  CartesianGrid,
  ComposedChart,
  Line,
  Area,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type StrikeOiRow = {
  strike: number;
  callOi: number;
  putOi: number;
  callOiChg: number;
  putOiChg: number;
};

type Snap = OiSnapLike & { strikes?: StrikeOiRow[] };
type ChartRow = SyncedPaneRow & { time: string };

const YW = 52;
const RIGHT_LABEL = 64;
const OI_PROFILE_W = 112;
const MARGIN = { top: 8, right: RIGHT_LABEL, left: 0, bottom: 0 };

function compactOi(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : n > 0 ? "+" : "";
  if (abs >= 10_000_000) return `${sign}${(abs / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `${sign}${(abs / 100_000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

/** Horizontal CE/PE OI bars at strike prices — drawn inside the price chart. */
function OiProfileOverlay({
  strikes,
  yMin,
  yMax,
  mode,
}: {
  strikes: StrikeOiRow[];
  yMin: number;
  yMax: number;
  mode: "oi" | "change" | "both";
}) {
  const span = yMax - yMin || 1;
  const maxOi = Math.max(...strikes.flatMap((s) => [s.callOi, s.putOi]), 1);
  const maxChg = Math.max(
    ...strikes.flatMap((s) => [Math.abs(s.callOiChg), Math.abs(s.putOiChg)]),
    1
  );

  const visible = strikes.filter((s) => s.strike >= yMin && s.strike <= yMax);
  if (!visible.length) return null;

  return (
    <div
      className="pointer-events-none absolute inset-y-0 right-0 z-[5]"
      style={{ width: OI_PROFILE_W, paddingTop: MARGIN.top, paddingBottom: 4 }}
      aria-hidden
    >
      {visible.map((s) => {
        const topPct = ((yMax - s.strike) / span) * 100;
        const ceOiW = (s.callOi / maxOi) * 100;
        const peOiW = (s.putOi / maxOi) * 100;
        const ceChgW = (Math.abs(s.callOiChg) / maxChg) * 100;
        const peChgW = (Math.abs(s.putOiChg) / maxChg) * 100;
        const showOi = mode === "oi" || mode === "both";
        const showChg = mode === "change" || mode === "both";
        const rowH = showOi && showChg ? 7 : 9;

        return (
          <div
            key={s.strike}
            className="absolute left-0 right-1 flex -translate-y-1/2 flex-col justify-center gap-0.5"
            style={{ top: `${topPct}%` }}
            title={`${s.strike} · CE ${compactOi(s.callOi)} (Δ ${compactOi(s.callOiChg)}) · PE ${compactOi(s.putOi)} (Δ ${compactOi(s.putOiChg)})`}
          >
            {showOi && (
              <div className="flex items-center justify-end gap-0.5" style={{ height: rowH }}>
                <div
                  className="h-full rounded-sm bg-blue-500/75"
                  style={{ width: `${Math.max(ceOiW * 0.48, s.callOi > 0 ? 3 : 0)}%` }}
                />
                <div
                  className="h-full rounded-sm bg-purple-500/75"
                  style={{ width: `${Math.max(peOiW * 0.48, s.putOi > 0 ? 3 : 0)}%` }}
                />
              </div>
            )}
            {showChg && (
              <div className="flex items-center justify-end gap-0.5" style={{ height: rowH }}>
                <div
                  className={`h-full rounded-sm ${s.callOiChg >= 0 ? "bg-emerald-400/85" : "bg-rose-400/85"}`}
                  style={{ width: `${Math.max(ceChgW * 0.48, s.callOiChg !== 0 ? 3 : 0)}%` }}
                />
                <div
                  className={`h-full rounded-sm ${s.putOiChg >= 0 ? "bg-emerald-400/55" : "bg-rose-400/55"}`}
                  style={{ width: `${Math.max(peChgW * 0.48, s.putOiChg !== 0 ? 3 : 0)}%` }}
                />
              </div>
            )}
          </div>
        );
      })}
      <div className="absolute bottom-1 right-1 rounded bg-zinc-950/80 px-1 py-0.5 text-[9px] text-zinc-500">
        {mode !== "change" && (
          <>
            <span className="text-blue-400">CE</span>·<span className="text-purple-400">PE</span>
          </>
        )}
        {mode === "both" && " "}
        {mode !== "oi" && <span className="text-zinc-400">Δ</span>}
      </div>
    </div>
  );
}

/** Widen hl so every bar has visible pixel height on a large Y domain. */
function withVisibleHl<T extends { high: number; low: number; hl: [number, number] }>(
  rows: T[],
  minFrac = 0.015
): T[] {
  if (!rows.length) return rows;
  const hi = Math.max(...rows.map((r) => r.high));
  const lo = Math.min(...rows.map((r) => r.low));
  const minSpan = Math.max((hi - lo) * minFrac, Math.abs(hi) * 1e-6, 1);
  return rows.map((r) => {
    const span = r.high - r.low;
    if (span >= minSpan) return { ...r, hl: [r.low, r.high] as [number, number] };
    const mid = (r.high + r.low) / 2;
    return { ...r, hl: [mid - minSpan / 2, mid + minSpan / 2] as [number, number] };
  });
}

function PriceTooltip({
  active,
  payload,
  symbolLabel,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartRow }>;
  symbolLabel: string;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const up = d.close >= d.open;
  return (
    <div className="rounded border border-sky-500/35 bg-zinc-950/95 px-1.5 py-1 font-mono text-[10px] leading-snug shadow-lg">
      <div className="flex items-baseline gap-1.5">
        <span className="text-sky-300">{d.time.slice(0, 5)}</span>
        <span className={`font-semibold ${up ? "text-emerald-400" : "text-rose-400"}`}>
          {symbolLabel} {formatNum(d.close)}
        </span>
      </div>
      <p className="text-zinc-500">
        {formatNum(d.open)} / {formatNum(d.high)} / {formatNum(d.low)}
      </p>
      <p className="text-zinc-400">
        <span className="text-blue-400">CE {compactOi(d.callOiChange)}</span>
        {" · "}
        <span className="text-purple-400">PE {compactOi(d.putOiChange)}</span>
        {" · "}
        <span className={d.netOiFlow >= 0 ? "text-emerald-400" : "text-rose-400"}>
          N {compactOi(d.netOiFlow)}
        </span>
        {" · "}
        <span className={d.cumNetOi >= 0 ? "text-emerald-300" : "text-rose-300"}>
          Σ {compactOi(d.cumNetOi)}
        </span>
        {" · "}
        <span className="text-amber-300">{d.pcr.toFixed(2)}</span>
      </p>
    </div>
  );
}

function CumNetTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartRow & { open: number; close: number } }>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const up = d.close >= d.open;
  return (
    <div className="rounded border border-violet-500/35 bg-zinc-950/95 px-1.5 py-1 font-mono text-[10px] leading-snug shadow-lg">
      <div className="flex items-baseline gap-1.5">
        <span className="text-violet-300">{d.time.slice(0, 5)}</span>
        <span className={`font-semibold ${up ? "text-emerald-400" : "text-rose-400"}`}>
          Σ {compactOi(d.close)}
        </span>
      </div>
      <p className="text-zinc-500">
        bar {compactOi(d.netOiFlow)} · O {compactOi(d.open)}
      </p>
    </div>
  );
}

export function NiftySpotChart({
  snapshots,
  symbolLabel = "Nifty",
  strikeStep = 50,
}: {
  snapshots: Snap[];
  symbolLabel?: string;
  strikeStep?: number;
}) {
  const [chartType, setChartType] = useState<"line" | "candle">("candle");
  const [intervalMin, setIntervalMin] = useState<ChartIntervalMin>(5);
  const [showCumNet, setShowCumNet] = useState(true);
  const [showOi, setShowOi] = useState(true);
  const [showOiChange, setShowOiChange] = useState(false);
  const [showPtLevels, setShowPtLevels] = useState(true);
  const [ptLevelColor, setPtLevelColor] = useState("#38bdf8");
  const [ptLevelWidth, setPtLevelWidth] = useState(1.5);
  const [ptLevelOpacity, setPtLevelOpacity] = useState(0.85);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const indicatorsRef = useRef<HTMLDivElement>(null);
  const [brush, setBrush] = useState<{ startIndex: number; endIndex: number } | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!indicatorsOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!indicatorsRef.current?.contains(e.target as Node)) setIndicatorsOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [indicatorsOpen]);

  const data: ChartRow[] = useMemo(() => {
    return buildSyncedPaneSeries(snapshots, intervalMin).map((r) => ({
      ...r,
      time: formatTimeIST(r.timestamp),
    }));
  }, [snapshots, intervalMin]);

  const oiAll = useOiHeatRows(snapshots, intervalMin);

  useEffect(() => {
    setBrush(null);
    setHoverIndex(null);
  }, [intervalMin, snapshots.length]);

  const start = brush?.startIndex ?? 0;
  const end = brush?.endIndex ?? Math.max(0, data.length - 1);
  const view = useMemo(
    () => withVisibleHl(data.slice(start, end + 1)),
    [data, start, end]
  );
  const oiView = useMemo(() => oiAll.slice(start, end + 1), [oiAll, start, end]);

  /** Remap so CandlestickShape reads cumulative OHLC; widen hl for visibility. */
  const cumView = useMemo(
    () =>
      withVisibleHl(
        view.map((d) => ({
          ...d,
          open: d.cumNetOpen,
          high: d.cumNetHigh,
          low: d.cumNetLow,
          close: d.cumNetClose,
          hl: d.cumNetHl,
        })),
        0.02
      ),
    [view]
  );

  const cumYDomain = useMemo(() => {
    if (!cumView.length) return [-1, 1] as [number, number];
    const highs = cumView.map((d) => d.high);
    const lows = cumView.map((d) => d.low);
    const hi = Math.max(...highs, 0);
    const lo = Math.min(...lows, 0);
    const pad = Math.max((hi - lo) * 0.08, 1);
    return [lo - pad, hi + pad] as [number, number];
  }, [cumView]);

  const { yMin, yMax, ptLevels, dayOpen, dayHigh, dayLow, last, change, changePct } = useMemo(() => {
    if (!snapshots.length) {
      return {
        yMin: 0,
        yMax: 1,
        ptLevels: [] as number[],
        dayOpen: 0,
        dayHigh: 0,
        dayLow: 0,
        last: 0,
        change: 0,
        changePct: 0,
      };
    }
    const spots = snapshots.map((s) => s.niftySpot);
    const dayOpen = spots[0];
    const dayHigh = Math.max(...spots);
    const dayLow = Math.min(...spots);
    const last = spots[spots.length - 1];
    const change = last - dayOpen;
    const changePct = dayOpen ? (change / dayOpen) * 100 : 0;
    const yMin = Math.floor(dayLow / strikeStep) * strikeStep - strikeStep / 2;
    const yMax = Math.ceil(dayHigh / strikeStep) * strikeStep + strikeStep / 2;
    const start = Math.ceil(yMin / strikeStep) * strikeStep;
    const end = Math.floor(yMax / strikeStep) * strikeStep;
    const ptLevels: number[] = [];
    for (let p = start; p <= end; p += strikeStep) ptLevels.push(p);
    return { yMin, yMax, ptLevels, dayOpen, dayHigh, dayLow, last, change, changePct };
  }, [snapshots, strikeStep]);

  const activeIndicatorCount =
    (showPtLevels ? 1 : 0) +
    (showCumNet ? 1 : 0) +
    (showOi ? 1 : 0) +
    (showOiChange ? 1 : 0);

  const profileStrikes = useMemo((): StrikeOiRow[] => {
    // Prefer hovered bar's nearest snapshot; else latest with strikes
    let src: Snap | undefined;
    if (hoverIndex != null && view[hoverIndex]) {
      const t = new Date(view[hoverIndex].timestamp).getTime();
      let best = snapshots[0];
      let bestDiff = Infinity;
      for (const s of snapshots) {
        if (!s.strikes?.length) continue;
        const d = Math.abs(new Date(s.timestamp).getTime() - t);
        if (d < bestDiff) {
          bestDiff = d;
          best = s;
        }
      }
      src = best;
    } else {
      for (let i = snapshots.length - 1; i >= 0; i--) {
        if (snapshots[i].strikes?.length) {
          src = snapshots[i];
          break;
        }
      }
    }
    return (src?.strikes || []).map((s) => ({
      strike: s.strike,
      callOi: s.callOi,
      putOi: s.putOi,
      callOiChg: s.callOiChg ?? 0,
      putOiChg: s.putOiChg ?? 0,
    }));
  }, [snapshots, hoverIndex, view]);

  const oiProfileMode =
    showOi && showOiChange ? "both" : showOi ? "oi" : showOiChange ? "change" : null;

  const chartMargin = useMemo(
    () => ({
      ...MARGIN,
      right: oiProfileMode ? OI_PROFILE_W : RIGHT_LABEL,
    }),
    [oiProfileMode]
  );

  if (!snapshots.length) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 pb-2">
        <div>
          <CardTitle>{symbolLabel} Spot — Intraday</CardTitle>
          <p className="mt-1 font-mono text-2xl font-semibold text-zinc-100">
            {formatNum(last)}
            <span
              className={`ml-2 text-sm ${change >= 0 ? "text-emerald-400" : "text-red-400"}`}
            >
              {change >= 0 ? "+" : ""}
              {change.toFixed(1)} ({changePct >= 0 ? "+" : ""}
              {changePct.toFixed(2)}%)
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ChartTypeToggle value={chartType} onChange={setChartType} />
          <div className="flex rounded-md border border-terminal-border p-0.5 text-xs">
            {([3, 5, 15] as ChartIntervalMin[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setIntervalMin(m)}
                className={`rounded px-2.5 py-1 font-medium ${
                  intervalMin === m
                    ? "bg-zinc-700 text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {m}m
              </button>
            ))}
          </div>
          <div className="relative" ref={indicatorsRef}>
            <button
              type="button"
              onClick={() => setIndicatorsOpen((o) => !o)}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                indicatorsOpen || activeIndicatorCount > 0
                  ? "border-zinc-600 bg-zinc-800 text-zinc-100"
                  : "border-terminal-border text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Indicators
              <span className="rounded bg-zinc-700 px-1 font-mono text-[10px] text-zinc-300">
                {activeIndicatorCount}
              </span>
              <span className="text-zinc-500">▾</span>
            </button>
            {indicatorsOpen && (
              <div className="absolute right-0 z-50 mt-1 w-[220px] rounded-md border border-terminal-border bg-zinc-950 py-1 shadow-xl">
                <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-900">
                  <input
                    type="checkbox"
                    checked={showPtLevels}
                    onChange={(e) => setShowPtLevels(e.target.checked)}
                    className="accent-sky-500"
                  />
                  {strikeStep}pt levels
                </label>
                {showPtLevels && (
                  <div className="space-y-2 border-t border-white/5 px-3 py-2">
                    <label className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                      Colour
                      <input
                        type="color"
                        value={ptLevelColor}
                        onChange={(e) => setPtLevelColor(e.target.value)}
                        className="h-6 w-8 cursor-pointer rounded border border-zinc-700 bg-transparent p-0"
                      />
                    </label>
                    <label className="block text-[10px] text-zinc-400">
                      Width
                      <span className="ml-1 font-mono text-zinc-300">{ptLevelWidth.toFixed(1)}</span>
                      <input
                        type="range"
                        min={0.5}
                        max={4}
                        step={0.25}
                        value={ptLevelWidth}
                        onChange={(e) => setPtLevelWidth(Number(e.target.value))}
                        className="mt-1 w-full accent-sky-500"
                      />
                    </label>
                    <label className="block text-[10px] text-zinc-400">
                      Opacity
                      <span className="ml-1 font-mono text-zinc-300">
                        {Math.round(ptLevelOpacity * 100)}%
                      </span>
                      <input
                        type="range"
                        min={0.2}
                        max={1}
                        step={0.05}
                        value={ptLevelOpacity}
                        onChange={(e) => setPtLevelOpacity(Number(e.target.value))}
                        className="mt-1 w-full accent-sky-500"
                      />
                    </label>
                  </div>
                )}
                <label className="flex cursor-pointer items-center gap-2 border-t border-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-900">
                  <input
                    type="checkbox"
                    checked={showOi}
                    onChange={(e) => setShowOi(e.target.checked)}
                    className="accent-blue-500"
                  />
                  OI bars (in chart)
                </label>
                <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-900">
                  <input
                    type="checkbox"
                    checked={showOiChange}
                    onChange={(e) => setShowOiChange(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  OI Δ bars (in chart)
                </label>
                <label className="flex cursor-pointer items-center gap-2 border-t border-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-900">
                  <input
                    type="checkbox"
                    checked={showCumNet}
                    onChange={(e) => setShowCumNet(e.target.checked)}
                    className="accent-violet-500"
                  />
                  Cum Net OI
                </label>
              </div>
            )}
          </div>
          <div className="flex gap-3 text-xs text-zinc-500">
            <span>
              O <span className="font-mono text-zinc-300">{formatNum(dayOpen)}</span>
            </span>
            <span>
              H <span className="font-mono text-emerald-400">{formatNum(dayHigh)}</span>
            </span>
            <span>
              L <span className="font-mono text-red-400">{formatNum(dayLow)}</span>
            </span>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-0 pt-0">
        <div className="relative h-[320px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              syncId="spot-cum-oi"
              syncMethod="index"
              data={view}
              margin={chartMargin}
              barCategoryGap="8%"
              onMouseMove={(state) => {
                const idx =
                  state?.activeTooltipIndex != null ? Number(state.activeTooltipIndex) : null;
                setHoverIndex(Number.isFinite(idx as number) ? (idx as number) : null);
              }}
              onMouseLeave={() => setHoverIndex(null)}
            >
              <defs>
                <linearGradient id="spotFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#22c55e" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="#22c55e" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis dataKey="id" type="category" allowDuplicatedCategory={false} hide />
              <YAxis
                yAxisId="spot"
                domain={[yMin, yMax]}
                width={YW}
                tick={{ fill: "#71717a", fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => `${(v / 1000).toFixed(1)}k`}
              />
              <Tooltip
                content={<PriceTooltip symbolLabel={symbolLabel} />}
                cursor={{
                  stroke: "#38bdf8",
                  strokeWidth: 1,
                  strokeDasharray: "4 2",
                }}
                isAnimationActive={false}
                offset={10}
                wrapperStyle={{ zIndex: 40, outline: "none" }}
              />
              <ReferenceLine
                yAxisId="spot"
                y={dayOpen}
                stroke="#eab308"
                strokeDasharray="4 4"
                strokeOpacity={0.4}
              />
              {showPtLevels &&
                ptLevels.map((lvl) => {
                  const major = lvl % (strikeStep * 2) === 0;
                  return (
                    <ReferenceLine
                      key={`pt-${lvl}`}
                      yAxisId="spot"
                      y={lvl}
                      stroke={ptLevelColor}
                      strokeWidth={major ? ptLevelWidth + 0.5 : ptLevelWidth}
                      strokeOpacity={ptLevelOpacity}
                      strokeDasharray={major ? undefined : "4 3"}
                      ifOverflow="extendDomain"
                      label={
                        major
                          ? {
                              value: String(lvl),
                              position: "insideTopRight",
                              fill: ptLevelColor,
                              fontSize: 10,
                              opacity: ptLevelOpacity,
                            }
                          : undefined
                      }
                    />
                  );
                })}
              {hoverIndex != null && view[hoverIndex] && (
                <ReferenceLine
                  yAxisId="spot"
                  x={view[hoverIndex].id}
                  stroke="#38bdf8"
                  strokeWidth={1}
                  strokeDasharray="3 2"
                  strokeOpacity={0.7}
                />
              )}
              {chartType === "candle" ? (
                <Bar
                  yAxisId="spot"
                  dataKey="hl"
                  isAnimationActive={false}
                  maxBarSize={14}
                  shape={<CandlestickShape />}
                />
              ) : (
                <Area
                  yAxisId="spot"
                  type="monotone"
                  dataKey="spot"
                  stroke="#22c55e"
                  strokeWidth={2}
                  fill="url(#spotFill)"
                  dot={false}
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
          {oiProfileMode && profileStrikes.length > 0 && (
            <OiProfileOverlay
              strikes={profileStrikes}
              yMin={yMin}
              yMax={yMax}
              mode={oiProfileMode}
            />
          )}
        </div>

        {showCumNet && (
          <div className="relative h-[140px] border-t border-terminal-border">
            <div className="pointer-events-none absolute left-[56px] top-1 z-10 rounded bg-zinc-950/70 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-violet-300/90">
              Cum Net OI
              {cumView.length > 0 && (
                <span className="ml-2 font-mono normal-case text-zinc-400">
                  {compactOi(cumView[cumView.length - 1].close)}
                </span>
              )}
            </div>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                syncId="spot-cum-oi"
                syncMethod="index"
                data={cumView}
                margin={MARGIN}
                barCategoryGap="8%"
                onMouseMove={(state) => {
                  const idx =
                    state?.activeTooltipIndex != null ? Number(state.activeTooltipIndex) : null;
                  setHoverIndex(Number.isFinite(idx as number) ? (idx as number) : null);
                }}
                onMouseLeave={() => setHoverIndex(null)}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="id" type="category" allowDuplicatedCategory={false} hide />
                <YAxis
                  domain={cumYDomain}
                  width={YW}
                  tick={{ fill: "#a78bfa", fontSize: 9 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => compactOi(Number(v))}
                />
                <Tooltip
                  content={<CumNetTooltip />}
                  cursor={{
                    stroke: "#a78bfa",
                    strokeWidth: 1,
                    strokeDasharray: "4 2",
                  }}
                  isAnimationActive={false}
                  offset={10}
                  wrapperStyle={{ zIndex: 40, outline: "none" }}
                />
                <ReferenceLine y={0} stroke="#52525b" strokeWidth={1} strokeDasharray="3 3" />
                {hoverIndex != null && cumView[hoverIndex] && (
                  <ReferenceLine
                    x={cumView[hoverIndex].id}
                    stroke="#a78bfa"
                    strokeWidth={1}
                    strokeDasharray="3 2"
                    strokeOpacity={0.7}
                  />
                )}
                <Bar
                  dataKey="hl"
                  isAnimationActive={false}
                  maxBarSize={14}
                  shape={<CandlestickShape />}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Old OI heatmap + metric picker, zoomed by brush */}
        <OiHeatmapSynced
          enriched={oiView}
          labelW={YW}
          rightLabelW={RIGHT_LABEL}
          hoverIndex={hoverIndex}
          onHover={setHoverIndex}
          fillPlot
        />

        {/* Range scrollbar — zooms price + OI together */}
        <div className="relative h-[40px] border-t border-terminal-border pt-1">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ ...MARGIN, top: 0, bottom: 0 }}>
              <XAxis dataKey="id" hide type="category" allowDuplicatedCategory={false} />
              <YAxis width={YW} hide domain={["dataMin", "dataMax"]} />
              <Line
                type="monotone"
                dataKey="spot"
                stroke="#334155"
                strokeWidth={1}
                dot={false}
                isAnimationActive={false}
              />
              <Brush
                dataKey="id"
                height={26}
                stroke="#475569"
                fill="#0f172a"
                travellerWidth={10}
                startIndex={start}
                endIndex={end}
                tickFormatter={() => ""}
                onChange={(r) => {
                  if (
                    r &&
                    typeof r.startIndex === "number" &&
                    typeof r.endIndex === "number"
                  ) {
                    setBrush({ startIndex: r.startIndex, endIndex: r.endIndex });
                  }
                }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
