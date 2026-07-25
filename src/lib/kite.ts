import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getKiteConfig, isKiteConfigured, type KiteConfig } from "./env";
import type { ChainLeg } from "./flow-engine";
import { formatExpiryLabel, type ChainSnapshot, type OptionLeg } from "./firstock";
import type { IndianSymbol } from "./symbols";

const API_BASE = "https://api.kite.trade";
const LOGIN_BASE = "https://kite.zerodha.com/connect/login";
const INSTRUMENTS_URL = "https://api.kite.trade/instruments";

const INDEX_QUOTE_KEY: Record<string, string> = {
  NIFTY: "NSE:NIFTY 50",
  BANKNIFTY: "NSE:NIFTY BANK",
  FINNIFTY: "NSE:NIFTY FIN SERVICE",
  MIDCPNIFTY: "NSE:NIFTY MID SELECT",
  SENSEX: "BSE:SENSEX",
};

const OPT_EXCHANGE: Record<string, string> = {
  NIFTY: "NFO",
  BANKNIFTY: "NFO",
  FINNIFTY: "NFO",
  MIDCPNIFTY: "NFO",
  SENSEX: "BFO",
};

export type KiteInstrument = {
  instrument_token: number;
  exchange_token: number;
  tradingsymbol: string;
  name: string;
  expiry: string; // YYYY-MM-DD
  strike: number;
  instrument_type: string;
  segment: string;
  exchange: string;
};

export type KiteCandle = {
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  oi: number;
};

type InstrumentCache = {
  at: number;
  byKey: Map<string, KiteInstrument>;
  optionsByName: Map<string, KiteInstrument[]>;
  futuresByName: Map<string, KiteInstrument[]>;
};

let instrumentCache: InstrumentCache | null = null;
const INSTRUMENT_TTL_MS = 12 * 60 * 60 * 1000;

type SessionFile = {
  access_token?: string;
  user_id?: string;
  login_time?: string;
};

function expiryLabelFromIso(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return formatExpiryLabel(new Date(y, m - 1, d));
}

