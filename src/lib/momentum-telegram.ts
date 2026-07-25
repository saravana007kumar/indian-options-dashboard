import { runMomentumScanner } from "@/lib/scanner";
import type { UniverseMode } from "@/lib/scanner-universe";
import { escapeHtml, sendTelegramMessage } from "@/lib/telegram";

const MODES: UniverseMode[] = [
  "nifty50",
  "largecap",
  "midcap",
  "smallcap",
  "nifty500",
];

export type MomentumTelegramOpts = {
  mode?: string;
  slot?: string;
  limit?: number;
  dryRun?: boolean;
  forceRefresh?: boolean;
};

export type MomentumTelegramResult = {
  ok: boolean;
  dryRun?: boolean;
  mode: UniverseMode;
  slot: string;
  count: number;
  preview?: string;
  symbols: string[];
  messageId?: number;
  error?: string;
};

function istNowParts() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "short",
  }).formatToParts(new Date());
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value || "";
  return {
    dateLabel: `${get("day")} ${get("month")} ${get("year")}`,
    timeLabel: `${get("hour")}:${get("minute")}`,
    weekday: get("weekday"),
  };
}

function resolveMode(modeRaw: string): UniverseMode {
  return (
    MODES.includes(modeRaw as UniverseMode) ? modeRaw : "nifty500"
  ) as UniverseMode;
}

function pad(s: string, width: number, align: "left" | "right" = "left") {
  const t = s.length > width ? s.slice(0, width) : s;
  return align === "right" ? t.padStart(width) : t.padEnd(width);
}

function fmtPct(n: number) {
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}`;
}

function fmtLtp(n: number) {
  if (n >= 1000) {
    return n.toLocaleString("en-IN", {
      maximumFractionDigits: 0,
      minimumFractionDigits: 0,
    });
  }
  return n.toLocaleString("en-IN", {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  });
}

/** Monospace table for Telegram &lt;pre&gt; — columns stay aligned on mobile. */
function formatBreakoutTable(
  rows: Array<{
    symbol: string;
    close: number;
    ret1d: number;
    momentumScore: number;
    pctVsWeekHigh: number;
  }>
): string {
  const header =
    `${pad("#", 2)} ${pad("Symbol", 11)} ${pad("LTP", 8, "right")} ` +
    `${pad("%Chg", 6, "right")} ${pad("Sc", 4, "right")} ${pad("vsWH", 5, "right")}`;
  const rule = "-".repeat(header.length);
  const body = rows.map((r, i) => {
    const idx = pad(String(i + 1), 2, "right");
    const sym = pad(r.symbol, 11);
    const ltp = pad(fmtLtp(r.close), 8, "right");
    const chg = pad(fmtPct(r.ret1d), 6, "right");
    const sc = pad(String(Math.round(r.momentumScore)), 4, "right");
    const vs = pad(fmtPct(r.pctVsWeekHigh), 5, "right");
    return `${idx} ${sym} ${ltp} ${chg} ${sc} ${vs}`;
  });
  return [header, rule, ...body].join("\n");
}

export async function runMomentumTelegram(
  opts: MomentumTelegramOpts = {}
): Promise<MomentumTelegramResult> {
  const mode = resolveMode(opts.mode || "nifty500");
  const slot = opts.slot || "manual";
  const limit = Math.min(25, Math.max(5, opts.limit ?? 15));
  const dryRun = Boolean(opts.dryRun);
  const forceRefresh = opts.forceRefresh !== false;

  const scan = await runMomentumScanner({
    mode,
    flags: { crossingWeekHigh: true, matchAll: true },
    minConfirm: 0,
    forceRefresh,
  });

  const breakouts = scan.rows
    .filter((r) => r.crossingWeekHigh && r.dataOk !== false && r.close > 0)
    .sort(
      (a, b) => b.momentumScore - a.momentumScore || b.ret1d - a.ret1d
    )
    .slice(0, limit);

  const { dateLabel, timeLabel } = istNowParts();
  const modeLabel =
    mode === "nifty50"
      ? "Nifty 50"
      : mode === "largecap"
        ? "Nifty 100"
        : mode === "nifty500"
          ? "Nifty 500"
          : mode;

  const slotLabel =
    slot === "open"
      ? "Morning 09:20"
      : slot === "close"
        ? "Afternoon 15:00"
        : "Update";

  const howTo =
    `<b>How to use</b>\n` +
    `• <b>Weekly breakout</b> — price at/above the 5-day week high → often a <b>high chance to move higher</b> if volume &amp; market stay supportive\n` +
    `• Prefer higher <b>Sc</b> (momentum score) and stronger <b>%Chg</b>\n` +
    `• <b>vsWH</b> = how far above week high (fresh breakouts near +0%–2% are cleaner)\n` +
    `• Use as a watchlist — confirm with price action before acting`;

  let text: string;
  if (!breakouts.length) {
    text =
      `<b>Weekly Breakouts · ${escapeHtml(modeLabel)}</b>\n` +
      `${escapeHtml(slotLabel)} · <code>${escapeHtml(timeLabel)} IST</code> · ${escapeHtml(dateLabel)}\n\n` +
      `${howTo}\n\n` +
      `No stocks crossing weekly high right now.\n\n` +
      `<i>Educational content — not investment advice.</i>`;
  } else {
    const table = formatBreakoutTable(breakouts);
    text =
      `<b>Weekly Breakouts · ${escapeHtml(modeLabel)}</b>\n` +
      `${escapeHtml(slotLabel)} · <code>${escapeHtml(timeLabel)} IST</code> · ${escapeHtml(dateLabel)}\n` +
      `${breakouts.length} stocks at/above 5-day week high\n\n` +
      `${howTo}\n\n` +
      `<pre>${escapeHtml(table)}</pre>\n\n` +
      `<i>Educational content — not investment advice.</i>`;
  }

  const symbols = breakouts.map((r) => r.symbol);

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      mode,
      slot,
      count: breakouts.length,
      preview: text,
      symbols,
    };
  }

  const sent = await sendTelegramMessage(text);
  if (!sent.ok) {
    return {
      ok: false,
      mode,
      slot,
      count: breakouts.length,
      preview: text,
      symbols,
      error: sent.error,
    };
  }

  return {
    ok: true,
    mode,
    slot,
    count: breakouts.length,
    preview: text,
    symbols,
    messageId: sent.messageId,
  };
}
