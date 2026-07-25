import { KiteClient, type KiteCandle, type KiteInstrument } from "@/lib/kite";
import { bsPrice } from "@/lib/trades/bs";
import {
  expiryToIsoDate,
  isoToExpiryLabel,
  pickWeeklyExpiryForDate,
  yearsToExpiryLabel,
} from "@/lib/expiry-utils";
import { formatISTDate, isWithinMarketSession } from "@/lib/market-hours";

export type VegaTimeframe = 1 | 3 | 5 | 15;
export type VegaAtmMode = "auto" | "fixed";
export type VegaStrikeRange = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | "all";

export type VegaPoint = {
  ts: number;
  time: string;
  spot: number;
  future: number;
  atmStrike: number;
  callVega: number;
  putVega: number;
  vegaGap: number;
  callIv: number | null;
  putIv: number | null;
  callContracts: number;
  putContracts: number;
  bias: "put-leading" | "call-leading" | "balanced";
};

export type VegaChainLeg = {
  premium: number;
  iv: number | null;
  vega: number | null;
  oi: number;
  volume: number;
};

export type VegaChainRow = {
  strike: number;
  call: VegaChainLeg | null;
  put: VegaChainLeg | null;
  callMinusPutVega: number;
  totalVega: number;
  isAtm: boolean;
};

export type VegaAnalysisResult = {
  ok: boolean;
  kiteConnected: boolean;
  date: string;
  expiry: string;
  availableExpiries: string[];
  timeframe: VegaTimeframe;
  strikeRange: VegaStrikeRange;
  atmMode: VegaAtmMode;
  fixedStrike: number | null;
  points: VegaPoint[];
  latest: VegaPoint | null;
  chain: VegaChainRow[];
  chainSummary: {
    strikes: number;
    callVega: number;
    putVega: number;
    vegaGap: number;
    callOi: number;
    putOi: number;
  } | null;
  note: string;
};

const NIFTY_TOKEN = 256265;
const cache = new Map<string, { at: number; data: VegaAnalysisResult }>();
const INTERVALS: Record<VegaTimeframe, string> = {
  1: "minute",
  3: "3minute",
  5: "5minute",
  15: "15minute",
};

function normalPdf(value: number): number {
  return Math.exp((-value * value) / 2) / Math.sqrt(2 * Math.PI);
}

/**
 * Black–Scholes vega per 1% IV (matches StockMojo-style charts):
 *   d1 = (ln(S/K) + (r + 0.5*σ²)*T) / (σ*√T)
 *   vega = S * N'(d1) * √T / 100
 */
export function optionVega(
  spot: number,
  strike: number,
  tYears: number,
  iv: number,
  rate = 0.06
): number {
  if (spot <= 0 || strike <= 0 || tYears <= 0 || iv <= 0) return 0;
  try {
    const sqrtT = Math.sqrt(tYears);
    const d1 =
      (Math.log(spot / strike) + (rate + 0.5 * iv * iv) * tYears) /
      (iv * sqrtT);
    return (spot * normalPdf(d1) * sqrtT) / 100;
  } catch {
    return 0;
  }
}

/** Bisection IV solver using each option's own market premium. */
export function solveImpliedVolatility(opts: {
  premium: number;
  spot: number;
  strike: number;
  tYears: number;
  type: "CE" | "PE";
  rate?: number;
}): number | null {
  const {
    premium,
    spot,
    strike,
    tYears,
    type,
    rate = 0.06,
  } = opts;
  if (premium <= 0 || spot <= 0 || strike <= 0 || tYears <= 0) return null;
  const intrinsic =
    type === "CE" ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  if (premium + 0.05 < intrinsic) return null;

  // bsPrice intentionally floors volatility at 5%; keep the solver's
  // lower bound consistent so it cannot report a spurious sub-5% root.
  let low = 0.05;
  let high = 5;
  const lowPrice = bsPrice(spot, strike, tYears, low, type, rate);
  const highPrice = bsPrice(spot, strike, tYears, high, type, rate);
  if (premium < lowPrice - 0.1 || premium > highPrice + 0.1) return null;

  for (let i = 0; i < 70; i++) {
    const mid = (low + high) / 2;
    const model = bsPrice(spot, strike, tYears, mid, type, rate);
    if (Math.abs(model - premium) < 0.001) return mid;
    if (model > premium) high = mid;
    else low = mid;
  }
  const iv = (low + high) / 2;
  return Number.isFinite(iv) ? iv : null;
}

