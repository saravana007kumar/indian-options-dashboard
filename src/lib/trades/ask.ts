import { KiteClient } from "@/lib/kite";
import { analyzeBook, formatInr, sessionsOnDate } from "./analytics";
import { askWithCursorAgent } from "./cursor-ask";
import { isCursorConfigured } from "./env-pick";
import { digDay, renderDayContext } from "./dig";
import {
  analyzePeakMtmByDte,
  renderPeakMtmByDte,
} from "./peak-mtm-dte";
import {
  analyzeProfitToLossReversals,
  renderReversalReport,
} from "./reversal";
import { bookSummary } from "./store";
import type { TradesBook } from "./types";

export type AskResult = {
  answer: string;
  intent: string;
  dugDates?: string[];
  kiteConnected: boolean;
  engine?: "cursor" | "local";
  model?: string;
};

function extractDates(q: string): string[] {
  const found = new Set<string>();
  for (const m of q.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
    found.add(`${m[1]}-${m[2]}-${m[3]}`);
  }
  for (const m of q.matchAll(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/g)) {
    found.add(`${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`);
  }
  const months: Record<string, string> = {
    jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
    apr: "04", april: "04", may: "05", jun: "06", june: "06", jul: "07", july: "07",
    aug: "08", august: "08", sep: "09", sept: "09", september: "09",
    oct: "10", october: "10", nov: "11", november: "11", dec: "12", december: "12",
  };
  for (const m of q.matchAll(
    /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s*,?\s*(20\d{2})\b/gi
  )) {
    const mon = months[m[2].toLowerCase().slice(0, 3)] || months[m[2].toLowerCase()];
    if (mon) found.add(`${m[3]}-${mon}-${m[1].padStart(2, "0")}`);
  }
  for (const m of q.matchAll(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})\s*,?\s*(20\d{2})\b/gi
  )) {
    const mon = months[m[1].toLowerCase().slice(0, 3)] || months[m[1].toLowerCase()];
    if (mon) found.add(`${m[3]}-${mon}-${m[2].padStart(2, "0")}`);
  }
  return [...found];
}

/**
 * Intent for local fast-path tools. Cursor agent handles free-form when configured.
 * IMPORTANT: do not match bare "mtm" → reversal (that caused identical answers).
 */
function detectIntent(q: string): string {
  const s = q.toLowerCase();
  if (/\bdte\b/.test(s) || /(peak\s*mtm|mtm\s*by\s*dte|by\s*dte|days?\s*to\s*expir)/i.test(s)) {
    return "peak_mtm_dte";
  }
  if (
    /(profit\s*(to|→|->)\s*loss|gave\s*back|give\s*back|from profit to loss|profit.?loss.?revers)/i.test(
      s
    ) ||
    (/\breversal\b/.test(s) && /(profit|loss|mtm|how many|count)/i.test(s))
  ) {
    return "reversal";
  }
  if (extractDates(q).length) return "dig_date";
  if (/(summary|overview|overall|performance|how did|total pnl|net pnl)/i.test(s)) return "summary";
  if (/(drawdown|max dd|underwater)/i.test(s)) return "drawdown";
  if (/(worst|best).*(day|session)|top (winner|loser)/i.test(s)) return "extremes";
  if (/(thursday|weekday|monday|tuesday|wednesday|friday|expiry day)/i.test(s)) return "weekday";
  if (/\bvix\b|volatility bucket/i.test(s)) return "vix";
  if (/(month|yearly|year wise|by year)/i.test(s)) return "calendar";
  if (/(early exit|eod|end of day)/i.test(s)) return "exit";
  if (/(ce|pe|call|put).*(vs|versus|contribut)/i.test(s) || /which side/i.test(s)) return "ce_pe";
  if (/(profit factor|win rate|expectancy)/i.test(s)) return "stats";
  return "open";
}

