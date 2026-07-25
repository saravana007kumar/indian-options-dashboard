"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type Ohlc = { o: number; h: number; l: number; c: number };

export type OverlayRow = {
  t: string;
  spot?: number | null;
  straddle?: number | null;
  ce?: number | null;
  pe?: number | null;
  vix?: number | null;
  iv?: number | null;
  spotN?: number | null;
  straddleN?: number | null;
  ceN?: number | null;
  peN?: number | null;
  vixN?: number | null;
  ivN?: number | null;
  spotOhlc?: Ohlc | null;
  straddleOhlc?: Ohlc | null;
  ceOhlc?: Ohlc | null;
  peOhlc?: Ohlc | null;
  vixOhlc?: Ohlc | null;
  ivOhlc?: Ohlc | null;
  spotOhlcN?: Ohlc | null;
  straddleOhlcN?: Ohlc | null;
  ceOhlcN?: Ohlc | null;
  peOhlcN?: Ohlc | null;
  vixOhlcN?: Ohlc | null;
  ivOhlcN?: Ohlc | null;
};

export type SeriesKey = "spot" | "straddle" | "ce" | "pe" | "vix" | "iv";
export type ChartStyle = "line" | "markers" | "column" | "candle" | "bar";
export type ZoomRange = { start: number; end: number };

export const SERIES_META: Record<
  SeriesKey,
  {
    label: string;
    color: string;
    absKey: SeriesKey;
    normKey: string;
    ohlcKey: string;
    ohlcNormKey: string;
  }
> = {
  spot: {
    label: "Nifty / Spot",
    color: "#38bdf8",
    absKey: "spot",
    normKey: "spotN",
    ohlcKey: "spotOhlc",
    ohlcNormKey: "spotOhlcN",
  },
  straddle: {
    label: "Combined Premium",
    color: "#a78bfa",
    absKey: "straddle",
    normKey: "straddleN",
    ohlcKey: "straddleOhlc",
    ohlcNormKey: "straddleOhlcN",
  },
  ce: {
    label: "Call Premium",
    color: "#ef4444",
    absKey: "ce",
    normKey: "ceN",
    ohlcKey: "ceOhlc",
    ohlcNormKey: "ceOhlcN",
  },
  pe: {
    label: "Put Premium",
    color: "#22c55e",
    absKey: "pe",
    normKey: "peN",
    ohlcKey: "peOhlc",
    ohlcNormKey: "peOhlcN",
  },
  vix: {
    label: "India VIX",
    color: "#fbbf24",
    absKey: "vix",
    normKey: "vixN",
    ohlcKey: "vixOhlc",
    ohlcNormKey: "vixOhlcN",
  },
  iv: {
    label: "ATM IV %",
    color: "#34d399",
    absKey: "iv",
    normKey: "ivN",
    ohlcKey: "ivOhlc",
    ohlcNormKey: "ivOhlcN",
  },
};

const UP = "#22c55e";
const DOWN = "#ef4444";

function extent(vals: number[]): [number, number] {
  if (!vals.length) return [0, 1];
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || Math.abs(hi) * 0.05 || 1;
  return [lo - span * 0.05, hi + span * 0.05];
}

function buildPath(
  ys: (number | null)[],
  xOf: (i: number) => number,
  yOf: (v: number) => number
): string {
  let d = "";
  let pen = false;
  for (let i = 0; i < ys.length; i++) {
    const v = ys[i];
    if (v == null || !Number.isFinite(v)) {
      pen = false;
      continue;
    }
    const x = xOf(i);
    const y = yOf(v);
    d += pen ? ` L ${x.toFixed(1)} ${y.toFixed(1)}` : `M ${x.toFixed(1)} ${y.toFixed(1)}`;
    pen = true;
  }
  return d;
}

