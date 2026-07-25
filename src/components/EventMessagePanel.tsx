"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  runOiIntelligence,
  type EventMessage,
  type Sentiment,
  type Severity,
  type SnapInput,
  type StraddlePoint,
} from "@/lib/oi-intel";
import { formatTimeIST } from "@/lib/utils";

const SENTIMENT_STYLES: Record<
  Sentiment,
  { border: string; text: string; badge: string; label: string }
> = {
  positive: {
    border: "border-emerald-500/40 bg-emerald-500/5",
    text: "text-emerald-300",
    badge: "bg-emerald-500/20 text-emerald-300",
    label: "+",
  },
  negative: {
    border: "border-rose-500/40 bg-rose-500/5",
    text: "text-rose-300",
    badge: "bg-rose-500/20 text-rose-300",
    label: "−",
  },
  neutral: {
    border: "border-zinc-500/35 bg-white/[0.03]",
    text: "text-zinc-100",
    badge: "bg-zinc-600/40 text-zinc-200",
    label: "·",
  },
};

function toSnapInputs(raw: Array<Record<string, unknown>>): SnapInput[] {
  return raw.map((s) => {
    const strikes = Array.isArray(s.strikes)
      ? (s.strikes as Array<Record<string, unknown>>).map((st) => ({
          strike: Number(st.strike),
          callOi: Number(st.callOi) || 0,
          putOi: Number(st.putOi) || 0,
          callOiChg: Number(st.callOiChg) || 0,
          putOiChg: Number(st.putOiChg) || 0,
        }))
      : undefined;
    return {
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
      pcrChange: s.pcrChange == null ? null : Number(s.pcrChange),
      spotMove: s.spotMove == null ? null : Number(s.spotMove),
      spotMovePct: s.spotMovePct == null ? null : Number(s.spotMovePct),
      marketBias: String(s.marketBias || ""),
      atmStrike: s.atmStrike == null ? null : Number(s.atmStrike),
      strikes,
    };
  });
}

