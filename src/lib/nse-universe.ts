import fs from "fs";
import path from "path";
import type { MomentumInstrument } from "./scanner-universe";

const CACHE_DIR = path.join(process.cwd(), "data", "cache");

const NSE_FILES: Record<string, string> = {
  nifty500: "ind_nifty500list.csv",
  largecap: "ind_nifty100list.csv",
  midcap: "ind_niftymidcap100list.csv",
  smallcap: "ind_niftysmallcap100list.csv",
};

const NSE_URLS = [
  "https://archives.nseindia.com/content/indices/",
  "https://nsearchives.nseindia.com/content/indices/",
];

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** Fallback Large Cap ≈ Nifty 100 */
const FALLBACK_LARGE: string[] = [
  "RELIANCE", "TCS", "HDFCBANK", "ICICIBANK", "INFY", "BHARTIARTL", "ITC", "SBIN",
  "LT", "AXISBANK", "KOTAKBANK", "BAJFINANCE", "HINDUNILVR", "SUNPHARMA", "MARUTI",
  "TITAN", "ASIANPAINT", "ULTRACEMCO", "NTPC", "POWERGRID", "M&M", "TATASTEEL",
  "JSWSTEEL", "HCLTECH", "WIPRO", "TECHM", "ADANIENT", "ADANIPORTS", "ONGC",
  "COALINDIA", "BPCL", "NESTLEIND", "TATACONSUM", "BRITANNIA", "DRREDDY", "CIPLA",
  "DIVISLAB", "APOLLOHOSP", "BAJAJ-AUTO", "EICHERMOT", "HEROMOTOCO", "TATAMOTORS",
  "HINDALCO", "GRASIM", "INDUSINDBK", "SBILIFE", "HDFCLIFE", "BAJAJFINSV", "LTIM",
  "TRENT", "BEL", "HAL", "SIEMENS", "ABB", "CGPOWER", "PFC", "RECLTD", "IRFC",
  "VEDL", "HINDZINC", "DLF", "LODHA", "GODREJPROP", "PIDILITIND", "DABUR", "MARICO",
  "HAVELLS", "VOLTAS", "DIXON", "POLYCAB", "PERSISTENT", "COFORGE", "MPHASIS",
  "INDIGO", "ZOMATO", "PAYTM", "NYKAA", "POLICYBZR", "SHREECEM", "AMBUJACEM",
  "ACC", "BANKBARODA", "PNB", "CANBK", "UNIONBANK", "IOC", "GAIL", "PETRONET",
  "TORNTPHARM", "LUPIN", "AUROPHARMA", "BIOCON", "MAXHEALTH", "UNITDSPR", "TVSMOTOR",
  "MOTHERSON", "BOSCHLTD", "CHOLAFIN", "MUTHOOTFIN", "HDFCAMC",
];

const FALLBACK_MID: string[] = [
  "FEDERALBNK", "IDFCFIRSTB", "BANDHANBNK", "AUBANK", "YESBANK", "LICHSGFIN",
  "MANAPPURAM", "POONAWALLA", "SONACOMS", "TIINDIA", "BALKRISIND", "APOLLOTYRE",
  "MRF", "ASHOKLEY", "ESCORTS", "EXIDEIND", "BHEL", "NHPC", "SJVN", "TORNTPOWER",
  "TATAPOWER", "JSWENERGY", "ADANIGREEN", "ADANIENSOL", "IGL", "GUJGASLTD",
  "ATGL", "PIIND", "AARTIIND", "DEEPAKNTR", "NAUKRI", "INFOBEAN", "KPITTECH",
  "TATAELXSI", "OFSS", "LTTS", "PAGEIND", "MANYAVAR", "KALYANKJIL", "ABFRL",
  "VBL", "JUBLFOOD", "DEVYANI", "DELHIVERY", "MAZDOCK", "COCHINSHIP", "GRSE",
  "IRCTC", "CONCOR", "GMRAIRPORT", "IEX", "CDSL", "BSE", "MCX", "ANGELONE",
  "CAMS", "KFINTECH", "PRESTIGE", "OBEROIRLTY", "BRIGADE", "PHOENIXLTD",
  "GODREJIND", "TATACHEM", "GNFC", "FACT", "COROMANDEL", "UPL", "SRF",
  "ALKEM", "GLAND", "LAURUSLABS", "SYNGENE", "FORTIS", "METROPOLIS", "DRLALPATHLAB",
  "CROMPTON", "BLUESTARCO", "WHIRLPOOL", "KAJARIACER", "CUMMINSIND", "THERMAX",
  "AIAENG", "KEI", "SUPREMEIND", "ASTRAL", "FINPIPE", "APLAPOLLO", "JINDALSTEL",
  "SAIL", "NMDC", "MOIL", "NATIONALUM", "HINDCOPPER", "GMDC", "ZYDUSLIFE",
];