function readVal(row: OverlayRow, key: SeriesKey, mode: "absolute" | "normalized") {
  const meta = SERIES_META[key];
  const k = mode === "normalized" ? meta.normKey : meta.absKey;
  const raw = (row as Record<string, unknown>)[k];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function readOhlc(
  row: OverlayRow,
  key: SeriesKey,
  mode: "absolute" | "normalized"
): Ohlc | null {
  const meta = SERIES_META[key];
  const k = mode === "normalized" ? meta.ohlcNormKey : meta.ohlcKey;
  const raw = (row as Record<string, unknown>)[k];
  if (
    raw &&
    typeof raw === "object" &&
    typeof (raw as Ohlc).o === "number" &&
    typeof (raw as Ohlc).h === "number" &&
    typeof (raw as Ohlc).l === "number" &&
    typeof (raw as Ohlc).c === "number"
  ) {
    return raw as Ohlc;
  }
  return null;
}

function clampZoom(start: number, end: number, n: number): ZoomRange {
  const maxI = Math.max(0, n - 1);
  let s = Math.max(0, Math.min(start, maxI));
  let e = Math.max(0, Math.min(end, maxI));
  if (e < s) [s, e] = [e, s];
  if (e - s < 2 && maxI >= 2) {
    e = Math.min(maxI, s + 2);
    s = Math.max(0, e - 2);
  }
  return { start: s, end: e };
}

export function OverlaySvgChart({
  data,
  mode,
  visible,
  height = 480,
  seriesFilter,
  title,
  cursorIndex = null,
  onCursorChange,
  showSecondaryAxis = true,
  chartStyle = "line",
  zoomRange = null,
  onZoomChange,
  enableZoom = true,
}: {
  data: OverlayRow[];
  mode: "absolute" | "normalized";
  visible: Record<SeriesKey, boolean>;
  height?: number;
  seriesFilter?: SeriesKey[];
  title?: string;
  cursorIndex?: number | null;
  onCursorChange?: (index: number | null) => void;
  showSecondaryAxis?: boolean;
  chartStyle?: ChartStyle;
  zoomRange?: ZoomRange | null;
  onZoomChange?: (range: ZoomRange | null) => void;
  enableZoom?: boolean;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{
    mode: "pan" | "brush";
    startX: number;
    startZoom: ZoomRange;
    brushTo?: number;
  } | null>(null);
  const [brush, setBrush] = useState<{ a: number; b: number } | null>(null);
  const [localZoom, setLocalZoom] = useState<ZoomRange | null>(null);

  const keys = (seriesFilter || (Object.keys(SERIES_META) as SeriesKey[])).filter(
    (k) => visible[k]
  );
  const single = keys.length === 1;
  const candles = chartStyle === "candle";
  const ohlcBars = chartStyle === "bar";
  const columns = chartStyle === "column";
  const markers = chartStyle === "markers";
  const ohlcMode = candles || ohlcBars;

  const controlled = onZoomChange != null;
  const zoom = controlled ? zoomRange : localZoom;

  useEffect(() => {
    setLocalZoom(null);
  }, [data.length]);

  const setZoom = (next: ZoomRange | null) => {
    if (controlled) onZoomChange?.(next);
    else setLocalZoom(next);
  };

  const view = useMemo(() => {
    const n = data.length;
    if (!n) return { start: 0, end: 0, rows: [] as OverlayRow[], offset: 0 };
    if (!zoom) return { start: 0, end: n - 1, rows: data, offset: 0 };
    const z = clampZoom(zoom.start, zoom.end, n);
    return {
      start: z.start,
      end: z.end,
      rows: data.slice(z.start, z.end + 1),
      offset: z.start,
    };
  }, [data, zoom]);

  const layout = useMemo(() => {
    const rows = view.rows;
    const W = 1000;
    const H = height;
    const pad = {
      top: title ? 34 : 22,
      right: single || mode === "normalized" || !showSecondaryAxis ? 44 : 80,
      bottom: 30,
      left: 56,
    };
    const innerW = W - pad.left - pad.right;
    const innerH = H - pad.top - pad.bottom;
    const n = Math.max(rows.length - 1, 1);
    const xOf = (i: number) => pad.left + (i / n) * innerW;
    const barW = Math.max(2, Math.min(16, (innerW / Math.max(rows.length, 1)) * 0.7));

    const seriesVals: Record<SeriesKey, (number | null)[]> = {
      spot: rows.map((r) => readVal(r, "spot", mode)),
      straddle: rows.map((r) => readVal(r, "straddle", mode)),
      ce: rows.map((r) => readVal(r, "ce", mode)),
      pe: rows.map((r) => readVal(r, "pe", mode)),
      vix: rows.map((r) => readVal(r, "vix", mode)),
      iv: rows.map((r) => readVal(r, "iv", mode)),
    };

    const ohlcVals: Record<SeriesKey, (Ohlc | null)[]> = {
      spot: rows.map((r) => readOhlc(r, "spot", mode)),
      straddle: rows.map((r) => readOhlc(r, "straddle", mode)),
      ce: rows.map((r) => readOhlc(r, "ce", mode)),
      pe: rows.map((r) => readOhlc(r, "pe", mode)),
      vix: rows.map((r) => readOhlc(r, "vix", mode)),
      iv: rows.map((r) => readOhlc(r, "iv", mode)),
    };

    const extentFor = (key: SeriesKey): number[] => {
      if (ohlcMode) {
        return ohlcVals[key].flatMap((c) => (c ? [c.h, c.l, c.o, c.c] : []));
      }
      return seriesVals[key].filter((v): v is number => v != null);
    };

    let shared: [number, number] | null = null;
    if (mode === "normalized" || single) {
      shared = extent(keys.flatMap((k) => extentFor(k)));
    }

    const domains: Record<SeriesKey, [number, number]> = {
      spot: shared || extent(extentFor("spot")),
      straddle: shared || extent(extentFor("straddle")),
      ce: shared || extent([...extentFor("ce"), ...extentFor("pe"), ...extentFor("straddle")]),
      pe: shared || extent([...extentFor("ce"), ...extentFor("pe"), ...extentFor("straddle")]),
      vix: shared || extent([...extentFor("vix"), ...extentFor("iv")]),
      iv: shared || extent([...extentFor("vix"), ...extentFor("iv")]),
    };

    if (columns && mode === "normalized") {
      for (const k of keys) {
        const [lo, hi] = domains[k];
        domains[k] = [Math.min(lo, 0), Math.max(hi, 0)];
      }
      if (shared) {
        shared = [Math.min(shared[0], 0), Math.max(shared[1], 0)];
      }
    }

    const domainFor = (key: SeriesKey): [number, number] => {
      if (shared) return shared;
      if (key === "iv" || key === "vix") return domains.vix;
      if (key === "ce" || key === "pe" || key === "straddle") return domains.ce;
      return domains[key];
    };

    const yOf = (key: SeriesKey, v: number) => {
      const [a, b] = domainFor(key);
      return pad.top + (1 - (v - a) / (b - a || 1)) * innerH;
    };

    const paths: Partial<Record<SeriesKey, string>> = {};
    if (!ohlcMode && !columns) {
      for (const k of keys) {
        paths[k] = buildPath(seriesVals[k], xOf, (v) => yOf(k, v));
      }
    }

    const leftDomain = domainFor(keys[0] || "spot");
    const rightDomain = domains.straddle;
    const tickCount = 5;
    const mkTicks = (dom: [number, number]) =>
      Array.from({ length: tickCount }, (_, i) => {
        const t = i / (tickCount - 1);
        return {
          v: dom[0] + t * (dom[1] - dom[0]),
          y: pad.top + (1 - t) * innerH,
        };
      });

    const xLabels: { x: number; label: string }[] = [];
    const step = Math.max(1, Math.floor(rows.length / 7));
    for (let i = 0; i < rows.length; i += step) {
      xLabels.push({ x: xOf(i), label: rows[i]?.t || "" });
    }
    if (rows.length > 1) {
      xLabels.push({
        x: xOf(rows.length - 1),
        label: rows[rows.length - 1]?.t || "",
      });
    }

    const baseKey = keys[0] || "spot";
    const colBaseY = columns
      ? yOf(baseKey, mode === "normalized" ? 0 : domainFor(baseKey)[0])
      : null;

    return {
      W,
      H,
      pad,
      innerW,
      barW,
      xOf,
      yOf,
      paths,
      ohlcVals,
      seriesVals,
      leftTicks: mkTicks(leftDomain),
      rightTicks: mkTicks(rightDomain),
      xLabels,
      leftColor: single ? SERIES_META[keys[0]].color : "#38bdf8",
      zeroY: colBaseY,
    };
  }, [
    view.rows,
    mode,
    height,
    title,
    showSecondaryAxis,
    candles,
    ohlcBars,
    columns,
    ohlcMode,
    keys.join(","),
    visible.spot,
    visible.straddle,
    visible.vix,
    visible.iv,
    single,
    mode,
  ]);

  function localIndexFromClientX(clientX: number): number | null {
    const el = svgRef.current;
    if (!el || !view.rows.length) return null;
    const rect = el.getBoundingClientRect();
    const svgX = ((clientX - rect.left) / Math.max(rect.width, 1)) * layout.W;
    const rel = (svgX - layout.pad.left) / layout.innerW;
    if (rel < -0.02 || rel > 1.02) return null;
    return Math.round(
      Math.min(1, Math.max(0, rel)) * Math.max(view.rows.length - 1, 0)
    );
  }

  function absoluteIndex(clientX: number): number | null {
    const local = localIndexFromClientX(clientX);
    if (local == null) return null;
    return view.offset + local;
  }

  function zoomAt(centerAbs: number, factor: number) {
    if (!enableZoom || data.length < 4) return;
    const cur = zoom || { start: 0, end: data.length - 1 };
    const span = cur.end - cur.start;
    const nextSpan = Math.max(3, Math.min(data.length - 1, Math.round(span * factor)));
    const ratio = (centerAbs - cur.start) / Math.max(span, 1);
    const start = Math.round(centerAbs - nextSpan * ratio);
    const clamped = clampZoom(start, start + nextSpan, data.length);
    if (clamped.start === 0 && clamped.end === data.length - 1) setZoom(null);
    else setZoom(clamped);
  }

  if (!data.length) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-zinc-500">
        No points
      </div>
    );
  }

  const {
    W,
    H,
    pad,
    paths,
    ohlcVals,
    seriesVals,
    barW,
    leftTicks,
    rightTicks,
    xLabels,
    leftColor,
    xOf,
    yOf,
    zeroY,
  } = layout;

  const localCursor =
    cursorIndex != null && cursorIndex >= view.start && cursorIndex <= view.end
      ? cursorIndex - view.offset
      : null;
  const cursorX = localCursor != null ? xOf(localCursor) : null;
  const cursorRow = cursorIndex != null ? data[cursorIndex] : null;
  const zoomed = zoom != null && !(zoom.start === 0 && zoom.end === data.length - 1);

  return (
    <div className="relative h-full w-full">
      {enableZoom && (
        <div className="absolute right-1 top-1 z-10 flex gap-0.5">
          <button
            type="button"
            title="Zoom in (scroll up)"
            onClick={() =>
              zoomAt(
                cursorIndex ?? Math.round((view.start + view.end) / 2),
                0.6
              )
            }
            className="rounded border border-zinc-700 bg-zinc-950/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-zinc-800"
          >
            +
          </button>
          <button
            type="button"
            title="Zoom out"
            onClick={() =>
              zoomAt(
                cursorIndex ?? Math.round((view.start + view.end) / 2),
                1.6
              )
            }
            className="rounded border border-zinc-700 bg-zinc-950/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-zinc-800"
          >
            −
          </button>
          <button
            type="button"
            title="Reset zoom"
            disabled={!zoomed}
            onClick={() => setZoom(null)}
            className="rounded border border-zinc-700 bg-zinc-950/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-30"
          >
            Reset
          </button>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="h-full w-full touch-none"
        role="img"
        aria-label={title || "Chart"}
        onWheel={(e) => {
          if (!enableZoom) return;
          e.preventDefault();
          const abs = absoluteIndex(e.clientX);
          zoomAt(abs ?? Math.round((view.start + view.end) / 2), e.deltaY > 0 ? 1.25 : 0.75);
        }}
        onMouseDown={(e) => {
          if (!enableZoom) return;
          const abs = absoluteIndex(e.clientX);
          if (abs == null) return;
          if (e.shiftKey) {
            dragRef.current = {
              mode: "brush",
              startX: e.clientX,
              startZoom: zoom || { start: 0, end: data.length - 1 },
              brushTo: abs,
            };
            setBrush({ a: abs, b: abs });
          } else if (zoomed || e.altKey) {
            dragRef.current = {
              mode: "pan",
              startX: e.clientX,
              startZoom: zoom || { start: 0, end: data.length - 1 },
            };
          }
        }}
        onMouseMove={(e) => {
          const drag = dragRef.current;
          if (drag?.mode === "pan") {
            const el = svgRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            const dx = e.clientX - drag.startX;
            const barsVisible = Math.max(1, drag.startZoom.end - drag.startZoom.start);
            const delta = Math.round((-dx / Math.max(rect.width, 1)) * barsVisible);
            const span = drag.startZoom.end - drag.startZoom.start;
            setZoom(
              clampZoom(
                drag.startZoom.start + delta,
                drag.startZoom.start + delta + span,
                data.length
              )
            );
            return;
          }
          if (drag?.mode === "brush") {
            const abs = absoluteIndex(e.clientX);
            if (abs == null) return;
            drag.brushTo = abs;
            setBrush({ a: view.offset + (localIndexFromClientX(drag.startX) ?? 0), b: abs });
            // fix brush a to absolute from start
            const startAbs = absoluteIndex(drag.startX);
            if (startAbs != null) setBrush({ a: startAbs, b: abs });
            return;
          }
          onCursorChange?.(absoluteIndex(e.clientX));
        }}
        onMouseUp={() => {
          const drag = dragRef.current;
          dragRef.current = null;
          if (drag?.mode === "brush" && brush) {
            const s = Math.min(brush.a, brush.b);
            const e = Math.max(brush.a, brush.b);
            if (e - s >= 2) setZoom(clampZoom(s, e, data.length));
            setBrush(null);
          }
        }}
        onMouseLeave={() => {
          dragRef.current = null;
          setBrush(null);
          onCursorChange?.(null);
        }}
        onDoubleClick={() => enableZoom && setZoom(null)}
      >
        {title && (
          <text
            x={pad.left}
            y={16}
            fill={leftColor}
            fontSize={12}
            fontFamily="ui-monospace, monospace"
            fontWeight={600}
          >
            {title}
          </text>
        )}

        {leftTicks.map((t, i) => (
          <line
            key={`g-${i}`}
            x1={pad.left}
            x2={W - pad.right}
            y1={t.y}
            y2={t.y}
            stroke="#3f3f46"
            strokeDasharray="3 3"
          />
        ))}

        <line
          x1={pad.left}
          x2={pad.left}
          y1={pad.top}
          y2={H - pad.bottom}
          stroke={leftColor}
          strokeWidth={1}
        />
        {leftTicks.map((t, i) => (
          <text
            key={`lt-${i}`}
            x={pad.left - 6}
            y={t.y + 3}
            textAnchor="end"
            fill={leftColor}
            fontSize={10}
            fontFamily="ui-monospace, monospace"
          >
            {mode === "normalized" ? `${t.v.toFixed(1)}%` : t.v.toFixed(single ? 2 : 0)}
          </text>
        ))}

        {!single && mode === "absolute" && showSecondaryAxis && (
          <>
            <line
              x1={W - pad.right + 4}
              x2={W - pad.right + 4}
              y1={pad.top}
              y2={H - pad.bottom}
              stroke="#a78bfa"
              strokeWidth={1}
            />
            {rightTicks.map((t, i) => (
              <text
                key={`rt-${i}`}
                x={W - pad.right + 10}
                y={t.y + 3}
                textAnchor="start"
                fill="#a78bfa"
                fontSize={10}
                fontFamily="ui-monospace, monospace"
              >
                {t.v.toFixed(0)}
              </text>
            ))}
          </>
        )}

        {xLabels.map((l, i) => (
          <text
            key={`xl-${i}`}
            x={l.x}
            y={H - 8}
            textAnchor="middle"
            fill="#a1a1aa"
            fontSize={9}
            fontFamily="ui-monospace, monospace"
          >
            {l.label}
          </text>
        ))}

        {/* Line / markers */}
        {(chartStyle === "line" || markers) &&
          keys.map((k) =>
            paths[k] ? (
              <path
                key={`p-${k}`}
                d={paths[k]}
                fill="none"
                stroke={SERIES_META[k].color}
                strokeWidth={2.25}
                strokeLinejoin="round"
                strokeLinecap="round"
                strokeDasharray={k === "vix" && chartStyle === "line" ? "6 4" : undefined}
              />
            ) : null
          )}

        {markers &&
          keys.map((k) =>
            seriesVals[k].map((v, i) => {
              if (v == null) return null;
              return (
                <circle
                  key={`m-${k}-${i}`}
                  cx={xOf(i)}
                  cy={yOf(k, v)}
                  r={3}
                  fill={SERIES_META[k].color}
                  stroke="#0c0e12"
                  strokeWidth={1}
                />
              );
            })
          )}

        {/* Column */}
        {columns &&
          keys.map((k) =>
            seriesVals[k].map((v, i) => {
              if (v == null) return null;
              const prev = i > 0 ? seriesVals[k][i - 1] : v;
              const up = prev == null ? true : v >= prev;
              const color = single ? (up ? UP : DOWN) : SERIES_META[k].color;
              const y = yOf(k, v);
              const base = zeroY ?? H - pad.bottom;
              const top = Math.min(y, base);
              const h = Math.max(1, Math.abs(base - y));
              const half = barW / 2;
              return (
                <rect
                  key={`col-${k}-${i}`}
                  x={xOf(i) - half}
                  y={top}
                  width={barW}
                  height={h}
                  fill={color}
                  opacity={0.85}
                />
              );
            })
          )}

        {candles &&
          keys.map((k) =>
            ohlcVals[k].map((c, i) => {
              if (!c) return null;
              const x = xOf(i);
              const yO = yOf(k, c.o);
              const yH = yOf(k, c.h);
              const yL = yOf(k, c.l);
              const yC = yOf(k, c.c);
              const up = c.c >= c.o;
              const color = single ? (up ? UP : DOWN) : SERIES_META[k].color;
              const bodyTop = Math.min(yO, yC);
              const bodyH = Math.max(1, Math.abs(yC - yO));
              const half = barW / 2;
              const isDoji =
                Math.abs(c.c - c.o) < 1e-9 && Math.abs(c.h - c.l) < 1e-9;
              return (
                <g key={`c-${k}-${i}`} opacity={single ? 1 : 0.85}>
                  <line
                    x1={x}
                    x2={x}
                    y1={yH}
                    y2={yL}
                    stroke={color}
                    strokeWidth={1.25}
                  />
                  {isDoji ? (
                    <line
                      x1={x - half}
                      x2={x + half}
                      y1={yC}
                      y2={yC}
                      stroke={color}
                      strokeWidth={2}
                    />
                  ) : (
                    <rect
                      x={x - half}
                      y={bodyTop}
                      width={barW}
                      height={bodyH}
                      fill={up ? color : "#0c0e12"}
                      stroke={color}
                      strokeWidth={1.25}
                    />
                  )}
                </g>
              );
            })
          )}

        {ohlcBars &&
          keys.map((k) =>
            ohlcVals[k].map((c, i) => {
              if (!c) return null;
              const x = xOf(i);
              const yO = yOf(k, c.o);
              const yH = yOf(k, c.h);
              const yL = yOf(k, c.l);
              const yC = yOf(k, c.c);
              const up = c.c >= c.o;
              const color = single ? (up ? UP : DOWN) : SERIES_META[k].color;
              const tick = Math.max(3, barW * 0.55);
              return (
                <g key={`b-${k}-${i}`} opacity={single ? 1 : 0.9}>
                  <line
                    x1={x}
                    x2={x}
                    y1={yH}
                    y2={yL}
                    stroke={color}
                    strokeWidth={1.5}
                  />
                  <line
                    x1={x - tick}
                    x2={x}
                    y1={yO}
                    y2={yO}
                    stroke={color}
                    strokeWidth={1.5}
                  />
                  <line
                    x1={x}
                    x2={x + tick}
                    y1={yC}
                    y2={yC}
                    stroke={color}
                    strokeWidth={1.5}
                  />
                </g>
              );
            })
          )}

        {brush && (() => {
          const a = Math.min(brush.a, brush.b) - view.offset;
          const b = Math.max(brush.a, brush.b) - view.offset;
          if (b < 0 || a > view.rows.length - 1) return null;
          const x1 = xOf(Math.max(0, a));
          const x2 = xOf(Math.min(view.rows.length - 1, b));
          return (
            <rect
              x={Math.min(x1, x2)}
              y={pad.top}
              width={Math.abs(x2 - x1)}
              height={H - pad.top - pad.bottom}
              fill="#38bdf8"
              opacity={0.15}
              stroke="#38bdf8"
              strokeWidth={1}
            />
          );
        })()}

        {cursorX != null && cursorRow && (
          <>
            <line
              x1={cursorX}
              x2={cursorX}
              y1={pad.top}
              y2={H - pad.bottom}
              stroke="#e4e4e7"
              strokeWidth={1}
              strokeDasharray="4 3"
              opacity={0.9}
            />
            {keys.map((k) => {
              const ohlc = ohlcMode ? readOhlc(cursorRow, k, mode) : null;
              const v = ohlc?.c ?? readVal(cursorRow, k, mode);
              if (v == null) return null;
              return (
                <circle
                  key={`dot-${k}`}
                  cx={cursorX}
                  cy={yOf(k, v)}
                  r={3.5}
                  fill={SERIES_META[k].color}
                  stroke="#0c0e12"
                  strokeWidth={1}
                />
              );
            })}
            <text
              x={Math.min(cursorX + 8, W - pad.right - 8)}
              y={pad.top + 14}
              fill="#fafafa"
              fontSize={10}
              fontFamily="ui-monospace, monospace"
            >
              {cursorRow.t}
              {keys
                .map((k) => {
                  const ohlc = ohlcMode ? readOhlc(cursorRow, k, mode) : null;
                  const short = SERIES_META[k].label.split(/[\s/]/)[0];
                  const fmtN = (n: number) =>
                    mode === "normalized" ? `${n.toFixed(2)}%` : n.toFixed(2);
                  if (ohlc) {
                    return `  ${short} O${fmtN(ohlc.o)} H${fmtN(ohlc.h)} L${fmtN(ohlc.l)} C${fmtN(ohlc.c)}`;
                  }
                  if (ohlcMode) return "";
                  const v = readVal(cursorRow, k, mode);
                  if (v == null) return "";
                  return `  ${short} ${fmtN(v)}`;
                })
                .join("")}
            </text>
          </>
        )}
      </svg>

      {enableZoom && (
        <div className="pointer-events-none absolute bottom-0 left-0 right-0 px-2 pb-0.5 text-center font-mono text-[9px] text-zinc-600">
          scroll zoom · drag pan · shift-drag select · double-click reset
          {zoomed ? ` · ${view.start + 1}–${view.end + 1}/${data.length}` : ""}
        </div>
      )}
    </div>
  );
}