function istTime(date: Date): string {
  return date.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function mapHistorical(
  kite: KiteClient,
  instruments: KiteInstrument[],
  interval: string,
  date: string
): Promise<Map<string, KiteCandle[]>> {
  const out = new Map<string, KiteCandle[]>();
  let cursor = 0;
  async function worker() {
    while (cursor < instruments.length) {
      const instrument = instruments[cursor++];
      try {
        const candles = await kite.getHistorical(
          instrument.instrument_token,
          interval,
          date,
          date,
          false
        );
        out.set(instrument.tradingsymbol, candles);
      } catch {
        out.set(instrument.tradingsymbol, []);
      }
      // Kite historical API limit is roughly three requests per second.
      await sleep(700);
    }
  }
  await Promise.all([worker(), worker()]);
  return out;
}

function candleMap(candles: KiteCandle[], date: string): Map<number, KiteCandle> {
  return new Map(
    candles
      .filter(
        (candle) =>
          formatISTDate(candle.time) === date &&
          isWithinMarketSession(candle.time)
      )
      .map((candle) => [candle.time.getTime(), candle])
  );
}

function severityBias(callVega: number, putVega: number): VegaPoint["bias"] {
  const largest = Math.max(callVega, putVega);
  if (largest <= 0 || Math.abs(callVega - putVega) / largest < 0.025) {
    return "balanced";
  }
  return putVega > callVega ? "put-leading" : "call-leading";
}

export async function buildNiftyVegaAnalysis(opts: {
  date: string;
  expiry?: string;
  timeframe?: VegaTimeframe;
  strikeRange?: number | "all";
  atmMode?: VegaAtmMode;
  fixedStrike?: number;
  force?: boolean;
}): Promise<VegaAnalysisResult> {
  const timeframe = opts.timeframe || 5;
  const strikeRange: VegaStrikeRange =
    opts.strikeRange === "all" || opts.strikeRange == null
      ? "all"
      : (Math.min(10, Math.max(1, Number(opts.strikeRange) || 4)) as Exclude<
          VegaStrikeRange,
          "all"
        >);
  const atmMode = opts.atmMode || "auto";
  const fixedStrike =
    atmMode === "fixed" && Number.isFinite(opts.fixedStrike)
      ? Math.round(Number(opts.fixedStrike) / 50) * 50
      : null;
  const cacheKey = [
    "stockmojo-total-v2",
    opts.date,
    opts.expiry || "auto",
    timeframe,
    strikeRange,
    atmMode,
    fixedStrike || 0,
  ].join("|");
  const cached = cache.get(cacheKey);
  const isToday = opts.date === formatISTDate(new Date());
  const ttl = isToday ? 45_000 : 12 * 60 * 60 * 1000;
  if (!opts.force && cached && Date.now() - cached.at < ttl) return cached.data;

  const kite = new KiteClient();
  const disconnected: VegaAnalysisResult = {
    ok: false,
    kiteConnected: false,
    date: opts.date,
    expiry: "",
    availableExpiries: [],
    timeframe,
    strikeRange,
    atmMode,
    fixedStrike,
    points: [],
    latest: null,
    chain: [],
    chainSummary: null,
    note: "Login to Zerodha to calculate option IV and vega.",
  };
  if (!kite.hasSession) return disconnected;

  await kite.ensureInstruments();
  const optionPool = kite.getOptionInstruments("NIFTY");
  const availableExpiries = [...new Set(optionPool.map((item) => item.expiry))]
    .filter((expiry) => expiry >= opts.date)
    .sort()
    .map(isoToExpiryLabel);
  const expiry =
    opts.expiry && expiryToIsoDate(opts.expiry)
      ? opts.expiry
      : pickWeeklyExpiryForDate(opts.date, availableExpiries, "NIFTY");
  const expiryIso = expiryToIsoDate(expiry);
  if (!expiryIso) {
    return {
      ...disconnected,
      kiteConnected: true,
      availableExpiries,
      note: "No active NIFTY option expiry is available for the selected date.",
    };
  }

  const spotCandles = (
    await kite.getHistorical(
      NIFTY_TOKEN,
      INTERVALS[timeframe],
      opts.date,
      opts.date,
      false
    )
  ).filter(
    (candle) =>
      formatISTDate(candle.time) === opts.date &&
      isWithinMarketSession(candle.time)
  );
  if (!spotCandles.length) {
    const result: VegaAnalysisResult = {
      ...disconnected,
      ok: true,
      kiteConnected: true,
      expiry: isoToExpiryLabel(expiryIso),
      availableExpiries,
      note: "No NIFTY spot candles are available for the selected session.",
    };
    cache.set(cacheKey, { at: Date.now(), data: result });
    return result;
  }

  // Prefer NIFTY futures as underlying (reference chart plots Future).
  const futureInst = await kite.getNearestNiftyFuture(opts.date);
  const futureCandles = futureInst
    ? (
        await kite.getHistorical(
          futureInst.instrument_token,
          INTERVALS[timeframe],
          opts.date,
          opts.date,
          false
        )
      ).filter(
        (candle) =>
          formatISTDate(candle.time) === opts.date &&
          isWithinMarketSession(candle.time)
      )
    : [];
  const futureByTs = candleMap(futureCandles, opts.date);

  // StockMojo: total Call/Put Vega across ATM ± N, recomputed each minute
  // with a rolling ATM window (unless user locks a fixed strike).
  const requiredStrikes = new Set<number>();
  if (strikeRange === "all") {
    for (const item of optionPool) {
      if (item.expiry === expiryIso) requiredStrikes.add(item.strike);
    }
  } else {
    for (const candle of spotCandles) {
      const ts = candle.time.getTime();
      const underlying = futureByTs.get(ts)?.close || candle.close;
      const atm = fixedStrike ?? Math.round(underlying / 50) * 50;
      for (let offset = -strikeRange; offset <= strikeRange; offset++) {
        requiredStrikes.add(atm + offset * 50);
      }
    }
  }
  const instruments = optionPool.filter(
    (item) =>
      item.expiry === expiryIso &&
      requiredStrikes.has(item.strike) &&
      (item.instrument_type === "CE" || item.instrument_type === "PE")
  );
  const histories = await mapHistorical(
    kite,
    instruments,
    INTERVALS[timeframe],
    opts.date
  );
  const instrumentsByLeg = new Map<string, KiteInstrument>();
  const candlesByLeg = new Map<string, Map<number, KiteCandle>>();
  for (const instrument of instruments) {
    const legKey = `${instrument.strike}-${instrument.instrument_type}`;
    instrumentsByLeg.set(legKey, instrument);
    candlesByLeg.set(
      legKey,
      candleMap(histories.get(instrument.tradingsymbol) || [], opts.date)
    );
  }

  const points: VegaPoint[] = [];
  for (const spotCandle of spotCandles) {
    const ts = spotCandle.time.getTime();
    const spot = spotCandle.close;
    const future = futureByTs.get(ts)?.close || spot;
    const underlying = future;
    const atmStrike = fixedStrike ?? Math.round(underlying / 50) * 50;
    const tYears = yearsToExpiryLabel(spotCandle.time, expiryIso);
    let callVega = 0;
    let putVega = 0;
    let callIvSum = 0;
    let putIvSum = 0;
    let callContracts = 0;
    let putContracts = 0;

    const pointStrikes =
      strikeRange === "all"
        ? requiredStrikes
        : new Set(
            Array.from(
              { length: strikeRange * 2 + 1 },
              (_, index) => atmStrike + (index - strikeRange) * 50
            )
          );

    for (const strike of pointStrikes) {
      for (const type of ["CE", "PE"] as const) {
        const legKey = `${strike}-${type}`;
        if (!instrumentsByLeg.has(legKey)) continue;
        const premium = candlesByLeg.get(legKey)?.get(ts)?.close || 0;
        const iv = solveImpliedVolatility({
          premium,
          spot: underlying,
          strike,
          tYears,
          type,
        });
        if (iv == null) continue;
        const legVega = optionVega(underlying, strike, tYears, iv);
        if (!Number.isFinite(legVega) || legVega <= 0) continue;
        if (type === "CE") {
          callVega += legVega;
          callIvSum += iv * 100;
          callContracts += 1;
        } else {
          putVega += legVega;
          putIvSum += iv * 100;
          putContracts += 1;
        }
      }
    }

    if (!callContracts && !putContracts) continue;
    points.push({
      ts,
      time: istTime(spotCandle.time),
      spot,
      future,
      atmStrike,
      callVega,
      putVega,
      vegaGap: putVega - callVega,
      callIv: callContracts ? callIvSum / callContracts : null,
      putIv: putContracts ? putIvSum / putContracts : null,
      callContracts,
      putContracts,
      bias: severityBias(callVega, putVega),
    });
  }

  // Rebase so first session tick is 0 (Δ from open), matching the reference chart.
  if (points.length) {
    const baseCall = points[0].callVega;
    const basePut = points[0].putVega;
    for (const point of points) {
      point.callVega -= baseCall;
      point.putVega -= basePut;
      point.vegaGap = point.putVega - point.callVega;
      point.bias = severityBias(
        point.callVega + baseCall,
        point.putVega + basePut
      );
    }
  }

  const result: VegaAnalysisResult = {
    ok: true,
    kiteConnected: true,
    date: opts.date,
    expiry: isoToExpiryLabel(expiryIso),
    availableExpiries,
    timeframe,
    strikeRange,
    atmMode,
    fixedStrike,
    points,
    latest: points[points.length - 1] || null,
    chain: [],
    chainSummary: null,
    note:
      "StockMojo-style: solve each option's IV from its premium, compute BS vega per 1% IV, " +
      "then sum total Call Vega and total Put Vega across the rolling ATM window. " +
      "Chart is rebased so the first tick is 0. Underlying = NIFTY futures.",
  };
  if (isToday && spotCandles.length) {
    const latestSpotCandle = spotCandles[spotCandles.length - 1];
    const allExpiryInstruments = optionPool.filter(
      (item) =>
        item.expiry === expiryIso &&
        (item.instrument_type === "CE" || item.instrument_type === "PE")
    );
    const quoteKeys = allExpiryInstruments.map(
      (item) => `NFO:${item.tradingsymbol}`
    );
    const quotes = await kite.getQuotes(quoteKeys);
    const byStrike = new Map<
      number,
      { call: VegaChainLeg | null; put: VegaChainLeg | null }
    >();
    const chainSpot =
      futureByTs.get(latestSpotCandle.time.getTime())?.close ||
      latestSpotCandle.close;
    const chainAtm = Math.round(chainSpot / 50) * 50;
    const chainT = yearsToExpiryLabel(latestSpotCandle.time, expiryIso);

    for (const instrument of allExpiryInstruments) {
      const quote = quotes[`NFO:${instrument.tradingsymbol}`] || {};
      const premium = Number(quote.last_price || 0);
      if (premium <= 0) continue;
      const type = instrument.instrument_type as "CE" | "PE";
      const iv = solveImpliedVolatility({
        premium,
        spot: chainSpot,
        strike: instrument.strike,
        tYears: chainT,
        type,
      });
      const vega =
        iv == null
          ? null
          : optionVega(chainSpot, instrument.strike, chainT, iv);
      const leg: VegaChainLeg = {
        premium,
        iv: iv == null ? null : iv * 100,
        vega: vega != null && Number.isFinite(vega) ? vega : null,
        oi: Number(quote.oi ?? quote.open_interest ?? 0),
        volume: Number(quote.volume || 0),
      };
      const pair = byStrike.get(instrument.strike) || {
        call: null,
        put: null,
      };
      if (type === "CE") pair.call = leg;
      else pair.put = leg;
      byStrike.set(instrument.strike, pair);
    }

    result.chain = [...byStrike.entries()]
      .map(([strike, pair]) => {
        const callVega = pair.call?.vega || 0;
        const putVega = pair.put?.vega || 0;
        return {
          strike,
          call: pair.call,
          put: pair.put,
          callMinusPutVega: callVega - putVega,
          totalVega: callVega + putVega,
          isAtm: strike === chainAtm,
        };
      })
      .sort((a, b) => a.strike - b.strike);
    const chainCallVega = result.chain.reduce(
      (sum, row) => sum + (row.call?.vega || 0),
      0
    );
    const chainPutVega = result.chain.reduce(
      (sum, row) => sum + (row.put?.vega || 0),
      0
    );
    result.chainSummary = {
      strikes: result.chain.length,
      callVega: chainCallVega,
      putVega: chainPutVega,
      vegaGap: chainPutVega - chainCallVega,
      callOi: result.chain.reduce((sum, row) => sum + (row.call?.oi || 0), 0),
      putOi: result.chain.reduce((sum, row) => sum + (row.put?.oi || 0), 0),
    };
    result.note +=
      " The full-chain table uses batched current Kite quotes for every listed strike in the selected expiry.";
  }

  cache.set(cacheKey, { at: Date.now(), data: result });
  return result;
}

export function isVegaTimeframe(value: number): value is VegaTimeframe {
  return [1, 3, 5, 15].includes(value);
}
