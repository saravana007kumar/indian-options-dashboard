"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";

type BriefMode = "pre" | "post";

type MacroQuote = {
  id: string;
  label: string;
  last: number | null;
  change: number | null;
  changePct: number | null;
  asOf: string | null;
  error?: string;
};

type FiiDiiRow = {
  date: string;
  fiiBuy: number | null;
  fiiSell: number | null;
  fiiNet: number | null;
  diiBuy: number | null;
  diiSell: number | null;
  diiNet: number | null;
  provisional: boolean;
  source: string;
};

type Levels = {
  asOf: string | null;
  prevOpen: number | null;
  prevHigh: number | null;
  prevLow: number | null;
  prevClose: number | null;
  pivot: number | null;
  r1: number | null;
  r2: number | null;
  r3: number | null;
  s1: number | null;
  s2: number | null;
  s3: number | null;
  callWall: number | null;
  putWall: number | null;
  atm: number | null;
  maxPain: number | null;
};

type OiBrief = {
  date: string;
  timestamp: string | null;
  spot: number | null;
  pcr: number | null;
  bias: string | null;
  totalCallOi: number | null;
  totalPutOi: number | null;
  atm: number | null;
  callWall: number | null;
  putWall: number | null;
  callWallOi: number | null;
  putWallOi: number | null;
  expiry: string | null;
};

type StraddleVix = {
  straddle: number | null;
  ce: number | null;
  pe: number | null;
  strike: number | null;
  vix: number | null;
  vixChangePct: number | null;
  timestamp: string | null;
  expiry: string | null;
};

type NewsItem = {
  title: string;
  link: string;
  source: string;
  published: string | null;
};

type AdrQuote = {
  ticker: string;
  name: string;
  nse: string;
  sector: string;
  last: number | null;
  change: number | null;
  changePct: number | null;
  asOf: string | null;
  error?: string;
};

type EodSummary = {
  verdict: string;
  direction: "up" | "down" | "flat";
  reasons: string[];
  candle: {
    open: number;
    high: number;
    low: number;
    close: number;
    change: number;
    changePct: number;
    color: string;
  };
};

type BiasVerdict = {
  bias: "bullish" | "bearish" | "neutral";
  score: number;
  label: string;
  emoji: string;
  summary: string;
  confidence: "low" | "medium" | "high";
  reasons: Array<{
    factor: string;
    detail: string;
    lean: "bullish" | "bearish" | "neutral";
    weight: number;
  }>;
};

type Payload = {
  ok: boolean;
  mode: BriefMode;
  date: string;
  suggestedMode: BriefMode;
  serverTimeIst: string;
  macros: MacroQuote[];
  fiiDii: { latest: FiiDiiRow | null; history: FiiDiiRow[]; error?: string };
  levels: Levels;
  oi: OiBrief;
  straddleVix: StraddleVix;
  news: { items: NewsItem[]; error?: string };
  adrs: {
    quotes: AdrQuote[];
    avgChangePct: number | null;
    up: number;
    down: number;
    error?: string;
  };
  verdict: BiasVerdict;
  telegramText: string;
  eod: EodSummary | null;
  notes: string[];
  error?: string;
};

function todayIST() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function fmt(n: number | null | undefined, digits = 2) {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-IN", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
}

function fmtInt(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-IN");
}

