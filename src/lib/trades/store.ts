import fs from "fs";
import path from "path";
import type { TradesBook } from "./types";

const DIR = path.resolve(process.cwd(), "data/trades");
const CURRENT = path.join(DIR, "current.json");

function ensureDir() {
  fs.mkdirSync(DIR, { recursive: true });
}

export function saveTradesBook(book: TradesBook): void {
  ensureDir();
  fs.writeFileSync(CURRENT, JSON.stringify(book), "utf-8");
  const archive = path.join(DIR, `${book.id}.json`);
  fs.writeFileSync(archive, JSON.stringify(book), "utf-8");
}

export function loadTradesBook(): TradesBook | null {
  try {
    if (!fs.existsSync(CURRENT)) return null;
    return JSON.parse(fs.readFileSync(CURRENT, "utf-8")) as TradesBook;
  } catch {
    return null;
  }
}

export function clearTradesBook(): void {
  if (fs.existsSync(CURRENT)) fs.unlinkSync(CURRENT);
}

export function bookSummary(book: TradesBook) {
  const wins = book.sessions.filter((s) => s.pnl > 0).length;
  const losses = book.sessions.filter((s) => s.pnl < 0).length;
  return {
    id: book.id,
    fileName: book.fileName,
    uploadedAt: book.uploadedAt,
    sessions: book.sessions.length,
    tradingDays: book.tradingDays,
    startDate: book.startDate,
    endDate: book.endDate,
    totalPnl: book.totalPnl,
    wins,
    losses,
    winRate: book.sessions.length ? (wins / book.sessions.length) * 100 : 0,
    note: book.note,
  };
}