const FALLBACK_SMALL: string[] = [
  "ARE&M", "AFFLE", "ALKYLAMINE", "ANANDRATHI", "APTUS", "ASTERDM", "BLS",
  "BATAINDIA", "BAYERCROP", "BBTC", "BIRLACORPN", "BLUEDART", "CAMPUS", "CANFINHOME",
  "CARBORUNIV", "CCL", "CEATLTD", "CENTRALBK", "CENTURYPLY", "CESC", "CHALET",
  "CHEMPLASTS", "CHENNPETRO", "CHOLAHLDNG", "CLEAN", "COCHINSHIP", "CREDITACC",
  "CRISIL", "CUB", "CYIENT", "DATAPATTNS", "DBREALTY", "DCMSHRIRAM", "DEEPAKFERT",
  "DELHIVERY", "DEVYANI", "EASEMYTRIP", "EIDPARRY", "EIHOTEL", "ELECON", "ELGIEQUIP",
  "EMAMILTD", "ENDURANCE", "ENGINERSIN", "EQUITASBNK", "ERIS", "EUREKAFORB",
  "FINEORG", "FLUOROCHEM", "FSL", "GAEL", "GALAXYSURF", "GICRE", "GILLETTE",
  "GLAXO", "GLENMARK", "GMDCLTD", "GODFRYPHLP", "GODREJAGRO", "GRAPHITE",
  "GREAVESCOT", "GRINDWELL", "GSFC", "GSPL", "GUJALKALI", "GULFOILLUB", "HAPPSTMNDS",
  "HATSUN", "HEG", "HFCL", "HOMEFIRST", "HONASA", "IDBI", "IDEA", "IEX", "IFCI",
  "IIFL", "IIFLWAM", "INDIACEM", "INDIAMART", "INDIANB", "INDHOTEL", "INOXINDIA",
  "INTELLECT", "IOB", "IPCALAB", "IRB", "IRCON", "ITI", "JBCHEPHARM", "JKCEMENT",
  "JKLAKSHMI", "JKPAPER", "JMFINANCIL", "JSL", "JUBLINGREA", "JUSTDIAL", "JYOTHYLAB",
  "KAJARIACER", "KALPATPOWR", "KANSAINER", "KARURVYSYA", "KIMS", "KNRCON", "KRBL",
];

function yahooTicker(symbol: string): string {
  return `${symbol.replace(/&/g, "-")}.NS`;
}

function parseCsv(text: string): MomentumInstrument[] {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const header = lines[0].split(",").map((h) => h.trim());
  const iSym = header.findIndex((h) => /^symbol$/i.test(h));
  const iName = header.findIndex((h) => /company/i.test(h));
  const iInd = header.findIndex((h) => /industry|sector/i.test(h));
  if (iSym < 0) return [];

  const out: MomentumInstrument[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    // handle simple CSV (NSE lists rarely quote commas in Symbol)
    const cols = lines[i].split(",");
    const symbol = (cols[iSym] || "").trim().toUpperCase();
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);
    out.push({
      symbol,
      name: (iName >= 0 ? cols[iName] : symbol)?.trim() || symbol,
      sector: (iInd >= 0 ? cols[iInd] : "Unknown")?.trim() || "Unknown",
      yahooTicker: yahooTicker(symbol),
      kind: "stock",
    });
  }
  return out;
}

function fromSymbols(symbols: string[], sectorLabel: string): MomentumInstrument[] {
  return symbols.map((symbol) => ({
    symbol,
    name: symbol,
    sector: sectorLabel,
    yahooTicker: yahooTicker(symbol),
    kind: "stock" as const,
  }));
}

async function downloadNseCsv(fileName: string): Promise<string | null> {
  for (const base of NSE_URLS) {
    try {
      const res = await fetch(base + fileName, {
        headers: { "User-Agent": UA, Accept: "text/csv,*/*" },
        cache: "no-store",
      });
      if (!res.ok) continue;
      const text = await res.text();
      if (text.includes("Symbol")) return text;
    } catch {
      /* try next */
    }
  }
  return null;
}

function readCache(fileName: string): string | null {
  const p = path.join(CACHE_DIR, fileName);
  try {
    if (fs.existsSync(p)) return fs.readFileSync(p, "utf8");
  } catch {
    /* ignore */
  }
  return null;
}

function writeCache(fileName: string, text: string) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(path.join(CACHE_DIR, fileName), text, "utf8");
}

export async function loadIndexUniverse(
  key: "nifty500" | "largecap" | "midcap" | "smallcap"
): Promise<MomentumInstrument[]> {
  const fileName = NSE_FILES[key];
  let text = readCache(fileName);
  if (!text || !text.includes("Symbol")) {
    const downloaded = await downloadNseCsv(fileName);
    if (downloaded) {
      writeCache(fileName, downloaded);
      text = downloaded;
    }
  }

  if (text) {
    const parsed = parseCsv(text);
    if (parsed.length >= 40) return parsed;
  }

  if (key === "nifty500") {
    // bundled cache should exist; last resort use large+mid+small fallbacks
    return [
      ...fromSymbols(FALLBACK_LARGE, "Large Cap"),
      ...fromSymbols(FALLBACK_MID, "Mid Cap"),
      ...fromSymbols(FALLBACK_SMALL, "Small Cap"),
    ];
  }
  if (key === "largecap") return fromSymbols(FALLBACK_LARGE, "Large Cap");
  if (key === "midcap") return fromSymbols(FALLBACK_MID, "Mid Cap");
  return fromSymbols(FALLBACK_SMALL, "Small Cap");
}
