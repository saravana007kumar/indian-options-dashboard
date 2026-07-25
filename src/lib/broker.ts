import { getBrokerPreference, getFirstockConfig, getKiteConfig, isFirstockConfigured, isKiteConfigured } from "./env";
import { demoExpiries, FirstockClient, type ChainSnapshot } from "./firstock";
import { KiteClient } from "./kite";
import type { ChainLeg } from "./flow-engine";
import { getSymbol, type IndianSymbol } from "./symbols";

export type ActiveBroker = {
  name: "kite" | "firstock";
  configured: boolean;
  ready: boolean;
  loginUrl?: string;
  listExpiries: (symbolId?: string) => Promise<string[]>;
  listExpiriesForSymbol: (exchange: string, quoteSymbol: string) => Promise<string[]>;
  fetchOiChain: (
    symbolId: string,
    strikeWindow?: number,
    expiry?: string
  ) => Promise<ChainSnapshot | null>;
  fetchNiftyChain: (strikeWindow?: number, expiry?: string) => Promise<ChainSnapshot | null>;
  fetchChain: (
    sym: IndianSymbol,
    strikeWindow: number,
    expiry?: string
  ) => Promise<{ spot: number; expiry: string; atmStrike: number; legs: ChainLeg[] } | null>;
  getQuote: (exchange: string, tradingSymbol: string) => Promise<Record<string, unknown> | null>;
  optionChain: (
    symbol: string,
    expiry: string,
    strike: number,
    count?: string | number
  ) => Promise<Record<string, unknown>[]>;
};

async function chainToOiSnapshot(
  name: "kite" | "firstock",
  fetchChain: ActiveBroker["fetchChain"],
  symbolId: string,
  strikeWindow: number,
  expiry?: string
): Promise<ChainSnapshot | null> {
  const sym = getSymbol(symbolId);
  const chain = await fetchChain(sym, strikeWindow, expiry);
  if (!chain) return null;
  return {
    spot: chain.spot,
    expiry: chain.expiry,
    atmStrike: chain.atmStrike,
    legs: chain.legs.map((l) => ({
      strike: l.strike,
      optionType: l.optionType,
      openInterest: l.oi,
      oiChange: l.oiChange,
    })),
    source: name,
  };
}

function asKiteBroker(kite: KiteClient): ActiveBroker {
  return {
    name: "kite",
    configured: kite.configured,
    ready: kite.configured && kite.hasSession,
    loginUrl: kite.configured ? kite.loginUrl : "/api/kite/login",
    listExpiries: (symbolId) =>
      symbolId && symbolId !== "NIFTY"
        ? kite.listExpiriesForName(symbolId)
        : kite.listExpiries(),
    listExpiriesForSymbol: (exchange, quoteSymbol) => kite.getExpiry(exchange, quoteSymbol),
    fetchOiChain: (symbolId, w, e) =>
      chainToOiSnapshot("kite", (sym, ww, ee) => kite.fetchChain(sym, ww, ee), symbolId, w ?? 21, e),
    fetchNiftyChain: (w, e) => kite.fetchNiftyChain(w, e),
    fetchChain: (sym, w, e) => kite.fetchChain(sym, w, e),
    getQuote: async (exchange, tradingSymbol) => {
      const q = await kite.getQuote(exchange, tradingSymbol);
      return q as unknown as Record<string, unknown> | null;
    },
    optionChain: async () => [],
  };
}

function asFirstockBroker(firstock: FirstockClient, configured: boolean): ActiveBroker {
  return {
    name: "firstock",
    configured,
    ready: configured,
    listExpiries: (symbolId) => {
      if (!configured) return Promise.resolve(demoExpiries());
      if (symbolId && symbolId !== "NIFTY") {
        const sym = getSymbol(symbolId);
        return firstock.getExpiry(sym.exchange, sym.quoteSymbol);
      }
      return firstock.listExpiries();
    },
    listExpiriesForSymbol: (exchange, quoteSymbol) =>
      configured ? firstock.getExpiry(exchange, quoteSymbol) : Promise.resolve([]),
    fetchOiChain: (symbolId, w, e) =>
      symbolId === "NIFTY" || !symbolId
        ? firstock.fetchNiftyChain(w, e)
        : chainToOiSnapshot(
            "firstock",
            (sym, ww, ee) => firstock.fetchChain(sym, ww, ee),
            symbolId,
            w ?? 21,
            e
          ),
    fetchNiftyChain: (w, e) => firstock.fetchNiftyChain(w, e),
    fetchChain: (sym, w, e) => firstock.fetchChain(sym, w, e),
    getQuote: async (exchange, tradingSymbol) => {
      const q = await firstock.getQuote(exchange, tradingSymbol);
      return q as Record<string, unknown> | null;
    },
    optionChain: (symbol, expiry, strike, count) =>
      firstock.optionChain(symbol, expiry, strike, count),
  };
}

export function resolveBroker(): ActiveBroker {
  const pref = getBrokerPreference();
  const kiteCfg = getKiteConfig();
  const firstockCfg = getFirstockConfig();
  const kiteOk = isKiteConfigured(kiteCfg);
  const firstockOk = isFirstockConfigured(firstockCfg);
  const kite = new KiteClient(kiteCfg);
  const firstock = new FirstockClient(firstockCfg);

  if (pref === "kite") return asKiteBroker(kite);

  if (pref === "firstock") return asFirstockBroker(firstock, firstockOk);

  // auto: prefer kite when configured, else firstock
  if (kiteOk) return asKiteBroker(kite);
  return asFirstockBroker(firstock, firstockOk);
}
