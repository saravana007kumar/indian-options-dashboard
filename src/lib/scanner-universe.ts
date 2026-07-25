/** Momentum screener universe — Nifty cores + sectors. */

import { loadIndexUniverse } from "./nse-universe";

export type MomentumInstrument = {
  symbol: string;
  name: string;
  sector: string;
  yahooTicker: string;
  kind: "stock" | "sector";
};

export type UniverseMode =
  | "nifty50"
  | "largecap"
  | "midcap"
  | "smallcap"
  | "nifty500"
  | "sectors";

/** Yahoo-validated NSE sector / thematic / size indices. */
export const SECTOR_UNIVERSE: MomentumInstrument[] = [
  // Size / benchmarks
  { symbol: "NIFTY50", name: "Nifty 50", sector: "Benchmark", yahooTicker: "^NSEI", kind: "sector" },
  { symbol: "NIFTYNEXT50", name: "Nifty Next 50", sector: "Benchmark", yahooTicker: "^NSMIDCP", kind: "sector" },
  { symbol: "NIFTY100", name: "Nifty 100", sector: "Benchmark", yahooTicker: "^CNX100", kind: "sector" },
  { symbol: "NIFTY200", name: "Nifty 200", sector: "Benchmark", yahooTicker: "^CNX200", kind: "sector" },
  { symbol: "NIFTY500", name: "Nifty 500", sector: "Benchmark", yahooTicker: "^CRSLDX", kind: "sector" },
  { symbol: "NIFTYMIDCAP50", name: "Nifty Midcap 50", sector: "Benchmark", yahooTicker: "^NSEMDCP50", kind: "sector" },
  { symbol: "NIFTYMIDCAP100", name: "Nifty Midcap 100", sector: "Benchmark", yahooTicker: "NIFTY_MIDCAP_100.NS", kind: "sector" },
  { symbol: "NIFTYSMLCAP", name: "Nifty Smallcap 100", sector: "Benchmark", yahooTicker: "^CNXSC", kind: "sector" },
  { symbol: "NIFTYSMLCAP250", name: "Nifty Smallcap 250", sector: "Benchmark", yahooTicker: "NIFTYSMLCAP250.NS", kind: "sector" },
  { symbol: "NIFTYMICRO250", name: "Nifty Microcap 250", sector: "Benchmark", yahooTicker: "NIFTY_MICROCAP250.NS", kind: "sector" },
  { symbol: "NIFTYTOTALMKT", name: "Nifty Total Market", sector: "Benchmark", yahooTicker: "NIFTY_TOTAL_MKT.NS", kind: "sector" },
  // Core sectors
  { symbol: "BANKNIFTY", name: "Nifty Bank", sector: "Banking", yahooTicker: "^NSEBANK", kind: "sector" },
  { symbol: "NIFTYPVTBANK", name: "Nifty Private Bank", sector: "Banking", yahooTicker: "NIFTY_PVT_BANK.NS", kind: "sector" },
  { symbol: "NIFTYPSUBANK", name: "Nifty PSU Bank", sector: "PSU Bank", yahooTicker: "^CNXPSUBANK", kind: "sector" },
  { symbol: "NIFTYFIN", name: "Nifty Financial Services", sector: "Financials", yahooTicker: "NIFTY_FIN_SERVICE.NS", kind: "sector" },
  { symbol: "NIFTYIT", name: "Nifty IT", sector: "IT", yahooTicker: "^CNXIT", kind: "sector" },
  { symbol: "NIFTYAUTO", name: "Nifty Auto", sector: "Auto", yahooTicker: "^CNXAUTO", kind: "sector" },
  { symbol: "NIFTYPHARMA", name: "Nifty Pharma", sector: "Pharma", yahooTicker: "^CNXPHARMA", kind: "sector" },
  { symbol: "NIFTYHEALTH", name: "Nifty Healthcare", sector: "Healthcare", yahooTicker: "NIFTY_HEALTHCARE.NS", kind: "sector" },
  { symbol: "NIFTYMETAL", name: "Nifty Metal", sector: "Metal", yahooTicker: "^CNXMETAL", kind: "sector" },
  { symbol: "NIFTYFMCG", name: "Nifty FMCG", sector: "FMCG", yahooTicker: "^CNXFMCG", kind: "sector" },
  { symbol: "NIFTYENERGY", name: "Nifty Energy", sector: "Energy", yahooTicker: "^CNXENERGY", kind: "sector" },
  { symbol: "NIFTYOILGAS", name: "Nifty Oil & Gas", sector: "Energy", yahooTicker: "NIFTY_OIL_AND_GAS.NS", kind: "sector" },
  { symbol: "NIFTYREALTY", name: "Nifty Realty", sector: "Realty", yahooTicker: "^CNXREALTY", kind: "sector" },
  { symbol: "NIFTYMEDIA", name: "Nifty Media", sector: "Media", yahooTicker: "^CNXMEDIA", kind: "sector" },
  { symbol: "NIFTYINFRA", name: "Nifty Infra", sector: "Infrastructure", yahooTicker: "^CNXINFRA", kind: "sector" },
  { symbol: "NIFTYCONSUMP", name: "Nifty Consumption", sector: "Consumption", yahooTicker: "^CNXCONSUM", kind: "sector" },
  { symbol: "NIFTYCMDT", name: "Nifty Commodities", sector: "Commodities", yahooTicker: "^CNXCMDT", kind: "sector" },
  { symbol: "NIFTYPSE", name: "Nifty PSE", sector: "PSE", yahooTicker: "^CNXPSE", kind: "sector" },
  { symbol: "NIFTYCPSE", name: "Nifty CPSE", sector: "PSE", yahooTicker: "NIFTY_CPSE.NS", kind: "sector" },
  { symbol: "NIFTYSERV", name: "Nifty Services", sector: "Services", yahooTicker: "^CNXSERVICE", kind: "sector" },
  { symbol: "NIFTYMNC", name: "Nifty MNC", sector: "MNC", yahooTicker: "^CNXMNC", kind: "sector" },
  { symbol: "NIFTYINDDIGI", name: "Nifty India Digital", sector: "Digital", yahooTicker: "NIFTY_IND_DIGITAL.NS", kind: "sector" },
  { symbol: "NIFTYINDMFG", name: "Nifty India Manufacturing", sector: "Manufacturing", yahooTicker: "NIFTY_INDIA_MFG.NS", kind: "sector" },
  { symbol: "NIFTYCONSUMER", name: "Nifty India Consumption", sector: "Consumption", yahooTicker: "CONSUMER.NS", kind: "sector" },
  // Factor / smart beta
  { symbol: "NIFTYQUALITY30", name: "Nifty Quality 30", sector: "Factor", yahooTicker: "NIFTYQUALITY30.NS", kind: "sector" },
  { symbol: "NIFTYALPHA50", name: "Nifty Alpha 50", sector: "Factor", yahooTicker: "NIFTYALPHA50.NS", kind: "sector" },
  { symbol: "NIFTYMOMENTUM", name: "Nifty 200 Momentum 30", sector: "Factor", yahooTicker: "NIFTY200MOMENTM30.NS", kind: "sector" },
];