function fmtCr(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })} Cr`;
}

function pctClass(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "text-zinc-500";
  if (n > 0) return "text-emerald-400";
  if (n < 0) return "text-rose-400";
  return "text-zinc-400";
}

function compactOi(n: number | null | undefined) {
  if (n == null) return "—";
  const a = Math.abs(n);
  if (a >= 1e7) return `${(n / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${(n / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}

export default function MarketBriefTerminal() {
  const [mode, setMode] = useState<BriefMode>("pre");
  const [date, setDate] = useState(todayIST);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tgBusy, setTgBusy] = useState<"dry" | "live" | null>(null);
  const [tgPreview, setTgPreview] = useState<string | null>(null);
  const [tgStatus, setTgStatus] = useState<string | null>(null);

  const load = useCallback(
    async (refresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          mode,
          date,
          ...(refresh ? { refresh: "1" } : {}),
        });
        const res = await fetch(`/api/market-brief?${qs}`, { cache: "no-store" });
        const json = (await res.json()) as Payload;
        if (!json.ok) throw new Error(json.error || "Failed to load brief");
        setData(json);
        setTgPreview(json.telegramText || null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [mode, date]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const postTelegram = async (dry: boolean) => {
    setTgBusy(dry ? "dry" : "live");
    setTgStatus(null);
    try {
      const scheduleId =
        mode === "pre" ? "market_brief_pre" : "market_brief_post";
      const res = await fetch("/api/telegram/schedules/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId, dry, briefMode: mode }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        preview?: string;
        messageId?: number;
        bias?: string;
      };
      if (!json.ok) throw new Error(json.error || "Telegram failed");
      if (json.preview) setTgPreview(json.preview);
      setTgStatus(
        dry
          ? `Preview ready · ${json.bias || mode}`
          : `Posted · msg #${json.messageId}`
      );
    } catch (e) {
      setTgStatus(e instanceof Error ? e.message : "Telegram failed");
    } finally {
      setTgBusy(null);
    }
  };

  const macros = data?.macros || [];
  const nifty = macros.find((m) => m.id === "nifty");
  const crude = macros.find((m) => m.id === "crude");
  const usdinr = macros.find((m) => m.id === "usdinr");
  const vixM = macros.find((m) => m.id === "vix");
  const fii = data?.fiiDii.latest;
  const lv = data?.levels;
  const oi = data?.oi;
  const sv = data?.straddleVix;
  const v = data?.verdict;

  const biasShell =
    v?.bias === "bullish"
      ? "border-emerald-800/60 bg-emerald-950/35"
      : v?.bias === "bearish"
        ? "border-rose-800/60 bg-rose-950/35"
        : "border-zinc-700 bg-zinc-900/50";
  const biasText =
    v?.bias === "bullish"
      ? "text-emerald-300"
      : v?.bias === "bearish"
        ? "text-rose-300"
        : "text-zinc-300";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
            Pre / Post Market Terminal
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-zinc-500">
            Bias signal with reasons · Telegram-ready · scheduled 08:50 &amp;
            15:45 IST
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-terminal-border bg-terminal-panel/60 p-0.5">
            {(["pre", "post"] as BriefMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize ${
                  mode === m
                    ? "bg-sky-700 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {m === "pre" ? "Pre-market" : "Post-market"}
              </button>
            ))}
          </div>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-terminal-border bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-300"
          />
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading}
            className="rounded-lg border border-terminal-border bg-terminal-panel px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>
      </div>

      {/* Bias hero */}
      {v && (
        <div className={`rounded-2xl border px-5 py-5 ${biasShell}`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.2em] text-zinc-500">
                {mode === "pre" ? "Pre-market bias" : "Post-market bias"}
              </div>
              <div className={`mt-1 text-3xl font-semibold tracking-tight ${biasText}`}>
                {v.emoji} {v.label}
              </div>
              <p className="mt-2 max-w-xl text-sm text-zinc-400">{v.summary}</p>
              <div className="mt-3 flex flex-wrap gap-2 font-mono text-xs">
                <span className="rounded-md border border-white/10 bg-black/20 px-2 py-1 text-zinc-300">
                  Score {v.score >= 0 ? "+" : ""}
                  {v.score}
                </span>
                <span className="rounded-md border border-white/10 bg-black/20 px-2 py-1 uppercase text-zinc-400">
                  {v.confidence} confidence
                </span>
                <span className="rounded-md border border-white/10 bg-black/20 px-2 py-1 text-zinc-500">
                  Schedule · {mode === "pre" ? "08:50" : "15:45"} IST
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={Boolean(tgBusy)}
                onClick={() => void postTelegram(true)}
                className="rounded-lg border border-terminal-border bg-zinc-950/60 px-3 py-2 text-sm text-zinc-300 hover:bg-zinc-900 disabled:opacity-50"
              >
                {tgBusy === "dry" ? "…" : "Preview Telegram"}
              </button>
              <button
                type="button"
                disabled={Boolean(tgBusy)}
                onClick={() => void postTelegram(false)}
                className="rounded-lg bg-sky-700 px-3 py-2 text-sm font-medium text-white hover:bg-sky-600 disabled:opacity-50"
              >
                {tgBusy === "live" ? "…" : "Post to Telegram"}
              </button>
            </div>
          </div>

          <div className="mt-5 grid gap-2 sm:grid-cols-2">
            {v.reasons
              .filter((r) => r.weight !== 0)
              .map((r, i) => (
                <div
                  key={`${r.factor}-${i}`}
                  className="flex gap-2 rounded-lg border border-white/5 bg-black/20 px-3 py-2 text-sm"
                >
                  <span
                    className={
                      r.lean === "bullish"
                        ? "text-emerald-400"
                        : r.lean === "bearish"
                          ? "text-rose-400"
                          : "text-zinc-500"
                    }
                  >
                    {r.lean === "bullish" ? "+" : r.lean === "bearish" ? "−" : "·"}
                  </span>
                  <div>
                    <span className="font-medium text-zinc-200">{r.factor}</span>
                    <span className="text-zinc-500"> — </span>
                    <span className="text-zinc-400">{r.detail}</span>
                  </div>
                </div>
              ))}
          </div>

          {tgStatus && (
            <p className="mt-3 text-xs text-zinc-500">{tgStatus}</p>
          )}
          {tgPreview && (
            <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-black/30 p-3 font-mono text-[11px] leading-relaxed text-zinc-400">
              {tgPreview
                .replace(/<\/?pre>/gi, "")
                .replace(/<\/?b>/gi, "")
                .replace(/<\/?i>/gi, "")
                .replace(/<\/?code>/gi, "")
                .replace(/&amp;/g, "&")}
            </pre>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2 text-xs">
        {data?.serverTimeIst && (
          <span className="rounded-lg border border-terminal-border bg-terminal-panel/50 px-2.5 py-1 font-mono text-zinc-400">
            IST {data.serverTimeIst}
          </span>
        )}
        <span className="rounded-lg border border-terminal-border bg-terminal-panel/50 px-2.5 py-1 text-zinc-400">
          Mode: {mode === "pre" ? "Pre-market" : "Post-market"}
        </span>
        {data?.suggestedMode && (
          <button
            type="button"
            onClick={() => setMode(data.suggestedMode)}
            className="rounded-lg border border-amber-900/40 bg-amber-950/30 px-2.5 py-1 text-amber-300 hover:bg-amber-950/50"
          >
            Suggested: {data.suggestedMode}
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-lg border border-rose-900/60 bg-rose-950/40 px-3 py-2 text-sm text-rose-300">
          {error}
        </p>
      )}

      {/* Top metrics */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        <Metric
          label="Nifty"
          value={fmt(nifty?.last ?? oi?.spot, 1)}
          sub={
            nifty?.changePct != null
              ? `${nifty.changePct >= 0 ? "+" : ""}${nifty.changePct.toFixed(2)}%`
              : undefined
          }
          subClass={pctClass(nifty?.changePct)}
        />
        <Metric
          label="India VIX"
          value={fmt(sv?.vix ?? vixM?.last, 2)}
          sub={
            (sv?.vixChangePct ?? vixM?.changePct) != null
              ? `${(sv?.vixChangePct ?? vixM?.changePct)! >= 0 ? "+" : ""}${((sv?.vixChangePct ?? vixM?.changePct) as number).toFixed(2)}%`
              : undefined
          }
          subClass={pctClass(sv?.vixChangePct ?? vixM?.changePct)}
        />
        <Metric
          label="ATM Straddle"
          value={fmt(sv?.straddle, 1)}
          sub={sv?.strike != null ? `Strike ${sv.strike}` : undefined}
        />
        <Metric
          label="PCR"
          value={fmt(oi?.pcr, 2)}
          sub={oi?.bias || undefined}
        />
        <Metric
          label="USD / INR"
          value={fmt(usdinr?.last, 2)}
          sub={
            usdinr?.changePct != null
              ? `${usdinr.changePct >= 0 ? "+" : ""}${usdinr.changePct.toFixed(2)}%`
              : undefined
          }
          subClass={pctClass(usdinr?.changePct)}
        />
        <Metric
          label="Crude (WTI)"
          value={fmt(crude?.last, 2)}
          sub={
            crude?.changePct != null
              ? `${crude.changePct >= 0 ? "+" : ""}${crude.changePct.toFixed(2)}%`
              : undefined
          }
          subClass={pctClass(crude?.changePct)}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* FII DII */}
        <Panel title="FII / DII" subtitle={fii?.date ? `As of ${fii.date}${fii.provisional ? " · provisional" : ""}` : data?.fiiDii.error || "—"}>
          {fii ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-zinc-500">
                    <th className="py-1.5 text-left font-medium">Category</th>
                    <th className="py-1.5 text-right font-medium">Buy</th>
                    <th className="py-1.5 text-right font-medium">Sell</th>
                    <th className="py-1.5 text-right font-medium">Net</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-[13px]">
                  <tr className="border-t border-terminal-border/60">
                    <td className="py-2 text-zinc-300">FII / FPI</td>
                    <td className="py-2 text-right text-zinc-400">{fmtCr(fii.fiiBuy).replace("+", "")}</td>
                    <td className="py-2 text-right text-zinc-400">{fmtCr(fii.fiiSell).replace("+", "")}</td>
                    <td className={`py-2 text-right font-semibold ${pctClass(fii.fiiNet)}`}>
                      {fmtCr(fii.fiiNet)}
                    </td>
                  </tr>
                  <tr className="border-t border-terminal-border/60">
                    <td className="py-2 text-zinc-300">DII</td>
                    <td className="py-2 text-right text-zinc-400">{fmtCr(fii.diiBuy).replace("+", "")}</td>
                    <td className="py-2 text-right text-zinc-400">{fmtCr(fii.diiSell).replace("+", "")}</td>
                    <td className={`py-2 text-right font-semibold ${pctClass(fii.diiNet)}`}>
                      {fmtCr(fii.diiNet)}
                    </td>
                  </tr>
                </tbody>
              </table>
              {(data?.fiiDii.history?.length || 0) > 1 && (
                <div className="mt-3 space-y-1 border-t border-terminal-border/60 pt-3">
                  <div className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Recent nets
                  </div>
                  {data!.fiiDii.history.slice(0, 5).map((h) => (
                    <div
                      key={h.date}
                      className="flex justify-between font-mono text-xs text-zinc-400"
                    >
                      <span>{h.date}</span>
                      <span>
                        FII{" "}
                        <span className={pctClass(h.fiiNet)}>{fmtCr(h.fiiNet)}</span>
                        {" · "}
                        DII{" "}
                        <span className={pctClass(h.diiNet)}>{fmtCr(h.diiNet)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-zinc-500">
              {data?.fiiDii.error || "No FII/DII data"}
            </p>
          )}
        </Panel>

        {/* OI */}
        <Panel
          title="OI Snapshot"
          subtitle={
            oi?.date
              ? `${oi.date}${oi.expiry ? ` · Exp ${oi.expiry}` : ""}`
              : "No OI snapshots"
          }
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Mini label="Spot" value={fmt(oi?.spot, 1)} />
            <Mini label="ATM" value={fmtInt(oi?.atm)} />
            <Mini label="Bias" value={oi?.bias || "—"} />
            <Mini label="Call OI" value={compactOi(oi?.totalCallOi)} />
            <Mini label="Put OI" value={compactOi(oi?.totalPutOi)} />
            <Mini label="PCR" value={fmt(oi?.pcr, 2)} />
            <Mini
              label="CE Wall"
              value={oi?.callWall != null ? String(oi.callWall) : "—"}
              hint={oi?.callWallOi != null ? compactOi(oi.callWallOi) : undefined}
            />
            <Mini
              label="PE Wall"
              value={oi?.putWall != null ? String(oi.putWall) : "—"}
              hint={oi?.putWallOi != null ? compactOi(oi.putWallOi) : undefined}
            />
            <Mini
              label="Straddle"
              value={fmt(sv?.straddle, 1)}
              hint={
                sv?.ce != null && sv?.pe != null
                  ? `CE ${fmt(sv.ce, 1)} + PE ${fmt(sv.pe, 1)}`
                  : undefined
              }
            />
          </div>
        </Panel>

        {/* Levels */}
        <Panel
          title="Important Levels"
          subtitle={lv?.asOf ? `Ref session ${lv.asOf}` : "Pivots + OI walls"}
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Mini label="PDH" value={fmt(lv?.prevHigh, 1)} />
            <Mini label="PDL" value={fmt(lv?.prevLow, 1)} />
            <Mini label="PDC" value={fmt(lv?.prevClose, 1)} />
            <Mini label="PDO" value={fmt(lv?.prevOpen, 1)} />
            <Mini label="Pivot" value={fmt(lv?.pivot, 1)} />
            <Mini label="R1" value={fmt(lv?.r1, 1)} />
            <Mini label="R2" value={fmt(lv?.r2, 1)} />
            <Mini label="R3" value={fmt(lv?.r3, 1)} />
            <Mini label="S1" value={fmt(lv?.s1, 1)} />
            <Mini label="S2" value={fmt(lv?.s2, 1)} />
            <Mini label="S3" value={fmt(lv?.s3, 1)} />
            <Mini label="Max pain" value={fmtInt(lv?.maxPain)} />
          </div>
          <p className="mt-3 text-xs text-zinc-500">
            CE wall {fmtInt(lv?.callWall)} · PE wall {fmtInt(lv?.putWall)} · ATM{" "}
            {fmtInt(lv?.atm)}
          </p>
        </Panel>

        {/* Macros strip detail */}
        <Panel title="Macros" subtitle="Yahoo daily · overnight context">
          <div className="space-y-2">
            {macros.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between border-b border-terminal-border/40 py-1.5 last:border-0"
              >
                <div>
                  <div className="text-sm text-zinc-200">{m.label}</div>
                  <div className="font-mono text-[11px] text-zinc-600">
                    {m.asOf || m.error || "—"}
                  </div>
                </div>
                <div className="text-right font-mono text-sm">
                  <div className="text-zinc-100">{fmt(m.last, m.id === "usdinr" ? 2 : 2)}</div>
                  <div className={pctClass(m.changePct)}>
                    {m.changePct != null
                      ? `${m.changePct >= 0 ? "+" : ""}${m.changePct.toFixed(2)}%`
                      : "—"}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* EOD / Post narrative */}
      {mode === "post" && data?.eod && (
        <Panel
          title="Session wrap"
          subtitle={
            <span className={pctClass(data.eod.candle.change)}>
              {data.eod.verdict}
            </span>
          }
        >
          <div className="mb-3 flex flex-wrap gap-3 font-mono text-xs text-zinc-400">
            <span>
              O {fmt(data.eod.candle.open, 1)} · H {fmt(data.eod.candle.high, 1)} · L{" "}
              {fmt(data.eod.candle.low, 1)} · C {fmt(data.eod.candle.close, 1)}
            </span>
            <span className={pctClass(data.eod.candle.changePct)}>
              {data.eod.candle.change >= 0 ? "+" : ""}
              {fmt(data.eod.candle.change, 1)} ({data.eod.candle.changePct.toFixed(2)}%)
            </span>
          </div>
          <ul className="space-y-1.5 text-sm text-zinc-300">
            {data.eod.reasons.map((r, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-zinc-600">•</span>
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {/* India ADRs — overnight US cue for both pre & post */}
      <Panel
          title="India ADRs (US)"
          subtitle={
            data?.adrs
              ? `Avg ${
                  data.adrs.avgChangePct != null
                    ? `${data.adrs.avgChangePct >= 0 ? "+" : ""}${data.adrs.avgChangePct.toFixed(2)}%`
                    : "—"
                } · ${data.adrs.up} up / ${data.adrs.down} down · ${
                  mode === "pre"
                    ? "overnight cue for open"
                    : "US session cue for next open"
                }`
              : "US-listed India names"
          }
        >
          {data?.adrs?.quotes?.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-zinc-500">
                    <th className="py-1.5 pr-2 font-medium">ADR</th>
                    <th className="py-1.5 pr-2 font-medium">Name</th>
                    <th className="py-1.5 pr-2 font-medium">NSE</th>
                    <th className="py-1.5 pr-2 font-medium">Sector</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Last $</th>
                    <th className="py-1.5 text-right font-medium">Chg%</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-[13px]">
                  {data.adrs.quotes.map((a) => (
                    <tr
                      key={a.ticker}
                      className="border-t border-terminal-border/50"
                    >
                      <td className="py-2 pr-2 font-semibold text-sky-300">
                        {a.ticker}
                      </td>
                      <td className="py-2 pr-2 text-zinc-300">{a.name}</td>
                      <td className="py-2 pr-2 text-zinc-500">{a.nse}</td>
                      <td className="py-2 pr-2 text-zinc-500">{a.sector}</td>
                      <td className="py-2 pr-2 text-right text-zinc-200">
                        {a.last != null ? a.last.toFixed(2) : "—"}
                      </td>
                      <td
                        className={`py-2 text-right font-semibold ${pctClass(a.changePct)}`}
                      >
                        {a.changePct != null
                          ? `${a.changePct >= 0 ? "+" : ""}${a.changePct.toFixed(2)}%`
                          : a.error || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">
              {data?.adrs?.error || "No ADR data"}
            </p>
          )}
        </Panel>

      {/* News */}
      <Panel
        title="Important news"
        subtitle={data?.news.error || "Market headlines"}
      >
        {data?.news.items?.length ? (
          <ul className="space-y-2.5">
            {data.news.items.map((n, i) => (
              <li key={`${n.title}-${i}`} className="border-b border-terminal-border/40 pb-2 last:border-0">
                <a
                  href={n.link || "#"}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-sky-300 hover:text-sky-200 hover:underline"
                >
                  {n.title}
                </a>
                <div className="mt-0.5 font-mono text-[11px] text-zinc-600">
                  {n.source}
                  {n.published ? ` · ${new Date(n.published).toLocaleString("en-IN")}` : ""}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-500">No headlines loaded.</p>
        )}
      </Panel>

      {data?.notes?.length ? (
        <p className="text-xs text-zinc-600">{data.notes.join(" ")}</p>
      ) : null}
    </div>
  );
}

function Metric({
  label,
  value,
  sub,
  subClass,
}: {
  label: string;
  value: string;
  sub?: string;
  subClass?: string;
}) {
  return (
    <div className="rounded-xl border border-terminal-border bg-terminal-panel/40 px-3 py-2.5">
      <div className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-0.5 font-mono text-lg text-zinc-100">{value}</div>
      {sub && <div className={`font-mono text-xs ${subClass || "text-zinc-500"}`}>{sub}</div>}
    </div>
  );
}

function Panel({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-terminal-border bg-terminal-panel/40">
      <div className="border-b border-terminal-border px-4 py-3">
        <h3 className="text-sm font-semibold text-zinc-200">{title}</h3>
        {subtitle && <div className="mt-0.5 text-xs text-zinc-500">{subtitle}</div>}
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function Mini({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="font-mono text-sm text-zinc-100">{value}</div>
      {hint && <div className="font-mono text-[11px] text-zinc-600">{hint}</div>}
    </div>
  );
}