function renderSummary(book: TradesBook) {
  const a = analyzeBook(book);
  return [
    `## Book summary — ${book.fileName}`,
    book.note ? `_${book.note}_` : "",
    "",
    `- Period: **${a.startDate} → ${a.endDate}** (${a.tradingDays} days, ${a.sessions} sessions)`,
    `- Net P/L: **${formatInr(a.totalPnl)}**`,
    `- Win rate: **${a.winRate.toFixed(1)}%** (${a.wins}W / ${a.losses}L)`,
    `- Profit factor: **${a.profitFactor?.toFixed(2) ?? "n/a"}**`,
    `- Expectancy: **${formatInr(a.expectancy)}** / session`,
    `- Avg win / loss: ${formatInr(a.avgWin)} / ${formatInr(a.avgLoss)}`,
    `- Max drawdown: **${formatInr(a.maxDrawdown)}** (${a.ddPeakDate} → ${a.ddTroughDate})`,
    `- Recovery factor: **${a.recoveryFactor?.toFixed(1) ?? "n/a"}×**`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function answerDigDates(
  kite: KiteClient,
  book: TradesBook,
  dates: string[]
): Promise<AskResult> {
  const parts: string[] = [];
  for (const d of dates.slice(0, 5)) {
    const ctx = await digDay(kite, book, d);
    parts.push(renderDayContext(ctx));
    const sess = sessionsOnDate(book, d);
    if (sess.length) {
      parts.push("#### Sessions / legs");
      for (const s of sess) {
        parts.push(
          `- Session ${s.index}: ${s.entryTime} → ${s.exitTime} · P/L **${formatInr(s.pnl)}** · VIX ${s.vix ?? "—"} · ${s.earlyExit ? "early exit" : "EOD"} · ${s.legs.length} legs`
        );
        for (const leg of s.legs.slice(0, 12)) {
          parts.push(
            `  - ${leg.type} ${leg.strike} ${leg.side} @ ${leg.entryPrice} → ${leg.exitPrice} = ${formatInr(leg.pnl)}`
          );
        }
      }
    }
    parts.push("");
  }
  return {
    answer: parts.join("\n"),
    intent: "dig_date",
    dugDates: dates.slice(0, 5),
    kiteConnected: kite.hasSession,
    engine: "local",
  };
}

/** Precompute tool payloads the Cursor agent (or local path) can use. */
async function gatherTools(
  book: TradesBook,
  kite: KiteClient,
  question: string,
  intent: string
) {
  const analytics = analyzeBook(book);
  const tools: Record<string, unknown> = {
    book: bookSummary(book),
    analytics: {
      totalPnl: analytics.totalPnl,
      winRate: analytics.winRate,
      profitFactor: analytics.profitFactor,
      expectancy: analytics.expectancy,
      maxDrawdown: analytics.maxDrawdown,
      ddPeakDate: analytics.ddPeakDate,
      ddTroughDate: analytics.ddTroughDate,
      yearly: analytics.yearly,
      weekday: analytics.weekday,
      vix: analytics.vix,
      exit: analytics.exit,
      cePnl: analytics.cePnl,
      pePnl: analytics.pePnl,
      bestDays: analytics.bestDays.slice(0, 8),
      worstDays: analytics.worstDays.slice(0, 8),
      losingMonths: analytics.losingMonths,
    },
  };

  const wantsDte =
    intent === "peak_mtm_dte" ||
    /\bdte\b|peak\s*mtm|by\s*dte/i.test(question);
  const wantsReversal =
    intent === "reversal" ||
    /(profit\s*(to|→|->)\s*loss|gave\s*back|reversal)/i.test(question);
  const dates = extractDates(question);

  if (wantsDte) {
    tools.peakMtmByDte = await analyzePeakMtmByDte(book, kite);
  }
  if (wantsReversal) {
    tools.profitToLossReversals = await analyzeProfitToLossReversals(book, kite, {
      minPeak: 3000,
    });
  }
  if (dates.length) {
    const digs = [];
    for (const d of dates.slice(0, 3)) {
      digs.push(await digDay(kite, book, d));
    }
    tools.marketDigs = digs;
  }

  // For open Cursor questions, always attach DTE peak table (common ask) if kite up
  if (intent === "open" && kite.hasSession && !tools.peakMtmByDte) {
    try {
      tools.peakMtmByDte = await analyzePeakMtmByDte(book, kite);
    } catch {
      /* optional */
    }
  }

  return tools;
}

export async function askTrades(
  book: TradesBook,
  question: string,
  kite?: KiteClient
): Promise<AskResult> {
  const client = kite || new KiteClient();
  const intent = detectIntent(question);
  const dates = extractDates(question);
  const connected = client.hasSession;
  const useCursor = isCursorConfigured();

  // --- Local fast paths (exact tools) ---
  if (intent === "peak_mtm_dte") {
    const report = await analyzePeakMtmByDte(book, client);
    let answer = renderPeakMtmByDte(report);
    if (useCursor) {
      try {
        const llm = await askWithCursorAgent({
          question,
          context: { peakMtmByDte: report, book: bookSummary(book) },
        });
        answer = `${llm.answer}\n\n---\n### Raw DTE table\n${answer}`;
        return {
          intent,
          kiteConnected: connected,
          engine: "cursor",
          model: llm.model,
          answer,
        };
      } catch (e) {
        answer += `\n\n_Cursor API fallback skipped: ${e instanceof Error ? e.message : "error"}_`;
      }
    }
    return { intent, kiteConnected: connected, engine: "local", answer };
  }

  if (intent === "dig_date" && dates.length) {
    const local = await answerDigDates(client, book, dates);
    if (useCursor) {
      try {
        const tools = await gatherTools(book, client, question, intent);
        const llm = await askWithCursorAgent({
          question,
          context: tools,
        });
        return {
          ...local,
          engine: "cursor",
          model: llm.model,
          answer: `${llm.answer}\n\n---\n### Market dig detail\n${local.answer}`,
        };
      } catch {
        return local;
      }
    }
    return local;
  }

  if (intent === "reversal") {
    const report = await analyzeProfitToLossReversals(book, client, { minPeak: 3000 });
    let answer = renderReversalReport(report);
    if (useCursor) {
      try {
        const llm = await askWithCursorAgent({
          question,
          context: { profitToLossReversals: report, book: bookSummary(book) },
        });
        answer = `${llm.answer}\n\n---\n### Raw reversal stats\n${answer}`;
        return {
          intent,
          kiteConnected: connected,
          dugDates: report.examples.slice(0, 8).map((e) => e.date),
          engine: "cursor",
          model: llm.model,
          answer,
        };
      } catch (e) {
        answer += `\n\n_Cursor API: ${e instanceof Error ? e.message : "error"}_`;
      }
    }
    return {
      intent,
      kiteConnected: connected,
      dugDates: report.examples.slice(0, 8).map((e) => e.date),
      engine: "local",
      answer,
    };
  }

  if (intent === "summary" || intent === "stats") {
    return { intent, kiteConnected: connected, engine: "local", answer: renderSummary(book) };
  }

  if (intent === "drawdown") {
    const a = analyzeBook(book);
    return {
      intent,
      kiteConnected: connected,
      engine: "local",
      answer: [
        `## Drawdown`,
        `- Max DD: **${formatInr(a.maxDrawdown)}**`,
        `- Peak date: ${a.ddPeakDate}`,
        `- Trough date: ${a.ddTroughDate}`,
        `- Recovery factor: ${a.recoveryFactor?.toFixed(2) ?? "n/a"}×`,
      ].join("\n"),
    };
  }

  if (intent === "extremes") {
    const a = analyzeBook(book);
    return {
      intent,
      kiteConnected: connected,
      engine: "local",
      answer: [
        "## Best days",
        ...a.bestDays.slice(0, 5).map((d, i) => `${i + 1}. ${d.date} ${formatInr(d.pnl)}`),
        "",
        "## Worst days",
        ...a.worstDays.slice(0, 5).map((d, i) => `${i + 1}. ${d.date} ${formatInr(d.pnl)}`),
      ].join("\n"),
    };
  }

  if (intent === "weekday") {
    const a = analyzeBook(book);
    return {
      intent,
      kiteConnected: connected,
      engine: "local",
      answer: [
        "## Weekday breakdown (sessions)",
        ...a.weekday.map(
          (w) =>
            `- **${w.day}**: n=${w.n} · P/L ${formatInr(w.pnl)} · avg ${formatInr(w.avg)} · WR ${w.wr.toFixed(1)}%`
        ),
      ].join("\n"),
    };
  }

  if (intent === "vix") {
    const a = analyzeBook(book);
    return {
      intent,
      kiteConnected: connected,
      engine: "local",
      answer: [
        "## By India VIX (from trade report)",
        ...a.vix.map(
          (v) =>
            `- **${v.bucket}**: n=${v.n} · ${formatInr(v.pnl)} · avg ${formatInr(v.avg)} · WR ${v.wr.toFixed(1)}%`
        ),
      ].join("\n"),
    };
  }

  if (intent === "calendar") {
    const a = analyzeBook(book);
    return {
      intent,
      kiteConnected: connected,
      engine: "local",
      answer: [
        "## Yearly",
        ...Object.entries(a.yearly).map(([y, v]) => `- ${y}: ${formatInr(v as number)}`),
        "",
        "## Monthly",
        ...a.monthly.map((m) => `- ${m.month}: ${formatInr(m.pnl)}`),
      ].join("\n"),
    };
  }

  if (intent === "exit") {
    const a = analyzeBook(book);
    return {
      intent,
      kiteConnected: connected,
      engine: "local",
      answer: [
        "## Exit behavior",
        `- **EOD holds**: n=${a.exit.eod.n} · ${formatInr(a.exit.eod.pnl)} · avg ${formatInr(a.exit.eod.avg)} · WR ${a.exit.eod.wr.toFixed(1)}%`,
        `- **Early exits**: n=${a.exit.early.n} · ${formatInr(a.exit.early.pnl)} · avg ${formatInr(a.exit.early.avg)} · WR ${a.exit.early.wr.toFixed(1)}%`,
      ].join("\n"),
    };
  }

  if (intent === "ce_pe") {
    const a = analyzeBook(book);
    return {
      intent,
      kiteConnected: connected,
      engine: "local",
      answer: [
        "## CE vs PE contribution (legs)",
        `- CE: **${formatInr(a.cePnl)}**`,
        `- PE: **${formatInr(a.pePnl)}**`,
      ].join("\n"),
    };
  }

  // --- Open questions: Cursor agent with tools, or help ---
  if (useCursor) {
    try {
      const tools = await gatherTools(book, client, question, intent);
      const llm = await askWithCursorAgent({ question, context: tools });
      return {
        intent: "open",
        kiteConnected: connected,
        engine: "cursor",
        model: llm.model,
        answer: llm.answer,
      };
    } catch (e) {
      return {
        intent: "open",
        kiteConnected: connected,
        engine: "local",
        answer: [
          `Cursor API error: ${e instanceof Error ? e.message : "failed"}`,
          "",
          "Add a valid `CURSOR_API_KEY` to `.env` from https://cursor.com/dashboard/integrations",
          "Or ask a specific local question: peak MTM by DTE, summary, reversal count, dig YYYY-MM-DD.",
        ].join("\n"),
      };
    }
  }

  return {
    intent: "help",
    kiteConnected: connected,
    engine: "local",
    answer: [
      "## Need Cursor API for free-form questions",
      "Keyword routing can't answer every phrasing. To unlock full Q&A:",
      "1. Create a key at https://cursor.com/dashboard/integrations",
      "2. Add to `.env`: `CURSOR_API_KEY=cursor_...`",
      "3. Restart `npm run dev`",
      "",
      "Or ask a supported local query now:",
      "- `What is peak MTM by DTE?`",
      "- `How many times profit flipped to loss on reversal?`",
      "- `Give me a full summary`",
      "- `What happened on 2024-06-04?`",
      "",
      connected ? "✓ Kite connected" : "✗ Login Zerodha for historical digs",
      `Book: **${book.fileName}** · ${book.sessions.length} sessions · ${formatInr(book.totalPnl)}`,
    ].join("\n"),
  };
}

export const SUGGESTED_QUESTIONS = [
  "What is peak MTM by DTE?",
  "How many times profit flipped to loss on reversal?",
  "Give me a full summary",
  "What is my max drawdown?",
  "Best and worst days",
  "How do Thursdays perform?",
  "Break down by VIX",
  "What happened on 2024-06-04?",
];