/** Map sector index → NSE Industry keywords (Nifty 500 list) for stock breadth. */
export const SECTOR_BREADTH_RULES: Record<
  string,
  { industries?: string[]; symbolIncludes?: string[]; symbols?: string[]; useUniverse?: UniverseMode }
> = {
  NIFTY50: { useUniverse: "nifty50" },
  NIFTY100: { useUniverse: "largecap" },
  NIFTYNEXT50: { useUniverse: "largecap" },
  NIFTY200: { useUniverse: "nifty500" },
  NIFTY500: { useUniverse: "nifty500" },
  NIFTYTOTALMKT: { useUniverse: "nifty500" },
  NIFTYMIDCAP50: { useUniverse: "midcap" },
  NIFTYMIDCAP100: { useUniverse: "midcap" },
  NIFTYSMLCAP: { useUniverse: "smallcap" },
  NIFTYSMLCAP250: { useUniverse: "smallcap" },
  NIFTYMICRO250: { useUniverse: "smallcap" },
  BANKNIFTY: { industries: ["financial"], symbolIncludes: ["BANK", "SBIN"] },
  NIFTYPVTBANK: { industries: ["financial"], symbolIncludes: ["BANK", "SBIN"] },
  NIFTYPSUBANK: {
    industries: ["financial"],
    symbolIncludes: ["SBIN", "BANKBARODA", "PNB", "CANBK", "UNIONBANK", "INDIANB", "CENTRALBK", "MAHABANK", "IOB", "UCOBANK"],
  },
  NIFTYFIN: { industries: ["financial", "finance", "insurance"] },
  NIFTYIT: { industries: ["information technology"] },
  NIFTYAUTO: { industries: ["automobile"] },
  NIFTYPHARMA: { industries: ["healthcare"], symbolIncludes: ["PHARMA", "CIPLA", "SUNPHARMA", "DRREDDY", "LUPIN", "TORNTPHARM", "AUROPHARMA", "BIOCON", "GLAND", "LAURUS", "ALKEM", "ZYDUS"] },
  NIFTYHEALTH: { industries: ["healthcare"] },
  NIFTYMETAL: { industries: ["metal", "mining"] },
  NIFTYFMCG: { industries: ["fast moving", "fmcg", "consumer staples", "food product"] },
  NIFTYENERGY: { industries: ["oil", "gas", "power", "energy", "petroleum", "refinery"] },
  NIFTYOILGAS: { industries: ["oil", "gas", "petroleum", "refinery"] },
  NIFTYREALTY: { industries: ["realty", "real estate"] },
  NIFTYMEDIA: { industries: ["media", "entertainment"] },
  NIFTYINFRA: { industries: ["construction", "cement", "capital goods", "infrastructure"] },
  NIFTYCONSUMP: { industries: ["consumer", "retail", "automobile", "fast moving"] },
  NIFTYCONSUMER: { industries: ["consumer", "retail", "fast moving"] },
  NIFTYCMDT: { industries: ["metal", "mining", "oil", "chemical", "commodity"] },
  NIFTYPSE: { industries: ["public"] },
  NIFTYCPSE: { industries: ["public"] },
  NIFTYSERV: { industries: ["financial", "information technology", "service"] },
  NIFTYMNC: { useUniverse: "nifty50" },
  NIFTYINDDIGI: { industries: ["information technology", "telecommunication", "media"] },
  NIFTYINDMFG: { industries: ["automobile", "capital goods", "metal", "chemical", "cement"] },
  NIFTYQUALITY30: { useUniverse: "nifty50" },
  NIFTYALPHA50: { useUniverse: "nifty50" },
  NIFTYMOMENTUM: { useUniverse: "nifty500" },
};
const STOCKS: Array<[string, string, string]> = [
  ["RELIANCE", "Reliance Industries", "Energy"],
  ["TCS", "Tata Consultancy Services", "IT"],
  ["HDFCBANK", "HDFC Bank", "Banking"],
  ["ICICIBANK", "ICICI Bank", "Banking"],
  ["INFY", "Infosys", "IT"],
  ["BHARTIARTL", "Bharti Airtel", "Telecom"],
  ["ITC", "ITC", "FMCG"],
  ["SBIN", "State Bank of India", "PSU Bank"],
  ["LT", "Larsen & Toubro", "Infrastructure"],
  ["AXISBANK", "Axis Bank", "Banking"],
  ["KOTAKBANK", "Kotak Mahindra Bank", "Banking"],
  ["BAJFINANCE", "Bajaj Finance", "Financials"],
  ["HINDUNILVR", "Hindustan Unilever", "FMCG"],
  ["SUNPHARMA", "Sun Pharma", "Pharma"],
  ["MARUTI", "Maruti Suzuki", "Auto"],
  ["TITAN", "Titan Company", "Consumer"],
  ["ASIANPAINT", "Asian Paints", "Consumer"],
  ["ULTRACEMCO", "UltraTech Cement", "Cement"],
  ["NTPC", "NTPC", "Energy"],
  ["POWERGRID", "Power Grid", "Energy"],
  ["M&M", "Mahindra & Mahindra", "Auto"],
  ["TATASTEEL", "Tata Steel", "Metal"],
  ["JSWSTEEL", "JSW Steel", "Metal"],
  ["HCLTECH", "HCL Technologies", "IT"],
  ["WIPRO", "Wipro", "IT"],
  ["TECHM", "Tech Mahindra", "IT"],
  ["ADANIENT", "Adani Enterprises", "Conglomerate"],
  ["ADANIPORTS", "Adani Ports", "Infrastructure"],
  ["ONGC", "ONGC", "Energy"],
  ["COALINDIA", "Coal India", "Energy"],
  ["BPCL", "BPCL", "Energy"],
  ["NESTLEIND", "Nestle India", "FMCG"],
  ["TATACONSUM", "Tata Consumer", "FMCG"],
  ["BRITANNIA", "Britannia", "FMCG"],
  ["DRREDDY", "Dr Reddy's", "Pharma"],
  ["CIPLA", "Cipla", "Pharma"],
  ["DIVISLAB", "Divi's Labs", "Pharma"],
  ["APOLLOHOSP", "Apollo Hospitals", "Healthcare"],
  ["BAJAJ-AUTO", "Bajaj Auto", "Auto"],
  ["EICHERMOT", "Eicher Motors", "Auto"],
  ["HEROMOTOCO", "Hero MotoCorp", "Auto"],
  ["TATAMOTORS", "Tata Motors", "Auto"],
  ["HINDALCO", "Hindalco", "Metal"],
  ["GRASIM", "Grasim", "Cement"],
  ["INDUSINDBK", "IndusInd Bank", "Banking"],
  ["SBILIFE", "SBI Life", "Financials"],
  ["HDFCLIFE", "HDFC Life", "Financials"],
  ["BAJAJFINSV", "Bajaj Finserv", "Financials"],
  ["LTIM", "LTIMindtree", "IT"],
  ["TRENT", "Trent", "Consumer"],
];

export const NIFTY50_UNIVERSE: MomentumInstrument[] = STOCKS.map(([symbol, name, sector]) => ({
  symbol,
  name,
  sector,
  yahooTicker: `${symbol.replace(/&/g, "-")}.NS`,
  kind: "stock" as const,
}));

/** @deprecated use NIFTY50_UNIVERSE */
export const STOCK_UNIVERSE = NIFTY50_UNIVERSE;

export async function momentumUniverse(mode: UniverseMode): Promise<MomentumInstrument[]> {
  if (mode === "sectors") return SECTOR_UNIVERSE;
  if (mode === "nifty50") return NIFTY50_UNIVERSE;
  if (mode === "largecap") return loadIndexUniverse("largecap");
  if (mode === "midcap") return loadIndexUniverse("midcap");
  if (mode === "smallcap") return loadIndexUniverse("smallcap");
  if (mode === "nifty500") return loadIndexUniverse("nifty500");
  return NIFTY50_UNIVERSE;
}
