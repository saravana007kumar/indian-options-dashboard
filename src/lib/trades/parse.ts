import type { TradeLeg, TradeSession, TradesBook } from "./types";

function num(v: string | undefined | null): number | null {
  if (v == null) return null;
  const s = String(v).trim().replace(/,/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseDurationMin(
  entryDate: string,
  entryTime: string,
  exitDate: string,
  exitTime: string
): number | null {
  try {
    const e = new Date(`${entryDate} ${entryTime.trim()}`);
    const x = new Date(`${exitDate} ${exitTime.trim()}`);
    if (Number.isNaN(e.getTime()) || Number.isNaN(x.getTime())) return null;
    return Math.round((x.getTime() - e.getTime()) / 60000);
  } catch {
    return null;
  }
}

function isEarlyExit(exitTime: string): boolean {
  const t = exitTime.trim().toUpperCase();
  // Treat exits before ~3:20 PM as early (stop / roll-out of book)
  const m = t.match(/^(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return !/3:2\d/i.test(t);
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = m[4].toUpperCase();
  if (ap === "PM" && h !== 12) h += 12;
  if (ap === "AM" && h === 12) h = 0;
  const mins = h * 60 + min;
  return mins < 15 * 60 + 20;
}

/**
 * Parse backtest trade CSV (parent rows + .leg children). Dedupes triplicated sessions.
 */
export function parseTradesCsv(csvText: string, fileName = "trades.csv"): TradesBook {
  const lines = csvText.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) {
    throw new Error("CSV is empty or missing header");
  }

  const header = parseCsvLine(lines[0]).map((h) => h.trim().replace(/^"|"$/g, ""));
  const col = (name: string) => {
    const i = header.findIndex((h) => h.toLowerCase() === name.toLowerCase());
    if (i < 0) throw new Error(`Missing column: ${name}`);
    return i;
  };

  const iIndex = col("Index");
  const iEntryDate = col("Entry Date");
  const iEntryTime = col("Entry Time");
  const iExitDate = col("Exit Date");
  const iExitTime = col("Exit Time");
  const iType = header.findIndex((h) => h.toLowerCase() === "type");
  const iStrike = header.findIndex((h) => h.toLowerCase() === "strike");
  const iBs = header.findIndex((h) => h.toLowerCase() === "b/s");
  const iQty = header.findIndex((h) => h.toLowerCase() === "qty");
  const iEntryPx = header.findIndex((h) => h.toLowerCase() === "entry price");
  const iExitPx = header.findIndex((h) => h.toLowerCase() === "exit price");
  const iVix = header.findIndex((h) => h.toLowerCase() === "vix");
  const iPnl = col("P/L");

  const parentsRaw: Array<{
    index: string;
    entryDate: string;
    entryTime: string;
    exitDate: string;
    exitTime: string;
    vix: number | null;
    pnl: number;
  }> = [];
  const legsByParent = new Map<string, TradeLeg[]>();

  for (let li = 1; li < lines.length; li++) {
    const cols = parseCsvLine(lines[li]);
    if (!cols[iIndex]?.trim()) continue;
    const index = cols[iIndex].trim();
    const entryDate = cols[iEntryDate]?.trim() || "";
    const entryTime = cols[iEntryTime]?.trim() || "";
    const exitDate = cols[iExitDate]?.trim() || "";
    const exitTime = cols[iExitTime]?.trim() || "";
    const pnl = num(cols[iPnl]) ?? 0;
    const vix = iVix >= 0 ? num(cols[iVix]) : null;

    if (!index.includes(".")) {
      parentsRaw.push({ index, entryDate, entryTime, exitDate, exitTime, vix, pnl });
      continue;
    }

    const parentIndex = index.split(".")[0];
    const typeRaw = (iType >= 0 ? cols[iType] : "").trim().toUpperCase();
    const type = typeRaw === "CE" || typeRaw === "PE" ? typeRaw : "";
    const sideRaw = (iBs >= 0 ? cols[iBs] : "").trim();
    const side = sideRaw === "Buy" || sideRaw === "Sell" ? sideRaw : "";
    const leg: TradeLeg = {
      index,
      parentIndex,
      entryDate,
      entryTime,
      exitDate,
      exitTime,
      type,
      strike: iStrike >= 0 ? num(cols[iStrike]) : null,
      side,
      qty: iQty >= 0 ? num(cols[iQty]) ?? 0 : 0,
      entryPrice: iEntryPx >= 0 ? num(cols[iEntryPx]) : null,
      exitPrice: iExitPx >= 0 ? num(cols[iExitPx]) : null,
      vix,
      pnl,
    };
    const list = legsByParent.get(parentIndex) || [];
    list.push(leg);
    legsByParent.set(parentIndex, list);
  }

  // Deduplicate identical sessions (common export artifact: 3× copies)
  const seen = new Set<string>();
  const sessions: TradeSession[] = [];
  for (const p of parentsRaw) {
    const key = [
      p.entryDate,
      p.entryTime,
      p.exitDate,
      p.exitTime,
      p.vix ?? "",
      p.pnl,
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    sessions.push({
      index: p.index,
      entryDate: p.entryDate,
      entryTime: p.entryTime,
      exitDate: p.exitDate,
      exitTime: p.exitTime,
      vix: p.vix,
      pnl: p.pnl,
      legs: legsByParent.get(p.index) || [],
      earlyExit: isEarlyExit(p.exitTime),
      durationMin: parseDurationMin(p.entryDate, p.entryTime, p.exitDate, p.exitTime),
    });
  }

  sessions.sort((a, b) =>
    `${a.entryDate} ${a.entryTime}`.localeCompare(`${b.entryDate} ${b.entryTime}`)
  );

  const days = new Set(sessions.map((s) => s.entryDate));
  const totalPnl = sessions.reduce((a, s) => a + s.pnl, 0);
  const copies =
    parentsRaw.length > 0 && sessions.length > 0
      ? Math.round(parentsRaw.length / sessions.length)
      : 1;

  return {
    id: `book_${Date.now()}`,
    uploadedAt: new Date().toISOString(),
    fileName,
    rawParentCount: parentsRaw.length,
    sessions,
    tradingDays: days.size,
    startDate: sessions[0]?.entryDate || "",
    endDate: sessions[sessions.length - 1]?.entryDate || "",
    totalPnl,
    note:
      copies > 1
        ? `Deduped ${copies}× identical session copies (${parentsRaw.length} → ${sessions.length}).`
        : `Parsed ${sessions.length} sessions.`,
  };
}