function isoFromExpiryLabel(label: string): string | null {
  const m = label.match(/(\d{1,2})[-\s]?([A-Za-z]{3})[-\s]?(\d{4})/i);
  if (!m) return null;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mon = months.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  if (mon < 0) return null;
  const day = String(Number(m[1])).padStart(2, "0");
  const month = String(mon + 1).padStart(2, "0");
  return `${m[3]}-${month}-${day}`;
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

export class KiteClient {
  private cfg: KiteConfig;

  constructor(cfg?: KiteConfig) {
    this.cfg = cfg || getKiteConfig();
  }

  get configured() {
    return isKiteConfigured(this.cfg);
  }

  get hasSession() {
    return Boolean(this.loadSession()?.access_token);
  }

  get loginUrl() {
    return `${LOGIN_BASE}?v=3&api_key=${encodeURIComponent(this.cfg.apiKey)}`;
  }

  private loadSession(): SessionFile | null {
    try {
      if (!fs.existsSync(this.cfg.sessionPath)) return null;
      return JSON.parse(fs.readFileSync(this.cfg.sessionPath, "utf-8")) as SessionFile;
    } catch {
      return null;
    }
  }

  private saveSession(data: SessionFile) {
    const dir = path.dirname(this.cfg.sessionPath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.cfg.sessionPath, JSON.stringify(data, null, 2));
  }

  clearSession() {
    try {
      if (fs.existsSync(this.cfg.sessionPath)) fs.unlinkSync(this.cfg.sessionPath);
    } catch {
      /* ignore */
    }
  }

  private accessToken(): string | null {
    return this.loadSession()?.access_token || this.cfg.accessToken || null;
  }

  async exchangeRequestToken(requestToken: string): Promise<{ ok: boolean; message: string }> {
    if (!this.configured) return { ok: false, message: "kite_credentials_missing" };

    const checksum = crypto
      .createHash("sha256")
      .update(this.cfg.apiKey + requestToken + this.cfg.apiSecret)
      .digest("hex");

    const body = new URLSearchParams({
      api_key: this.cfg.apiKey,
      request_token: requestToken,
      checksum,
    });

    const res = await fetch(`${API_BASE}/session/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Kite-Version": "3" },
      body,
      cache: "no-store",
    });
    const json = (await res.json()) as {
      status?: string;
      message?: string;
      data?: { access_token?: string; user_id?: string; login_time?: string };
    };

    if (json.status !== "success" || !json.data?.access_token) {
      return { ok: false, message: json.message || "token_exchange_failed" };
    }

    this.saveSession({
      access_token: json.data.access_token,
      user_id: json.data.user_id,
      login_time: json.data.login_time || new Date().toISOString(),
    });
    return { ok: true, message: "ok" };
  }

  private async apiGet(endpoint: string, retried = false): Promise<unknown> {
    const token = this.accessToken();
    if (!token) return null;

    const res = await fetch(`${API_BASE}${endpoint}`, {
      headers: {
        "X-Kite-Version": "3",
        Authorization: `token ${this.cfg.apiKey}:${token}`,
      },
      cache: "no-store",
    });

    if (res.status === 403 || res.status === 401) {
      if (!retried) {
        this.clearSession();
      }
      return null;
    }

    const json = (await res.json()) as { status?: string; data?: unknown; message?: string };
    if (json.status !== "success") return null;
    return json.data;
  }

  atmStrike(price: number, step = 50): number {
    return Math.round(price / step) * step;
  }

  async ensureInstruments(force = false): Promise<void> {
    await this.loadInstruments(force);
  }

  getInstrument(exchange: string, tradingsymbol: string): KiteInstrument | null {
    return instrumentCache?.byKey.get(`${exchange}:${tradingsymbol}`) || null;
  }

  getOptionInstruments(name: string): KiteInstrument[] {
    return instrumentCache?.optionsByName.get(name) || [];
  }

  /** Kite candle timestamps are exchange/IST wall times without offset — treat as IST. */
  private parseCandleTime(raw: string): Date {
    const m = raw.match(
      /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/
    );
    if (!m) return new Date(raw);
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const h = Number(m[4] || 0);
    const mi = Number(m[5] || 0);
    const s = Number(m[6] || 0);
    // IST = UTC+5:30 → store as real UTC instant
    return new Date(Date.UTC(y, mo - 1, d, h, mi, s) - 5.5 * 60 * 60 * 1000);
  }

  async getHistorical(
    instrumentToken: number,
    interval: string,
    from: string,
    to: string,
    oi = true
  ): Promise<KiteCandle[]> {
    const qs = new URLSearchParams({ from, to });
    if (oi) qs.set("oi", "1");
    const data = (await this.apiGet(
      `/instruments/historical/${instrumentToken}/${interval}?${qs.toString()}`
    )) as { candles?: unknown[][] } | null;
    if (!data?.candles?.length) return [];
    return data.candles.map((c) => ({
      time: this.parseCandleTime(String(c[0])),
      open: Number(c[1] || 0),
      high: Number(c[2] || 0),
      low: Number(c[3] || 0),
      close: Number(c[4] || 0),
      volume: Number(c[5] || 0),
      oi: Number(c[6] || 0),
    }));
  }

  /**
   * Fetch historical candles in chunks (Kite caps intraday lookback per request).
   * chunkDays: 3minute ≈ 60 days max; use 30 for safety.
   */
  async getHistoricalRange(
    instrumentToken: number,
    interval: string,
    from: string,
    to: string,
    oi = true,
    chunkDays = 30
  ): Promise<KiteCandle[]> {
    const start = new Date(`${from}T00:00:00+05:30`);
    const end = new Date(`${to}T23:59:59+05:30`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];

    const out: KiteCandle[] = [];
    let cursor = new Date(start);
    while (cursor <= end) {
      const chunkEnd = new Date(cursor);
      chunkEnd.setDate(chunkEnd.getDate() + chunkDays - 1);
      if (chunkEnd > end) chunkEnd.setTime(end.getTime());
      const fromStr = cursor.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const toStr = chunkEnd.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const candles = await this.getHistorical(instrumentToken, interval, fromStr, toStr, oi);
      out.push(...candles);
      await sleep(350);
      cursor = new Date(chunkEnd);
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }

  private async loadInstruments(force = false): Promise<InstrumentCache> {
    if (!force && instrumentCache && Date.now() - instrumentCache.at < INSTRUMENT_TTL_MS) {
      return instrumentCache;
    }

    const cacheFile = path.resolve(process.cwd(), "data/kite_instruments.csv");
    let csv = "";
    const useDisk =
      !force &&
      fs.existsSync(cacheFile) &&
      Date.now() - fs.statSync(cacheFile).mtimeMs < INSTRUMENT_TTL_MS;

    if (useDisk) {
      csv = fs.readFileSync(cacheFile, "utf-8");
    } else {
      const res = await fetch(INSTRUMENTS_URL, { cache: "no-store" });
      csv = await res.text();
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, csv);
    }

    const lines = csv.split(/\r?\n/);
    const header = parseCsvLine(lines[0] || "");
    const idx = (name: string) => header.indexOf(name);

    const byKey = new Map<string, KiteInstrument>();
    const optionsByName = new Map<string, KiteInstrument[]>();
    const futuresByName = new Map<string, KiteInstrument[]>();

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const cols = parseCsvLine(line);
      const exchange = cols[idx("exchange")] || "";
      const instrument_type = cols[idx("instrument_type")] || "";
      const name = cols[idx("name")] || "";
      const tradingsymbol = cols[idx("tradingsymbol")] || "";
      if (!tradingsymbol) continue;

      const inst: KiteInstrument = {
        instrument_token: Number(cols[idx("instrument_token")] || 0),
        exchange_token: Number(cols[idx("exchange_token")] || 0),
        tradingsymbol,
        name,
        expiry: cols[idx("expiry")] || "",
        strike: Number(cols[idx("strike")] || 0),
        instrument_type,
        segment: cols[idx("segment")] || "",
        exchange,
      };

      byKey.set(`${exchange}:${tradingsymbol}`, inst);

      if ((instrument_type === "CE" || instrument_type === "PE") && name) {
        const list = optionsByName.get(name) || [];
        list.push(inst);
        optionsByName.set(name, list);
      }

      if (instrument_type === "FUT" && name && (exchange === "NFO" || exchange === "BFO")) {
        const list = futuresByName.get(name) || [];
        list.push(inst);
        futuresByName.set(name, list);
      }
    }

    for (const [, list] of futuresByName) {
      list.sort((a, b) => a.expiry.localeCompare(b.expiry));
    }

    instrumentCache = { at: Date.now(), byKey, optionsByName, futuresByName };
    return instrumentCache;
  }

  /** Nearest Nifty Futures (NFO) with expiry >= asOf (IST YYYY-MM-DD). */
  async getNearestNiftyFuture(asOf?: string | Date): Promise<KiteInstrument | null> {
    const cache = await this.loadInstruments();
    let asOfStr: string;
    if (!asOf) {
      asOfStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    } else if (typeof asOf === "string") {
      asOfStr = asOf;
    } else {
      asOfStr = asOf.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    }
    const futures = cache.futuresByName.get("NIFTY") || [];
    const live = futures.filter((f) => f.expiry >= asOfStr);
    if (live.length) return live[0];
    return futures.length ? futures[futures.length - 1] : null;
  }

  private quoteKey(exchange: string, tradingSymbol: string): string {
    if (tradingSymbol === "NIFTY" && exchange === "NSE") return INDEX_QUOTE_KEY.NIFTY;
    if (tradingSymbol === "BANKNIFTY" && exchange === "NSE") return INDEX_QUOTE_KEY.BANKNIFTY;
    if (tradingSymbol === "FINNIFTY" && exchange === "NSE") return INDEX_QUOTE_KEY.FINNIFTY;
    if (tradingSymbol === "MIDCPNIFTY" && exchange === "NSE") return INDEX_QUOTE_KEY.MIDCPNIFTY;
    if (tradingSymbol === "SENSEX" && exchange === "BSE") return INDEX_QUOTE_KEY.SENSEX;
    return `${exchange}:${tradingSymbol}`;
  }

  async getQuotes(keys: string[]): Promise<Record<string, Record<string, unknown>>> {
    if (!keys.length) return {};
    const unique = [...new Set(keys)];
    const chunks: string[][] = [];
    for (let i = 0; i < unique.length; i += 400) {
      chunks.push(unique.slice(i, i + 400));
    }

    const out: Record<string, Record<string, unknown>> = {};
    for (const chunk of chunks) {
      const qs = chunk.map((k) => `i=${encodeURIComponent(k)}`).join("&");
      const data = (await this.apiGet(`/quote?${qs}`)) as Record<string, Record<string, unknown>> | null;
      if (data) Object.assign(out, data);
    }
    return out;
  }

  async getQuote(exchange: string, tradingSymbol: string) {
    const key = this.quoteKey(exchange, tradingSymbol);
    const data = await this.getQuotes([key]);
    const q = data[key];
    if (!q) return null;

    const ltp = Number(q.last_price || 0);
    const ohlc = (q.ohlc || {}) as Record<string, number>;
    return {
      lastTradedPrice: ltp,
      ltp,
      openInterest: Number(q.oi ?? q.open_interest ?? 0),
      volume: Number(q.volume || 0),
      dayClosePrice: Number(ohlc.close || 0),
      totalBuyQuantity: Number(q.buy_quantity || 0),
      totalSellQuantity: Number(q.sell_quantity || 0),
      netChange: Number(q.net_change || 0),
      tradingSymbol,
      exchange,
      raw: q,
    };
  }

  async getExpiry(_exchange: string, tradingSymbol: string): Promise<string[]> {
    const name = tradingSymbol === "NIFTY" ? "NIFTY" : tradingSymbol;
    return this.listExpiriesForName(name);
  }

  async listExpiriesForName(name: string): Promise<string[]> {
    const cache = await this.loadInstruments();
    const opts = cache.optionsByName.get(name) || [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const set = new Set<string>();
    for (const o of opts) {
      if (!o.expiry) continue;
      const [y, m, d] = o.expiry.split("-").map(Number);
      const exp = new Date(y, m - 1, d);
      if (exp < today) continue;
      set.add(expiryLabelFromIso(o.expiry));
    }
    return [...set].sort((a, b) => {
      const ia = isoFromExpiryLabel(a) || "";
      const ib = isoFromExpiryLabel(b) || "";
      return ia.localeCompare(ib);
    });
  }

  async listExpiries(): Promise<string[]> {
    return this.listExpiriesForName("NIFTY");
  }

  private pickOptions(
    name: string,
    expiryIso: string,
    atm: number,
    step: number,
    strikeWindow: number
  ): KiteInstrument[] {
    const cache = instrumentCache;
    if (!cache) return [];
    const half = Math.floor(strikeWindow / 2);
    const minStrike = atm - half * step;
    const maxStrike = atm + half * step;
    return (cache.optionsByName.get(name) || []).filter(
      (o) =>
        o.expiry === expiryIso &&
        o.strike >= minStrike &&
        o.strike <= maxStrike &&
        (o.instrument_type === "CE" || o.instrument_type === "PE")
    );
  }

  async fetchChain(sym: IndianSymbol, strikeWindow: number, expiryDisplay?: string) {
    if (!this.configured || !this.hasSession) return null;

    const quote = await this.getQuote(sym.exchange, sym.quoteSymbol);
    if (!quote) return null;
    const spot = Number(quote.lastTradedPrice);
    if (!spot) return null;

    await this.loadInstruments();
    const expiries = await this.listExpiriesForName(sym.chainSymbol);
    if (!expiries.length) return null;

    const expiryLabel =
      expiryDisplay && expiries.includes(expiryDisplay) ? expiryDisplay : expiries[0];
    const expiryIso = isoFromExpiryLabel(expiryLabel);
    if (!expiryIso) return null;

    const atm = this.atmStrike(spot, sym.strikeStep);
    const instruments = this.pickOptions(
      sym.chainSymbol,
      expiryIso,
      atm,
      sym.strikeStep,
      strikeWindow
    );
    if (!instruments.length) return null;

    const exchange = OPT_EXCHANGE[sym.id] || "NFO";
    const keys = instruments.map((i) => `${exchange}:${i.tradingsymbol}`);
    const quotes = await this.getQuotes(keys);

    const legs: ChainLeg[] = instruments.map((inst) => {
      const key = `${exchange}:${inst.tradingsymbol}`;
      const q = quotes[key] || {};
      const ltp = Number(q.last_price || 0);
      const ohlc = (q.ohlc || {}) as Record<string, number>;
      const close = Number(ohlc.close || ltp);
      return {
        strike: inst.strike,
        optionType: inst.instrument_type as "CE" | "PE",
        volume: Number(q.volume || 0),
        oi: Number(q.oi ?? q.open_interest ?? 0),
        oiChange: 0,
        ltp,
        change: Math.round((ltp - close) * 100) / 100,
        tradingSymbol: inst.tradingsymbol,
        buyQty: Number(q.buy_quantity || 0),
        sellQty: Number(q.sell_quantity || 0),
      };
    });

    return {
      spot,
      expiry: expiryLabel,
      atmStrike: atm,
      legs,
    };
  }

  async fetchNiftyChain(strikeWindow = 10, expiryDisplay?: string): Promise<ChainSnapshot | null> {
    const chain = await this.fetchChain(
      {
        id: "NIFTY",
        label: "NIFTY 50",
        quoteSymbol: "NIFTY",
        chainSymbol: "NIFTY",
        exchange: "NSE",
        strikeStep: 50,
      },
      strikeWindow,
      expiryDisplay
    );
    if (!chain) return null;

    const legs: OptionLeg[] = chain.legs.map((l) => ({
      strike: l.strike,
      optionType: l.optionType,
      openInterest: l.oi,
      oiChange: l.oiChange,
    }));

    return {
      spot: chain.spot,
      expiry: chain.expiry,
      atmStrike: chain.atmStrike,
      legs,
      source: "kite",
    };
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
