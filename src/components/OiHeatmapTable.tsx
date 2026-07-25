"use client";

import { useEffect, useMemo, useState } from "react";
import {
  biasHeatClass,
  heatGradientStyle,
  pcrHeatClass,
  rowMaxAbs,
} from "@/lib/calculations";
import {
  aggregateOiByInterval,
  type ChartIntervalMin,
  type OiSnapLike,
} from "@/lib/oi-aggregate";
import { formatNum, formatPct, formatTimeIST } from "@/lib/utils";
import {
  loadVisibleMetrics,
  MetricSelector,
  saveVisibleMetrics,
} from "@/components/MetricSelector";

type Snap = OiSnapLike;

type EnrichedSnap = Snap & {
  cumulCallOi: number;
  cumulPutOi: number;
  cumulNetOi: number;
};

type Row = {
  key: string;
  label: string;
  short: string;
  get: (s: EnrichedSnap) => string | number | null;
  gradient?: (s: EnrichedSnap) => number;
  heat?: (s: EnrichedSnap) => string;
};

function enrichSnapshots(snapshots: Snap[]): EnrichedSnap[] {
  let cumulCallOi = 0;
  let cumulPutOi = 0;
  let cumulNetOi = 0;
  return snapshots.map((s) => {
    cumulCallOi += s.callOiChange;
    cumulPutOi += s.putOiChange;
    cumulNetOi += s.netOiFlow;
    return { ...s, cumulCallOi, cumulPutOi, cumulNetOi };
  });
}

