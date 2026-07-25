export type IndianSymbol = {
  id: string;
  label: string;
  quoteSymbol: string;
  chainSymbol: string;
  exchange: "NSE" | "BSE";
  strikeStep: number;
};

export const INDIAN_SYMBOLS: IndianSymbol[] = [
  { id: "NIFTY", label: "NIFTY 50", quoteSymbol: "NIFTY", chainSymbol: "NIFTY", exchange: "NSE", strikeStep: 50 },
  { id: "BANKNIFTY", label: "BANK NIFTY", quoteSymbol: "BANKNIFTY", chainSymbol: "BANKNIFTY", exchange: "NSE", strikeStep: 100 },
  { id: "FINNIFTY", label: "FIN NIFTY", quoteSymbol: "FINNIFTY", chainSymbol: "FINNIFTY", exchange: "NSE", strikeStep: 50 },
  { id: "MIDCPNIFTY", label: "MIDCP NIFTY", quoteSymbol: "MIDCPNIFTY", chainSymbol: "MIDCPNIFTY", exchange: "NSE", strikeStep: 25 },
  { id: "SENSEX", label: "SENSEX", quoteSymbol: "SENSEX", chainSymbol: "SENSEX", exchange: "BSE", strikeStep: 100 },
];

/** Symbols available on the OI dashboard */
export const OI_SYMBOLS: IndianSymbol[] = INDIAN_SYMBOLS.filter(
  (s) => s.id === "NIFTY" || s.id === "SENSEX"
);

export type OiSymbolId = "NIFTY" | "SENSEX";

export function parseOiSymbol(raw: string | null | undefined): OiSymbolId {
  const id = (raw || "NIFTY").toUpperCase();
  return id === "SENSEX" ? "SENSEX" : "NIFTY";
}

export function getSymbol(id: string): IndianSymbol {
  return INDIAN_SYMBOLS.find((s) => s.id === id) || INDIAN_SYMBOLS[0];
}

export const TIMEFRAMES = [
  { id: "1s", label: "1s", pollMs: 1_000 },
  { id: "1m", label: "1m", pollMs: 60_000 },
  { id: "5m", label: "5m", pollMs: 300_000 },
  { id: "10m", label: "10m", pollMs: 600_000 },
  { id: "15m", label: "15m", pollMs: 900_000 },
  { id: "30m", label: "30m", pollMs: 1_800_000 },
  { id: "1h", label: "1h", pollMs: 3_600_000 },
  { id: "1d", label: "1D", pollMs: 86_400_000 },
];
