"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  buildEodSummary,
  type EodSnap,
  type EodStraddle,
  type EodSummary,
} from "@/lib/eod-summary";
import { formatNum } from "@/lib/utils";

function compactOi(n: number): string {
  const a = Math.abs(n);
  const s = n < 0 ? "-" : n > 0 ? "+" : "";
  if (a >= 1e7) return `${s}${(a / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${s}${(a / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}k`;
  return `${s}${Math.round(a)}`;
}

function toSnaps(raw: Array<Record<string, unknown>>): EodSnap[] {
  return raw.map((s) => ({
    timestamp:
      typeof s.timestamp === "string"
        ? s.timestamp
        : new Date(s.timestamp as string).toISOString(),
    niftySpot: Number(s.niftySpot),
    totalCallOi: Number(s.totalCallOi) || 0,
    totalPutOi: Number(s.totalPutOi) || 0,
    callOiChange: Number(s.callOiChange) || 0,
    putOiChange: Number(s.putOiChange) || 0,
    netOiFlow: Number(s.netOiFlow) || 0,
    pcr: Number(s.pcr) || 0,
    marketBias: String(s.marketBias || ""),
    strikes: Array.isArray(s.strikes)
      ? (s.strikes as Array<Record<string, unknown>>).map((st) => ({
          strike: Number(st.strike),
          callOi: Number(st.callOi) || 0,
          putOi: Number(st.putOi) || 0,
        }))
      : undefined,
  }));
}

export function DayEndSummaryTable({
  snapshots,
  date,
  expiry,
  symbol = "NIFTY",
  symbolLabel = "Nifty",
}: {
  snapshots: Array<Record<string, unknown>>;
  date: string;
  expiry: string;
  symbol?: string;
  symbolLabel?: string;
}) {
  const [straddles, setStraddles] = useState<EodStraddle[]>([]);

  useEffect(() => {
    if (!date || !expiry) {
      setStraddles([]);
      return;
    }
    let cancelled = false;
    const qs = new URLSearchParams({ date, expiry, symbol });
    void fetch(`/api/straddle?${qs}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        const points = (json.points || []) as Array<Record<string, unknown>>;
        setStraddles(
          points.map((p) => ({
            timestamp:
              typeof p.timestamp === "string"
                ? p.timestamp
                : new Date(p.timestamp as string).toISOString(),
            straddlePrice: Number(p.straddlePrice) || 0,
            cePrice: Number(p.cePrice) || 0,
            pePrice: Number(p.pePrice) || 0,
            strike: Number(p.strike) || 0,
          }))
        );
      })
      .catch(() => {
        if (!cancelled) setStraddles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [date, expiry, symbol]);

  const summary: EodSummary | null = useMemo(() => {
    return buildEodSummary(toSnaps(snapshots), straddles, date);
  }, [snapshots, straddles, date]);

  if (!summary) return null;

  const c = summary.candle;
  const candleCls =
    c.color === "green"
      ? "text-emerald-400"
      : c.color === "red"
        ? "text-rose-400"
        : "text-zinc-300";

  return (
    <Card className="lg:col-span-2">
      <CardHeader className="pb-2">
        <CardTitle>End of Day Summary — {symbolLabel}</CardTitle>
        <p className="text-[11px] text-zinc-500">
          Candle · OI · PCR · walls · straddle → why price moved
        </p>
      </CardHeader>
      <CardContent className="space-y-3 overflow-x-auto pt-0">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="text-[10px] uppercase text-zinc-500">
            <tr>
              <th className="pb-2 pr-3">Candle</th>
              <th className="pb-2 pr-3">OI</th>
              <th className="pb-2 pr-3">PCR</th>
              <th className="pb-2 pr-3">OI Walls</th>
              <th className="pb-2">Straddle</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-terminal-border align-top font-mono text-[12px]">
              <td className="py-2.5 pr-3">
                <p className={`font-semibold ${candleCls}`}>
                  {c.color === "green" ? "Green" : c.color === "red" ? "Red" : "Doji"}{" "}
                  {c.change >= 0 ? "+" : ""}
                  {c.change.toFixed(1)} ({c.changePct >= 0 ? "+" : ""}
                  {c.changePct.toFixed(2)}%)
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  O {formatNum(c.open)} · H {formatNum(c.high)} · L {formatNum(c.low)} · C{" "}
                  {formatNum(c.close)}
                </p>
              </td>
              <td className="py-2.5 pr-3">
                <p
                  className={
                    summary.oi.netDay >= 0 ? "text-emerald-400" : "text-rose-400"
                  }
                >
                  Net {compactOi(summary.oi.netDay)}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  CE {compactOi(summary.oi.callChg)} · PE {compactOi(summary.oi.putChg)}
                </p>
                <p className="text-[11px] text-zinc-500">Bias {summary.oi.bias}</p>
              </td>
              <td className="py-2.5 pr-3">
                <p className="text-zinc-200">
                  {summary.pcr.open.toFixed(2)} → {summary.pcr.close.toFixed(2)}
                </p>
                <p
                  className={`mt-0.5 text-[11px] ${
                    summary.pcr.trend === "rising"
                      ? "text-emerald-400"
                      : summary.pcr.trend === "falling"
                        ? "text-rose-400"
                        : "text-zinc-500"
                  }`}
                >
                  {summary.pcr.trend} ({summary.pcr.change >= 0 ? "+" : ""}
                  {summary.pcr.change.toFixed(3)})
                </p>
              </td>
              <td className="py-2.5 pr-3">
                <p className="text-blue-300">
                  CE {summary.walls.callWall ?? "—"}
                  {summary.walls.spotVsCall != null && (
                    <span className="ml-1 text-[11px] text-zinc-500">
                      ({summary.walls.spotVsCall >= 0 ? "+" : ""}
                      {summary.walls.spotVsCall.toFixed(0)})
                    </span>
                  )}
                </p>
                <p className="text-purple-300">
                  PE {summary.walls.putWall ?? "—"}
                  {summary.walls.spotVsPut != null && (
                    <span className="ml-1 text-[11px] text-zinc-500">
                      ({summary.walls.spotVsPut >= 0 ? "+" : ""}
                      {summary.walls.spotVsPut.toFixed(0)})
                    </span>
                  )}
                </p>
              </td>
              <td className="py-2.5">
                {summary.straddle.open != null && summary.straddle.close != null ? (
                  <>
                    <p
                      className={
                        (summary.straddle.changePct ?? 0) >= 0
                          ? "text-amber-300"
                          : "text-emerald-400"
                      }
                    >
                      {summary.straddle.open.toFixed(0)} → {summary.straddle.close.toFixed(0)}
                      {summary.straddle.changePct != null && (
                        <span className="ml-1 text-[11px]">
                          ({summary.straddle.changePct >= 0 ? "+" : ""}
                          {summary.straddle.changePct.toFixed(1)}%)
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      ATM {summary.straddle.strike ?? "—"}
                    </p>
                  </>
                ) : (
                  <p className="text-zinc-600">—</p>
                )}
              </td>
            </tr>
          </tbody>
        </table>

        <div className="rounded-md border border-terminal-border bg-zinc-950/50 px-3 py-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            Why it moved
          </p>
          <p className="mt-1 text-sm font-medium text-zinc-100">{summary.verdict}</p>
          <ul className="mt-2 space-y-1">
            {summary.reasons.map((r, i) => (
              <li key={i} className="text-[12px] leading-snug text-zinc-400">
                <span className="mr-1.5 text-zinc-600">•</span>
                {r}
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
