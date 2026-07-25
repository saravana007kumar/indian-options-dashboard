import crypto from "crypto";
import fs from "fs";
import path from "path";
import { FirstockConfig, getFirstockConfig, isFirstockConfigured } from "./env";
import type { ChainLeg } from "./flow-engine";
import type { IndianSymbol } from "./symbols";

const API_BASE = "https://api.firstock.in/V1";

type ChainLegCache = {
  key: string;
  at: number;
  parsed: ChainLeg[];
  expiryLabel: string;
  atm: number;
};

let chainLegCache: ChainLegCache | null = null;
const LEG_CACHE_MS = 30_000;

export type OptionLeg = {
  strike: number;
  optionType: "CE" | "PE";
  openInterest: number;
  oiChange: number;
};

export type ChainSnapshot = {
  spot: number;
  expiry: string;
  atmStrike: number;
  legs: OptionLeg[];
  source: "firstock" | "kite" | "demo";
};

export class FirstockClient {
  private cfg: FirstockConfig;
  private loginBlocked = false;

  constructor(cfg?: FirstockConfig) {
    this.cfg = cfg || getFirstockConfig();
  }

  get configured() {
    return isFirstockConfigured(this.cfg);
  }

  private loadSession(): Record<string, { jKey?: string }> {
    try {
      const raw = fs.readFileSync(this.cfg.sessionPath, "utf-8");
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  private saveSession(jKey: string) {
    const dir = path.dirname(this.cfg.sessionPath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      this.cfg.sessionPath,
      JSON.stringify(
        {
          [this.cfg.userId]: {
            jKey,
            logged_in_at: new Date().toISOString(),
          },
        },
        null,
        2
      )
    );
  }

  private jKey(): string | null {
    return this.loadSession()[this.cfg.userId]?.jKey || null;
  }

  private clearSession() {
    try {
      if (fs.existsSync(this.cfg.sessionPath)) fs.unlinkSync(this.cfg.sessionPath);
    } catch {
      /* ignore */
    }
  }

  resetLoginState() {
    this.loginBlocked = false;
  }

  private async post(endpoint: string, body: Record<string, unknown>) {
    const res = await fetch(`${API_BASE}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { status: "failed", message: text };
    }
  }

  async login(force = false): Promise<boolean> {
    if (!this.configured || this.loginBlocked) return false;
    if (!force && this.jKey()) return true;

    const encrypted = crypto
      .createHash("sha256")
      .update(this.cfg.password)
      .digest("hex");

    const result = await this.post("login", {
      userId: this.cfg.userId,
      password: encrypted,
      TOTP: this.cfg.totp,
      vendorCode: this.cfg.vendorCode,
      apiKey: this.cfg.apiKey,
    });

    if (result.status !== "success") {
      this.loginBlocked = true;
      return false;
    }
    const token = result.data?.susertoken;
    if (!token) return false;
    this.saveSession(token);
    return true;
  }

  private async auth(extra: Record<string, unknown> = {}) {
    if (!(await this.login())) return null;
    const key = this.jKey();
    if (!key) return null;
    return { userId: this.cfg.userId, jKey: key, ...extra };
  }

  private toRupees(raw: unknown): number | null {
    if (raw == null || raw === "") return null;
    const val = parseFloat(String(raw).replace(/,/g, ""));
    if (Number.isNaN(val)) return null;
    if (val >= 100_000) return Math.round(val / 100) / 100;
    return Math.round(val * 100) / 100;
  }

  async getQuote(
    exchange: string,
    tradingSymbol: string,
    retried = false
  ): Promise<Record<string, unknown> | null> {
    const payload = await this.auth({ exchange, tradingSymbol });
    if (!payload) return null;
    const result = await this.post("getQuote", payload);
    if (result.status === "success") {
      const data = result.data;
      return (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
    }
    if (!retried) {
      this.clearSession();
      this.loginBlocked = false;
      if (await this.login(true)) {
        return this.getQuote(exchange, tradingSymbol, true);
      }
    }
    return null;
  }

  async getExpiry(exchange: string, tradingSymbol: string, retried = false): Promise<string[]> {
    const payload = await this.auth({ exchange, tradingSymbol });
    if (!payload) return [];
    const result = await this.post("getExpiry", payload);
    if (result.status === "success") return result.data?.expiryDates || [];
    if (!retried) {
      this.clearSession();
      this.loginBlocked = false;
      if (await this.login(true)) return this.getExpiry(exchange, tradingSymbol, true);
    }
    return [];
  }

  private expiryToChain(expiry: string): string {
    const cleaned = expiry.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (cleaned.length >= 9 && /^\d{4}$/.test(cleaned.slice(-4))) {
      return cleaned.slice(0, -4) + cleaned.slice(-2);
    }
    return cleaned;
  }

  atmStrike(price: number, step = 50): number {
    return Math.round(price / step) * step;
  }

  async optionChain(symbol: string, expiry: string, strike: number, count: string | number = "11") {
    const payload = await this.auth({
      exchange: "NFO",
      symbol,
      expiry,
      strikePrice: String(strike),
      count,
    });
    if (!payload) return [];
    for (const endpoint of ["optionChainGreeks", "optionChain"]) {
      const result = await this.post(endpoint, payload);
      if (result.status === "success" && Array.isArray(result.data)) {
        return result.data;
      }
    }
    return [];
  }

  parseLegs(raw: Record<string, unknown>[]): ChainLeg[] {
    return raw
      .map((leg) => {
        const opt = String(leg.optionType || leg.optiontype || "").toUpperCase();
        if (opt !== "CE" && opt !== "PE") return null;
        const ltp = this.toRupees(leg.lastTradedPrice || leg.ltp) || 0;
        const close = this.toRupees(leg.dayClosePrice || leg.close) || ltp;
        return {
          strike: Number(leg.strikePrice || 0),
          optionType: opt as "CE" | "PE",
          volume: Number(leg.volume || leg.totalTradedVolume || leg.tradedVolume || 0),
          oi: Number(leg.openInterest || leg.oi || 0),
          oiChange: Number(leg.changeinOpenInterest || leg.changeInOpenInterest || leg.oiChange || 0),
          ltp,
          change: Math.round((ltp - close) * 100) / 100,
          tradingSymbol: String(leg.tradingSymbol || ""),
        };
      })
      .filter(Boolean) as ChainLeg[];
  }

  private async enrichLegsWithQuotes(
    legs: ChainLeg[],
    sym: IndianSymbol,
    atm: number,
    strikeWindow: number
  ): Promise<ChainLeg[]> {
    const half = Math.floor(strikeWindow / 2);
    const minStrike = atm - half * sym.strikeStep;
    const maxStrike = atm + half * sym.strikeStep;
    const targets = legs.filter(
      (l) => l.strike >= minStrike && l.strike <= maxStrike && l.tradingSymbol
    );

    const enriched = await Promise.all(
      targets.map(async (leg) => {
        const q = await this.getQuote("NFO", leg.tradingSymbol!);
        if (!q) return leg;
        const volume = Number(q.volume || 0);
        const buyQty = Number(q.totalBuyQuantity || 0);
        const sellQty = Number(q.totalSellQuantity || 0);
        const ltp = this.toRupees(q.lastTradedPrice) || leg.ltp;
        const close = this.toRupees(q.dayClosePrice) || ltp;
        return {
          ...leg,
          volume: volume || leg.volume,
          oi: Number(q.openInterest || leg.oi),
          ltp,
          change: Math.round((ltp - close) * 100) / 100,
          buyQty,
          sellQty,
        };
      })
    );

    const byKey = new Map(enriched.map((l) => [`${l.strike}-${l.optionType}`, l]));
    return legs.map((l) => byKey.get(`${l.strike}-${l.optionType}`) || l);
  }

  async fetchChain(sym: IndianSymbol, strikeWindow: number, expiryDisplay?: string) {
    const quote = await this.getQuote(sym.exchange, sym.quoteSymbol);
    if (!quote) return null;
    const spot = this.toRupees(quote.lastTradedPrice);
    if (spot == null) return null;

    const expiries = await this.getExpiry(sym.exchange, sym.quoteSymbol);
    if (!expiries.length) return null;

    const expiryLabel = expiryDisplay && expiries.includes(expiryDisplay) ? expiryDisplay : expiries[0];
    const expiry = this.expiryToChain(expiryLabel);
    const atm = this.atmStrike(spot, sym.strikeStep);
    const cacheKey = `${sym.id}|${expiry}|${atm}|${strikeWindow}`;

    let parsed: ChainLeg[];
    if (chainLegCache?.key === cacheKey && Date.now() - chainLegCache.at < LEG_CACHE_MS) {
      parsed = chainLegCache.parsed;
    } else {
      const raw = await this.optionChain(sym.chainSymbol, expiry, atm, String(strikeWindow));
      if (!raw.length) return null;
      parsed = this.parseLegs(raw);
      chainLegCache = { key: cacheKey, at: Date.now(), parsed, expiryLabel, atm };
    }

    const legs = await this.enrichLegsWithQuotes(parsed, sym, atm, strikeWindow);

    return {
      spot,
      expiry: expiryLabel,
      atmStrike: atm,
      legs,
    };
  }

  async listExpiries(): Promise<string[]> {
    if (!this.configured) return demoExpiries();
    const expiries = await this.getExpiry("NSE", "NIFTY");
    return expiries.length ? expiries : demoExpiries();
  }

  async fetchNiftyChain(strikeWindow = 10, expiryDisplay?: string): Promise<ChainSnapshot | null> {
    const quote = await this.getQuote("NSE", "NIFTY");
    if (!quote) return null;

    const spot = this.toRupees(quote.lastTradedPrice);
    if (spot == null) return null;

    const expiries = await this.listExpiries();
    if (!expiries.length) return null;

    const chosen =
      expiryDisplay && expiries.includes(expiryDisplay)
        ? expiryDisplay
        : expiries[0];
    const expiry = this.expiryToChain(chosen);
    const atm = this.atmStrike(spot);
    const raw = await this.optionChain("NIFTY", expiry, atm, String(strikeWindow));

    const legs: OptionLeg[] = raw
      .map((leg: Record<string, unknown>) => {
        const opt = String(leg.optionType || leg.optiontype || "").toUpperCase();
        if (opt !== "CE" && opt !== "PE") return null;
        return {
          strike: Number(leg.strikePrice || 0),
          optionType: opt as "CE" | "PE",
          openInterest: Number(leg.openInterest || leg.oi || 0),
          oiChange: Number(
            leg.changeinOpenInterest || leg.changeInOpenInterest || leg.oiChange || 0
          ),
        };
      })
      .filter(Boolean) as OptionLeg[];

    return { spot, expiry: chosen, atmStrike: atm, legs, source: "firstock" };
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatExpiryLabel(d: Date): string {
  return `${d.getDate()}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

/** Next N weekly Nifty expiries (Thursdays) from anchor date */
export function demoExpiries(anchor = new Date()): string[] {
  const list: string[] = [];
  const cursor = new Date(anchor);
  // Advance to nearest Thursday (Nifty weekly expiry)
  while (cursor.getDay() !== 4) cursor.setDate(cursor.getDate() + 1);
  for (let i = 0; i < 12; i++) {
    const exp = new Date(cursor);
    exp.setDate(cursor.getDate() + i * 7);
    list.push(formatExpiryLabel(exp));
  }
  return list;
}

export function sortExpiries(expiries: string[]): string[] {
  const parsed = expiries.map((e) => {
    const m = e.match(/(\d{1,2})[-\s]?([A-Za-z]{3})[-\s]?(\d{4})/);
    if (!m) return { e, t: 0 };
    const mon = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
    const t = new Date(Number(m[3]), mon, Number(m[1])).getTime();
    return { e, t };
  });
  return parsed.sort((a, b) => a.t - b.t).map((x) => x.e);
}

export function nearestDemoExpiry(anchor = new Date()): string {
  return demoExpiries(anchor)[0];
}

export function demoChain(
  seed = Date.now(),
  expiry?: string,
  opts?: { spot?: number; step?: number }
): ChainSnapshot {
  const step = opts?.step ?? 50;
  const spot = opts?.spot ?? 24200 + (seed % 100);
  const atm = Math.round(spot / step) * step;
  const legs: OptionLeg[] = [];
  for (let i = -10; i <= 10; i++) {
    const strike = atm + i * step;
    const dist = Math.abs(i);
    legs.push({
      strike,
      optionType: "CE",
      openInterest: 800_000 - dist * 30_000 + (seed % 5000),
      oiChange: Math.round(Math.sin(seed / 1e5 + i) * 80_000 - i * 5000),
    });
    legs.push({
      strike,
      optionType: "PE",
      openInterest: 850_000 - dist * 25_000 + (seed % 4000),
      oiChange: Math.round(Math.cos(seed / 1e5 + i) * 90_000 + i * 4000),
    });
  }
  return {
    spot,
    expiry: expiry || nearestDemoExpiry(new Date(seed)),
    atmStrike: atm,
    legs,
    source: "demo",
  };
}
