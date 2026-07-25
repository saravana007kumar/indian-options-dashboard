import fs from "fs";
import path from "path";
import { fetchYahooDaily } from "@/lib/yahoo-history";

export type AdrQuote = {
  ticker: string;
  name: string;
  nse: string;
  sector: string;
  last: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  high: number | null;
  low: number | null;
  asOf: string | null;
  error?: string;
};

/** Major India ADRs that move overnight and cue next NSE open. */
const ADR_LIST: Array<{
  ticker: string;
  name: string;
  nse: string;
  sector: string;
}> = [
  { ticker: "INFY", name: "Infosys", nse: "INFY", sector: "IT" },
  { ticker: "WIT", name: "Wipro", nse: "WIPRO", sector: "IT" },
  { ticker: "HDB", name: "HDFC Bank", nse: "HDFCBANK", sector: "Bank" },
  { ticker: "IBN", name: "ICICI Bank", nse: "ICICIBANK", sector: "Bank" },
  { ticker: "TTM", name: "Tata Motors", nse: "TATAMOTORS", sector: "Auto" },
  { ticker: "RDY", name: "Dr Reddy's", nse: "DRREDDY", sector: "Pharma" },
  { ticker: "MMYT", name: "MakeMyTrip", nse: "—", sector: "Travel" },
  { ticker: "SIFY", name: "Sify Tech", nse: "SIFY", sector: "IT" },
];

const CACHE_DIR = path.join(process.cwd(), "data", "market-brief");
const CACHE_FILE = path.join(CACHE_DIR, "adrs.json");
const CACHE_TTL_MS = 5 * 60 * 1000;

type CacheShape = { at: number; quotes: AdrQuote[] };

function readCache(): CacheShape | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) as CacheShape;
    if (!raw?.at || Date.now() - raw.at > CACHE_TTL_MS) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeCache(quotes: AdrQuote[]) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({ at: Date.now(), quotes } satisfies CacheShape)
    );
  } catch {
    /* ignore */
  }
}

export async function fetchIndiaAdrs(force = false): Promise<{
  quotes: AdrQuote[];
  avgChangePct: number | null;
  up: number;
  down: number;
  error?: string;
}> {
  if (!force) {
    const cached = readCache();
    if (cached) {
      return summarize(cached.quotes);
    }
  }

  const quotes = await Promise.all(
    ADR_LIST.map(async (a) => {
      try {
        const bars = await fetchYahooDaily(a.ticker, "1mo");
        if (!bars.length) {
          return {
            ...a,
            last: null,
            prevClose: null,
            change: null,
            changePct: null,
            high: null,
            low: null,
            asOf: null,
            error: "No data",
          } satisfies AdrQuote;
        }
        const lastBar = bars[bars.length - 1];
        const prev = bars.length > 1 ? bars[bars.length - 2] : null;
        const last = lastBar.close;
        const prevClose = prev?.close ?? lastBar.open;
        const change = last - prevClose;
        const changePct = prevClose ? (change / prevClose) * 100 : null;
        return {
          ticker: a.ticker,
          name: a.name,
          nse: a.nse,
          sector: a.sector,
          last,
          prevClose,
          change,
          changePct,
          high: lastBar.high,
          low: lastBar.low,
          asOf: lastBar.date,
        } satisfies AdrQuote;
      } catch (e) {
        return {
          ...a,
          last: null,
          prevClose: null,
          change: null,
          changePct: null,
          high: null,
          low: null,
          asOf: null,
          error: e instanceof Error ? e.message : "Fetch failed",
        } satisfies AdrQuote;
      }
    })
  );

  writeCache(quotes);
  return summarize(quotes);
}

function summarize(quotes: AdrQuote[]) {
  const withPct = quotes.filter((q) => q.changePct != null) as Array<
    AdrQuote & { changePct: number }
  >;
  const up = withPct.filter((q) => q.changePct > 0).length;
  const down = withPct.filter((q) => q.changePct < 0).length;
  const avgChangePct = withPct.length
    ? withPct.reduce((s, q) => s + q.changePct, 0) / withPct.length
    : null;
  return {
    quotes: [...quotes].sort(
      (a, b) => (b.changePct ?? -999) - (a.changePct ?? -999)
    ),
    avgChangePct,
    up,
    down,
    error: withPct.length ? undefined : "ADR quotes unavailable",
  };
}