export function EventMessagePanel({
  snapshots,
  strikeStep = 50,
  symbolLabel = "Nifty",
  date,
  expiry,
  symbol = "NIFTY",
  className = "",
}: {
  snapshots: Array<Record<string, unknown>>;
  strikeStep?: number;
  symbolLabel?: string;
  date: string;
  expiry: string;
  symbol?: string;
  className?: string;
}) {
  const [severity, setSeverity] = useState<"all" | Severity>("all");
  const [sentimentFilter, setSentimentFilter] = useState<"all" | Sentiment>("all");
  const [straddles, setStraddles] = useState<StraddlePoint[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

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
            spot: Number(p.spot) || 0,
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

  const messages = useMemo(() => {
    const snaps = toSnapInputs(snapshots);
    return runOiIntelligence(snaps, { straddles, strikeStep, limit: 100 });
  }, [snapshots, straddles, strikeStep]);

  const filtered = useMemo(() => {
    return messages.filter((m) => {
      if (severity !== "all" && m.severity !== severity) return false;
      if (sentimentFilter !== "all" && m.sentiment !== sentimentFilter) return false;
      return true;
    });
  }, [messages, severity, sentimentFilter]);

  const selectedIds = useMemo(
    () => filtered.filter((m) => selected[m.id]).map((m) => m.id),
    [filtered, selected]
  );

  async function sendSelected() {
    const batch = filtered.filter((m) => selected[m.id]);
    if (!batch.length) {
      setStatus("Select at least one event.");
      return;
    }
    setSending(true);
    setStatus(null);
    try {
      const res = await fetch("/api/telegram/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbolLabel: symbolLabel.toUpperCase(),
          messages: batch.map((m) => ({
            title: m.title,
            body: m.body,
            timestamp: m.timestamp,
            sentiment: m.sentiment,
            severity: m.severity,
            strike: m.strike ?? null,
          })),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        sent?: number;
        error?: string;
        errors?: string[];
      };
      if (!res.ok || !json.ok) {
        setStatus(json.error || json.errors?.[0] || "Send failed");
      } else {
        setStatus(`Sent ${json.sent} to Telegram`);
        setSelected({});
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Send failed");
    } finally {
      setSending(false);
    }
  }

  if (!snapshots.length) {
    return (
      <Card className={`flex flex-col ${className}`}>
        <CardHeader className="pb-2 pt-3">
          <CardTitle className="text-sm">Events — {symbolLabel}</CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <p className="py-4 text-center text-[11px] leading-relaxed text-zinc-500">
            No OI snapshots for this date.
            <br />
            Pick a history date with data (e.g.{" "}
            <span className="font-mono text-zinc-300">2026-07-23</span>), or use{" "}
            <span className="text-zinc-300">Seed Friday</span> / Collect on a
            trading day.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={`flex flex-col ${className}`}>
      <CardHeader className="space-y-2 pb-2 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm">Events — {symbolLabel}</CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next: Record<string, boolean> = {};
                for (const m of filtered) next[m.id] = true;
                setSelected(next);
              }}
              className="rounded border border-terminal-border px-1.5 py-0.5 text-[10px] text-zinc-400 hover:text-zinc-200"
            >
              Select visible
            </button>
            <button
              type="button"
              onClick={() => setSelected({})}
              className="rounded border border-terminal-border px-1.5 py-0.5 text-[10px] text-zinc-500 hover:text-zinc-300"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={sending || selectedIds.length === 0}
              onClick={() => void sendSelected()}
              className="rounded bg-sky-700 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-sky-600 disabled:opacity-40"
            >
              {sending
                ? "Sending…"
                : `Send ${selectedIds.length || ""} to Telegram`.trim()}
            </button>
          </div>
        </div>
        {status && (
          <p className="font-mono text-[10px] text-zinc-400">{status}</p>
        )}
        <div className="flex flex-wrap gap-1">
          {(
            [
              ["all", "All"],
              ["positive", "+"],
              ["negative", "−"],
              ["neutral", "·"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSentimentFilter(k)}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                sentimentFilter === k
                  ? k === "positive"
                    ? "bg-emerald-600/40 text-emerald-200"
                    : k === "negative"
                      ? "bg-rose-600/40 text-rose-200"
                      : "bg-zinc-700 text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {label}
            </button>
          ))}
          <span className="mx-0.5 text-zinc-700">|</span>
          {(
            [
              ["all", "All"],
              ["high", "H"],
              ["warning", "W"],
              ["info", "I"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSeverity(k)}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                severity === k ? "bg-zinc-700 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex-1 overflow-hidden pt-0">
        {filtered.length === 0 ? (
          <p className="py-4 text-center text-[11px] text-zinc-500">No events</p>
        ) : (
          <ul className="max-h-[min(70vh,640px)] space-y-1.5 overflow-y-auto pr-0.5">
            {filtered.map((m) => (
              <MessageRow
                key={m.id}
                m={m}
                checked={!!selected[m.id]}
                onToggle={() =>
                  setSelected((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                }
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function MessageRow({
  m,
  checked,
  onToggle,
}: {
  m: EventMessage;
  checked: boolean;
  onToggle: () => void;
}) {
  const s = SENTIMENT_STYLES[m.sentiment];
  return (
    <li className={`rounded border px-2 py-1.5 ${s.border}`}>
      <div className="flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="accent-sky-500"
          aria-label={`Select ${m.title}`}
        />
        <span className={`rounded px-1 text-[9px] font-bold ${s.badge}`}>{s.label}</span>
        <span className="font-mono text-[9px] text-zinc-500">
          {formatTimeIST(m.timestamp).slice(0, 5)}
        </span>
        {m.strike != null && (
          <span className="font-mono text-[9px] text-zinc-400">{m.strike}</span>
        )}
        <span className="ml-auto font-mono text-[9px] text-zinc-500">
          {Math.round(m.confidence * 100)}%
        </span>
      </div>
      <p className={`mt-0.5 text-[11px] font-semibold leading-tight ${s.text}`}>{m.title}</p>
      <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-zinc-500">{m.body}</p>
    </li>
  );
}
