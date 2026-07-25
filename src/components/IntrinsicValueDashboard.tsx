"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  type IntrinsicAlert,
  type IntrinsicRow,
} from "@/lib/intrinsic-value";
import { OI_SYMBOLS, type OiSymbolId } from "@/lib/symbols";
import { formatNum } from "@/lib/utils";

type IntrinsicPayload = {
  symbol: string;
  symbolLabel: string;
  spot: number;
  expiry: string;
  atmStrike: number;
  expiries: string[];
  alertCount: number;
  alerts: IntrinsicAlert[];
  rows: IntrinsicRow[];
  updatedAt: string;
  broker: string;
  error?: string;
  loginUrl?: string;
};

function compactPx(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1000) return n.toFixed(0);
  if (a >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

function SideTable({
  title,
  rows,
  accent,
  loading,
}: {
  title: string;
  rows: IntrinsicRow[];
  accent: "ce" | "pe";
  loading: boolean;
}) {
  return (
    <Card className="min-w-0 flex-1">
      <CardHeader className="py-2 pb-1">
        <CardTitle
          className={`text-xs font-semibold uppercase tracking-wide ${
            accent === "ce" ? "text-blue-400" : "text-purple-400"
          }`}
        >
          {title}
          <span className="ml-2 font-normal normal-case text-zinc-600">
            {rows.length} strikes
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto pt-0">
        <div className="max-h-[70vh] overflow-y-auto">
        <table className="w-full border-collapse font-mono text-[11px]">
          <thead>
            <tr className="border-b border-terminal-border text-[9px] uppercase text-zinc-500">
              <th className="px-1.5 py-1 text-left">K</th>
              <th className="px-1.5 py-1 text-right">LTP</th>
              <th className="px-1.5 py-1 text-right">IV</th>
              <th className="px-1.5 py-1 text-right">TV</th>
              <th className="px-1.5 py-1 text-right">Disc</th>
              <th className="px-1.5 py-1 text-center">M</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const alert = r.belowIntrinsic;
              return (
                <tr
                  key={`${r.optionType}-${r.strike}`}
                  className={`border-b border-white/[0.04] ${
                    alert
                      ? "bg-rose-500/20"
                      : r.moneyness === "ATM"
                        ? "bg-sky-500/10"
                        : r.moneyness === "ITM"
                          ? "bg-white/[0.02]"
                          : ""
                  }`}
                >
                  <td
                    className={`px-1.5 py-0.5 font-semibold ${
                      r.moneyness === "ATM" ? "text-sky-300" : "text-zinc-200"
                    }`}
                  >
                    {r.strike}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 text-right ${
                      alert ? "font-semibold text-rose-300" : "text-zinc-300"
                    }`}
                  >
                    {compactPx(r.ltp)}
                  </td>
                  <td className="px-1.5 py-0.5 text-right text-zinc-400">
                    {compactPx(r.intrinsic)}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 text-right ${
                      r.timeValue < 0 ? "text-rose-400" : "text-zinc-500"
                    }`}
                  >
                    {compactPx(r.timeValue)}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 text-right ${
                      alert ? "text-rose-300" : "text-zinc-600"
                    }`}
                  >
                    {alert ? compactPx(r.discount) : "—"}
                  </td>
                  <td
                    className={`px-1.5 py-0.5 text-center text-[9px] ${
                      r.moneyness === "ITM"
                        ? "text-amber-400/80"
                        : r.moneyness === "ATM"
                          ? "text-sky-400"
                          : "text-zinc-600"
                    }`}
                  >
                    {r.moneyness === "ITM" ? "I" : r.moneyness === "ATM" ? "A" : "O"}
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-zinc-500">
                  {loading ? "…" : "No data"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </CardContent>
    </Card>
  );
}

export function IntrinsicValueDashboard() {
  const [symbol, setSymbol] = useState<OiSymbolId>("NIFTY");
  const [expiry, setExpiry] = useState("");
  const [expiries, setExpiries] = useState<string[]>([]);
  const [data, setData] = useState<IntrinsicPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(true);
  const [alertsOnly, setAlertsOnly] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      // ATM ±40 strikes ≈ full liquid chain
      const qs = new URLSearchParams({ symbol, window: "81" });
      if (expiry) qs.set("expiry", expiry);
      const res = await fetch(`/api/intrinsic?${qs}`);
      const json = (await res.json()) as IntrinsicPayload;
      if (!res.ok) {
        setError(json.error || "Failed to load chain");
        setData(json.loginUrl ? json : null);
        return;
      }
      setData(json);
      if (json.expiries?.length) setExpiries(json.expiries);
      if (json.expiry && !expiry) setExpiry(json.expiry);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, [symbol, expiry]);

  useEffect(() => {
    setExpiry("");
    setData(null);
  }, [symbol]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => void load(), 30_000);
    return () => clearInterval(id);
  }, [auto, load]);

  const ceRows = useMemo(() => {
    if (!data?.rows) return [];
    let rows = data.rows
      .filter((r) => r.optionType === "CE")
      .sort((a, b) => a.strike - b.strike);
    if (alertsOnly) rows = rows.filter((r) => r.belowIntrinsic);
    return rows;
  }, [data, alertsOnly]);

  const peRows = useMemo(() => {
    if (!data?.rows) return [];
    let rows = data.rows
      .filter((r) => r.optionType === "PE")
      .sort((a, b) => a.strike - b.strike);
    if (alertsOnly) rows = rows.filter((r) => r.belowIntrinsic);
    return rows;
  }, [data, alertsOnly]);

  const filteredAlerts = useMemo(() => data?.alerts ?? [], [data]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">Intrinsic Value</h2>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Separate CE / PE · all strikes · alert when LTP &lt; IV
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-terminal-border p-0.5">
            {OI_SYMBOLS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSymbol(s.id as OiSymbolId)}
                className={`rounded px-2.5 py-1 text-xs font-semibold ${
                  symbol === s.id
                    ? "bg-blue-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {s.id}
              </button>
            ))}
          </div>
          <select
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
            className="rounded-md border border-terminal-border bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
          >
            {(expiries.length ? expiries : expiry ? [expiry] : []).map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1 text-[11px] text-zinc-400">
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => setAuto(e.target.checked)}
              className="accent-sky-500"
            />
            Auto
          </label>
          <label className="flex items-center gap-1 text-[11px] text-zinc-400">
            <input
              type="checkbox"
              checked={alertsOnly}
              onChange={(e) => setAlertsOnly(e.target.checked)}
              className="accent-rose-500"
            />
            Alerts
          </label>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="rounded-md bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
          >
            {loading ? "…" : "Refresh"}
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
          {error}
          {data?.loginUrl && (
            <a href={data.loginUrl} className="ml-2 underline">
              Login
            </a>
          )}
        </p>
      )}

      {data && !error && (
        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-zinc-400">
          <span>
            Spot <span className="font-semibold text-zinc-100">{formatNum(data.spot)}</span>
          </span>
          <span>
            ATM <span className="text-zinc-200">{data.atmStrike}</span>
          </span>
          <span>{data.expiry}</span>
          <span className={filteredAlerts.length ? "text-rose-400" : "text-emerald-400"}>
            {filteredAlerts.length} below IV
          </span>
          <span className="text-zinc-600">
            {data.broker} · {new Date(data.updatedAt).toLocaleTimeString("en-IN")}
          </span>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-3 md:flex-row">
          <SideTable title="CE" rows={ceRows} accent="ce" loading={loading} />
          <SideTable title="PE" rows={peRows} accent="pe" loading={loading} />
        </div>

        <Card className="w-full shrink-0 lg:sticky lg:top-3 lg:w-[260px]">
          <CardHeader className="py-2 pb-1">
            <CardTitle className="text-xs">
              Alerts
              {filteredAlerts.length > 0 && (
                <span className="ml-1.5 rounded bg-rose-500/20 px-1 py-0.5 text-[10px] text-rose-300">
                  {filteredAlerts.length}
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            {!filteredAlerts.length ? (
              <p className="py-3 text-center text-[10px] text-zinc-500">None</p>
            ) : (
              <ul className="max-h-[70vh] space-y-1 overflow-y-auto">
                {filteredAlerts.map((a) => (
                  <li
                    key={a.id}
                    className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-1 font-mono text-[10px]"
                  >
                    <div className="flex items-center gap-1 text-rose-200">
                      <span className="font-bold">{a.optionType}</span>
                      <span>{a.strike}</span>
                      <span className="ml-auto">−{compactPx(a.discount)}</span>
                    </div>
                    <p className="text-rose-300/80">
                      {compactPx(a.ltp)}&lt;{compactPx(a.intrinsic)} ({a.discountPct.toFixed(0)}%)
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