function compactOi(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : n > 0 ? "+" : "";
  if (abs >= 10_000_000) return `${sign}${(abs / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `${sign}${(abs / 100_000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

const ROWS: Row[] = [
  {
    key: "ce",
    label: "CE OI Chg",
    short: "CE Δ",
    get: (s) => compactOi(s.callOiChange),
    gradient: (s) => s.callOiChange,
  },
  {
    key: "pe",
    label: "PE OI Chg",
    short: "PE Δ",
    get: (s) => compactOi(s.putOiChange),
    gradient: (s) => s.putOiChange,
  },
  {
    key: "cumce",
    label: "Cumul CE OI",
    short: "ΣCE",
    get: (s) => compactOi(s.cumulCallOi),
    gradient: (s) => s.cumulCallOi,
  },
  {
    key: "cumpe",
    label: "Cumul PE OI",
    short: "ΣPE",
    get: (s) => compactOi(s.cumulPutOi),
    gradient: (s) => s.cumulPutOi,
  },
  {
    key: "net",
    label: "Net OI Flow",
    short: "Net",
    get: (s) => compactOi(s.netOiFlow),
    gradient: (s) => s.netOiFlow,
  },
  {
    key: "cumnet",
    label: "Cumul Net Flow",
    short: "ΣNet",
    get: (s) => compactOi(s.cumulNetOi),
    gradient: (s) => s.cumulNetOi,
  },
  {
    key: "netpct",
    label: "Net OI Flow %",
    short: "Net%",
    get: (s) => formatPct(s.netOiFlowPct),
    gradient: (s) => s.netOiFlowPct ?? 0,
  },
  { key: "pcr", label: "PCR", short: "PCR", get: (s) => s.pcr.toFixed(2) },
  {
    key: "pcrchg",
    label: "PCR Change",
    short: "PCRΔ",
    get: (s) => (s.pcrChange != null ? s.pcrChange.toFixed(3) : "—"),
    heat: (s) => pcrHeatClass(s.pcrChange),
  },
  {
    key: "spot",
    label: "Spot Move",
    short: "Spot",
    get: (s) => (s.spotMove != null ? formatNum(s.spotMove) : "—"),
  },
  {
    key: "spotpct",
    label: "Spot Move %",
    short: "Spot%",
    get: (s) => formatPct(s.spotMovePct),
  },
  {
    key: "bull",
    label: "Bull Score",
    short: "Bull",
    get: (s) => compactOi(s.bullScore),
  },
  {
    key: "bear",
    label: "Bear Score",
    short: "Bear",
    get: (s) => compactOi(s.bearScore),
  },
  {
    key: "bias",
    label: "Market Bias",
    short: "Bias",
    get: (s) =>
      s.marketBias === "Bullish" ? "Bull" : s.marketBias === "Bearish" ? "Bear" : "Flat",
    heat: (s) => biasHeatClass(s.marketBias),
  },
];

const ALL_KEYS = ROWS.map((r) => r.key);
const METRIC_OPTIONS = ROWS.map((r) => ({ key: r.key, label: r.label }));

export const SPOT_OI_LABEL_W = 52;
export const SPOT_OI_COL_W = 64;

export function useOiHeatRows(snapshots: Snap[], intervalMin: ChartIntervalMin) {
  const bucketed = useMemo(
    () => aggregateOiByInterval(snapshots, intervalMin),
    [snapshots, intervalMin]
  );
  const enriched = useMemo(() => enrichSnapshots(bucketed), [bucketed]);
  return enriched;
}

/** Synced heatmap under spot chart — MetricSelector + equal-width columns */
export function OiHeatmapSynced({
  enriched,
  labelW = SPOT_OI_LABEL_W,
  rightLabelW = 64,
  hoverIndex,
  onHover,
  /** Stretch columns to fill plot width (aligned under Recharts candles). */
  fillPlot = false,
}: {
  enriched: EnrichedSnap[];
  labelW?: number;
  rightLabelW?: number;
  hoverIndex: number | null;
  onHover: (index: number | null) => void;
  fillPlot?: boolean;
}) {
  const [visible, setVisible] = useState<string[]>(["ce", "pe", "net", "pcr"]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const saved = loadVisibleMetrics(ALL_KEYS);
    setVisible(saved.length >= 10 ? ["ce", "pe", "net", "pcr", "bias"] : saved);
    setHydrated(true);
  }, []);

  const visibleRows = useMemo(
    () => ROWS.filter((r) => visible.includes(r.key)),
    [visible]
  );

  const rowScales = useMemo(() => {
    const scales: Record<string, number> = {};
    for (const row of visibleRows) {
      if (row.gradient) {
        scales[row.key] = rowMaxAbs(enriched.map((s) => row.gradient!(s)));
      }
    }
    return scales;
  }, [visibleRows, enriched]);

  const colCount = enriched.length;

  return (
    <div className="space-y-2 border-t border-terminal-border pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="text-xs uppercase tracking-wide text-zinc-500">
          OI · {colCount} bars
          {hydrated && (
            <span className="ml-2 normal-case text-zinc-600">· {visible.length} metrics</span>
          )}
        </p>
        <MetricSelector
          options={METRIC_OPTIONS}
          selected={visible}
          onChange={(keys) => {
            setVisible(keys);
            saveVisibleMetrics(keys);
          }}
        />
      </div>

      {fillPlot ? (
        <div onMouseLeave={() => onHover(null)}>
          <div className="flex h-6 border-b border-white/5">
            <div style={{ width: labelW }} className="shrink-0" />
            <div className="flex min-w-0 flex-1">
              {enriched.map((s, i) => (
                <button
                  key={`t-${s.timestamp}`}
                  type="button"
                  className={`min-w-0 flex-1 truncate px-0.5 text-center font-mono text-[9px] ${
                    hoverIndex === i ? "bg-sky-500/20 text-sky-200" : "text-zinc-500"
                  }`}
                  title={formatTimeIST(s.timestamp)}
                  onMouseEnter={() => onHover(i)}
                >
                  {formatTimeIST(s.timestamp).slice(0, 5)}
                </button>
              ))}
            </div>
            <div
              style={{ width: rightLabelW }}
              className="flex shrink-0 items-center justify-end pr-2 text-[10px] text-zinc-600"
            >
              Time
            </div>
          </div>

          {visibleRows.map((row) => (
            <div key={row.key} className="flex min-h-[30px] border-b border-white/5 last:border-b-0">
              <div style={{ width: labelW }} className="shrink-0" />
              <div className="flex min-w-0 flex-1">
                {enriched.map((s, i) => {
                  const gradientVal = row.gradient?.(s);
                  const style =
                    gradientVal != null
                      ? heatGradientStyle(gradientVal, rowScales[row.key] ?? 1)
                      : undefined;
                  const heatClass = !style && row.heat ? row.heat(s) : "";
                  const val = row.get(s);
                  const active = hoverIndex === i;
                  return (
                    <button
                      key={`${row.key}-${s.timestamp}`}
                      type="button"
                      className={`flex min-w-0 flex-1 items-center justify-center px-0.5 font-mono text-[10px] font-medium ${heatClass} ${
                        active ? "ring-2 ring-inset ring-sky-400" : ""
                      } ${style || heatClass ? "text-zinc-100" : "bg-white/[0.04] text-zinc-300"}`}
                      style={style}
                      title={`${row.label} @ ${formatTimeIST(s.timestamp)}: ${val}`}
                      onMouseEnter={() => onHover(i)}
                    >
                      <span className="truncate">{val}</span>
                    </button>
                  );
                })}
              </div>
              <div
                style={{ width: rightLabelW }}
                className="flex shrink-0 items-center justify-end border-l border-white/5 bg-zinc-950/80 pr-2 text-[11px] font-semibold text-zinc-300"
                title={row.label}
              >
                {row.short}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div
          className="overflow-x-auto"
          onMouseLeave={() => onHover(null)}
        >
          <div
            className="grid gap-0"
            style={{
              gridTemplateColumns: `${labelW}px repeat(${colCount}, ${SPOT_OI_COL_W}px)`,
              width: labelW + colCount * SPOT_OI_COL_W,
            }}
          >
            <div className="sticky left-0 z-[5] bg-zinc-950 py-1 text-[10px] text-zinc-600">
              Time
            </div>
            {enriched.map((s, i) => (
              <div
                key={`t-${s.timestamp}`}
                data-oi-col={i}
                className={`cursor-pointer truncate py-1 text-center font-mono text-[10px] ${
                  hoverIndex === i ? "bg-sky-500/25 font-semibold text-sky-200" : "text-zinc-400"
                }`}
                title={formatTimeIST(s.timestamp)}
                onMouseEnter={() => onHover(i)}
              >
                {formatTimeIST(s.timestamp).replace(/\s?(am|pm)/i, (m) =>
                  m.trim().toLowerCase() === "am" ? "a" : "p"
                )}
              </div>
            ))}

            {visibleRows.map((row) => (
              <div key={row.key} className="contents">
                <div
                  className="sticky left-0 z-[5] flex items-center bg-zinc-950 py-0.5 text-[11px] font-semibold text-zinc-300"
                  title={row.label}
                >
                  {row.short}
                </div>
                {enriched.map((s, i) => {
                  const gradientVal = row.gradient?.(s);
                  const style =
                    gradientVal != null
                      ? heatGradientStyle(gradientVal, rowScales[row.key] ?? 1)
                      : undefined;
                  const heatClass = !style && row.heat ? row.heat(s) : "";
                  const val = row.get(s);
                  const active = hoverIndex === i;
                  return (
                    <div
                      key={`${row.key}-${s.timestamp}`}
                      className={`flex min-h-[30px] cursor-pointer items-center justify-center px-0.5 font-mono text-[11px] font-medium ${heatClass} ${
                        active ? "ring-2 ring-inset ring-sky-400" : ""
                      } ${style || heatClass ? "text-zinc-100" : "bg-white/[0.04] text-zinc-300"}`}
                      style={style}
                      title={`${row.label} @ ${formatTimeIST(s.timestamp)}: ${val}`}
                      onMouseEnter={() => onHover(i)}
                    >
                      {val}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Standalone (non-synced) table kept for any other callers */
export function OiHeatmapTable({
  snapshots,
  intervalMin = 3,
}: {
  snapshots: Snap[];
  intervalMin?: ChartIntervalMin;
  alignUnderChart?: boolean;
  bucketSize?: number;
}) {
  const enriched = useOiHeatRows(snapshots, intervalMin);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  if (!snapshots.length) {
    return (
      <div className="rounded-lg border border-terminal-border bg-terminal-panel p-8 text-center text-zinc-500">
        No snapshots yet.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <OiHeatmapSynced
        enriched={enriched}
        hoverIndex={hoverIndex}
        onHover={setHoverIndex}
      />
    </div>
  );
}
