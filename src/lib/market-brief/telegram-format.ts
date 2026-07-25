import { escapeHtml } from "@/lib/telegram";
import type { MarketBriefPayload } from "@/lib/market-brief/compose";
import type { MarketBiasVerdict } from "@/lib/market-brief/verdict";

type BriefForTelegram = Omit<MarketBriefPayload, "telegramText" | "verdict" | "ok">;

function pad(s: string, width: number, align: "left" | "right" = "left") {
  const t = s.length > width ? s.slice(0, width) : s;
  return align === "right" ? t.padStart(width) : t.padEnd(width);
}

function fmt(n: number | null | undefined, d = 0) {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-IN", {
    maximumFractionDigits: d,
    minimumFractionDigits: 0,
  });
}

function fmtPct(n: number | null | undefined, d = 1) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`;
}

function fmtCr(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${Math.round(n).toLocaleString("en-IN")}`;
}

function tableBlock(title: string, lines: string[]): string {
  const body = lines.join("\n");
  return `<b>${escapeHtml(title)}</b>\n<pre>${escapeHtml(body)}</pre>`;
}

/** Clean Telegram HTML — monospace tables for mobile alignment. */
export function formatMarketBriefTelegram(
  payload: BriefForTelegram,
  verdict: MarketBiasVerdict
): string {
  const modeTitle = payload.mode === "pre" ? "PRE-MARKET" : "POST-MARKET";
  const timeParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "short",
  }).formatToParts(new Date());
  const get = (t: string) => timeParts.find((p) => p.type === t)?.value || "";
  const when = `${get("weekday")} ${get("day")} ${get("month")}  ${get("hour")}:${get("minute")} IST`;

  const scoreStr = `${verdict.score >= 0 ? "+" : ""}${verdict.score}`;
  const conf = verdict.confidence.toUpperCase();

  // Why table
  const whyRows = verdict.reasons
    .filter((r) => r.weight !== 0)
    .slice(0, 6)
    .map((r) => {
      const mark = r.lean === "bullish" ? "+" : r.lean === "bearish" ? "-" : ".";
      return `${mark} ${pad(r.factor, 8)} ${r.detail}`;
    });
  const whyTable = whyRows.length
    ? tableBlock("Why", whyRows)
    : tableBlock("Why", [". Mixed / insufficient signals"]);

  // Levels table
  const lv = payload.levels;
  const levelHeader =
    `${pad("Level", 10)} ${pad("Value", 12, "right")}`;
  const levelRule = "-".repeat(levelHeader.length);
  const levelRows = [
    levelHeader,
    levelRule,
    `${pad("PDH", 10)} ${pad(fmt(lv.prevHigh, 0), 12, "right")}`,
    `${pad("PDL", 10)} ${pad(fmt(lv.prevLow, 0), 12, "right")}`,
    `${pad("PDC", 10)} ${pad(fmt(lv.prevClose, 0), 12, "right")}`,
    `${pad("Pivot", 10)} ${pad(fmt(lv.pivot, 0), 12, "right")}`,
    `${pad("R1", 10)} ${pad(fmt(lv.r1, 0), 12, "right")}`,
    `${pad("S1", 10)} ${pad(fmt(lv.s1, 0), 12, "right")}`,
    `${pad("CE wall", 10)} ${pad(fmt(lv.callWall, 0), 12, "right")}`,
    `${pad("PE wall", 10)} ${pad(fmt(lv.putWall, 0), 12, "right")}`,
    `${pad("Max pain", 10)} ${pad(fmt(lv.maxPain, 0), 12, "right")}`,
  ];

  // Macros table
  const nifty = payload.macros.find((m) => m.id === "nifty");
  const crude = payload.macros.find((m) => m.id === "crude");
  const usdinr = payload.macros.find((m) => m.id === "usdinr");
  const gold = payload.macros.find((m) => m.id === "gold");
  const vix =
    payload.straddleVix.vix ??
    payload.macros.find((m) => m.id === "vix")?.last;
  const vixChg =
    payload.straddleVix.vixChangePct ??
    payload.macros.find((m) => m.id === "vix")?.changePct;

  const macroHeader =
    `${pad("Item", 10)} ${pad("Last", 8, "right")} ${pad("Chg%", 7, "right")}`;
  const macroRule = "-".repeat(macroHeader.length);
  const macroRows = [
    macroHeader,
    macroRule,
    `${pad("Nifty", 10)} ${pad(fmt(nifty?.last ?? payload.oi.spot, 0), 8, "right")} ${pad(fmtPct(nifty?.changePct), 7, "right")}`,
    `${pad("VIX", 10)} ${pad(fmt(vix, 2), 8, "right")} ${pad(fmtPct(vixChg), 7, "right")}`,
    `${pad("Straddle", 10)} ${pad(fmt(payload.straddleVix.straddle, 0), 8, "right")} ${pad("—", 7, "right")}`,
    `${pad("USDINR", 10)} ${pad(fmt(usdinr?.last, 2), 8, "right")} ${pad(fmtPct(usdinr?.changePct), 7, "right")}`,
    `${pad("Crude", 10)} ${pad(fmt(crude?.last, 1), 8, "right")} ${pad(fmtPct(crude?.changePct), 7, "right")}`,
    `${pad("Gold", 10)} ${pad(fmt(gold?.last, 0), 8, "right")} ${pad(fmtPct(gold?.changePct), 7, "right")}`,
    `${pad("PCR", 10)} ${pad(fmt(payload.oi.pcr, 2), 8, "right")} ${pad(payload.oi.bias || "—", 7, "right")}`,
  ];

  // Flows table
  const fii = payload.fiiDii.latest;
  const flowHeader =
    `${pad("Cat", 6)} ${pad("Buy", 8, "right")} ${pad("Sell", 8, "right")} ${pad("Net", 8, "right")}`;
  const flowRule = "-".repeat(flowHeader.length);
  const flowRows = fii
    ? [
        flowHeader,
        flowRule,
        `${pad("FII", 6)} ${pad(fmtCr(fii.fiiBuy).replace("+", ""), 8, "right")} ${pad(fmtCr(fii.fiiSell).replace("+", ""), 8, "right")} ${pad(fmtCr(fii.fiiNet), 8, "right")}`,
        `${pad("DII", 6)} ${pad(fmtCr(fii.diiBuy).replace("+", ""), 8, "right")} ${pad(fmtCr(fii.diiSell).replace("+", ""), 8, "right")} ${pad(fmtCr(fii.diiNet), 8, "right")}`,
        "",
        `Date ${fii.date || "—"}  (Cr)`,
      ]
    : ["FII/DII unavailable"];

  // ADR table
  let adrBlock = "";
  const adrQuotes = payload.adrs.quotes.filter((q) => q.changePct != null);
  if (adrQuotes.length) {
    const adrHeader =
      `${pad("ADR", 6)} ${pad("NSE", 10)} ${pad("Last$", 7, "right")} ${pad("Chg%", 6, "right")}`;
    const adrRule = "-".repeat(adrHeader.length);
    const adrBody = adrQuotes.slice(0, 8).map((q) => {
      return (
        `${pad(q.ticker, 6)} ${pad(q.nse === "—" ? "-" : q.nse, 10)} ` +
        `${pad(q.last != null ? q.last.toFixed(2) : "—", 7, "right")} ` +
        `${pad(fmtPct(q.changePct), 6, "right")}`
      );
    });
    const avg = fmtPct(payload.adrs.avgChangePct);
    adrBlock =
      `\n\n` +
      tableBlock(
        `ADRs  avg ${avg}  (${payload.adrs.up}↑ ${payload.adrs.down}↓)`,
        [adrHeader, adrRule, ...adrBody]
      );
  }

  return (
    `${verdict.emoji} <b>${modeTitle} · ${verdict.label}</b>\n` +
    `Score <code>${scoreStr}</code> · Conf <code>${conf}</code>\n` +
    `<code>${escapeHtml(when)}</code>\n` +
    `${escapeHtml(verdict.summary)}\n\n` +
    `${whyTable}\n\n` +
    `${tableBlock("Levels", levelRows)}\n\n` +
    `${tableBlock("Macros", macroRows)}\n\n` +
    `${tableBlock("Flows (Cr)", flowRows)}` +
    adrBlock +
    `\n\n<i>Educational content — not investment advice.</i>`
  );
}
