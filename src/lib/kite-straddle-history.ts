import { prisma } from "@/lib/db";
import {
  canonicalExpiry,
  expiryToIsoDate,
  isoToExpiryLabel,
  pickWeeklyExpiryForDate,
} from "@/lib/expiry-utils";
import { KiteClient, type KiteCandle, type KiteInstrument } from "@/lib/kite";
import { formatISTDate, isWithinMarketSession } from "@/lib/market-hours";
import {
  computeSyntheticFuture,
  type StraddlePoint,
} from "@/lib/straddle";
import { getSymbol } from "@/lib/symbols";

export type KiteHistoricalStraddleResult = {
  expiry: string;
  points: StraddlePoint[];
  instrumentsFound: boolean;
  note: string;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function optionKey(strike: number, type: "CE" | "PE") {
  return `${strike}-${type}`;
}

function nearestCandle(
  map: Map<number, KiteCandle>,
  ts: number,
  tolMs = 90_000
): KiteCandle | null {
  const exact = map.get(ts);
  if (exact) return exact;
  let best: KiteCandle | null = null;
  let bestDiff = tolMs + 1;
  for (const candle of map.values()) {
    const diff = Math.abs(candle.time.getTime() - ts);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candle;
    }
  }
  return bestDiff <= tolMs ? best : null;
}

async function loadOptionCandles(opts: {
  kite: KiteClient;
  instruments: KiteInstrument[];
  interval: string;
  date: string;
}) {
  const output = new Map<number, Map<number, KiteCandle>>();
  let cursor = 0;
  async function worker() {
    while (cursor < opts.instruments.length) {
      const instrument = opts.instruments[cursor++];
      try {
        const candles = await opts.kite.getHistorical(
          instrument.instrument_token,
          opts.interval,
          opts.date,
          opts.date,
          false
        );
        output.set(
          instrument.instrument_token,
          new Map(
            candles
              .filter(
                (candle) =>
                  formatISTDate(candle.time) === opts.date &&
                  isWithinMarketSession(candle.time)
              )
              .map((candle) => [candle.time.getTime(), candle])
          )
        );
      } catch {
        output.set(instrument.instrument_token, new Map());
      }
      // Keep Kite historical requests below its approximate 3 requests/s cap.
      await sleep(700);
    }
  }
  await Promise.all([worker(), worker()]);
  return output;
}

export async function loadKiteHistoricalStraddle(opts: {
  kite: KiteClient;
  date: string;
  expiry?: string;
  symbol?: string;
  interval: string;
  spotCandles: KiteCandle[];
  persist?: boolean;
}): Promise<KiteHistoricalStraddleResult> {
  const symbol = (opts.symbol || "NIFTY").toUpperCase();
  if (symbol !== "NIFTY" && symbol !== "SENSEX") {
    return {
      expiry: "",
      points: [],
      instrumentsFound: false,
      note: "Kite historical straddle reconstruction supports NIFTY and SENSEX.",
    };
  }

  const step = getSymbol(symbol).strikeStep;
  await opts.kite.ensureInstruments();
  const optionPool = opts.kite.getOptionInstruments(symbol);
  const availableLabels = [
    ...new Set(
      optionPool
        .map((option) => option.expiry)
        .filter(Boolean)
        .map(isoToExpiryLabel)
    ),
  ];
  const expiryIso = opts.expiry
    ? expiryToIsoDate(canonicalExpiry(opts.expiry))
    : expiryToIsoDate(
        pickWeeklyExpiryForDate(opts.date, availableLabels, symbol)
      );
  const expiryLabel = expiryIso ? isoToExpiryLabel(expiryIso) : "";
  if (!expiryIso) {
    return {
      expiry: canonicalExpiry(opts.expiry || ""),
      points: [],
      instrumentsFound: false,
      note: `No Kite ${symbol} option expiry is available for the selected session.`,
    };
  }

  const expiryOptions = optionPool.filter(
    (option) =>
      option.expiry === expiryIso &&
      (option.instrument_type === "CE" || option.instrument_type === "PE")
  );
  if (!expiryOptions.length) {
    return {
      expiry: expiryLabel,
      points: [],
      instrumentsFound: false,
      note:
        `The selected ${symbol} expiry is absent from Kite's current instrument master. ` +
        "Kite removes expired option tokens, so this contract cannot be fetched unless it was captured earlier.",
    };
  }

  const spotCandles = opts.spotCandles.filter(
    (candle) =>
      formatISTDate(candle.time) === opts.date &&
      isWithinMarketSession(candle.time)
  );
  const requiredStrikes = new Set(
    spotCandles.map((candle) => Math.round(candle.close / step) * step)
  );
  const instruments = expiryOptions.filter((option) =>
    requiredStrikes.has(option.strike)
  );
  const byLeg = new Map<string, KiteInstrument>();
  for (const instrument of instruments) {
    byLeg.set(
      optionKey(
        instrument.strike,
        instrument.instrument_type as "CE" | "PE"
      ),
      instrument
    );
  }
  const histories = await loadOptionCandles({
    kite: opts.kite,
    instruments,
    interval: opts.interval,
    date: opts.date,
  });

  const points: StraddlePoint[] = [];
  for (const spotCandle of spotCandles) {
    const strike = Math.round(spotCandle.close / step) * step;
    const call = byLeg.get(optionKey(strike, "CE"));
    const put = byLeg.get(optionKey(strike, "PE"));
    if (!call || !put) continue;
    const ts = spotCandle.time.getTime();
    const ce = nearestCandle(histories.get(call.instrument_token) || new Map(), ts);
    const pe = nearestCandle(histories.get(put.instrument_token) || new Map(), ts);
    const cePrice = ce?.close || 0;
    const pePrice = pe?.close || 0;
    if (cePrice <= 0 || pePrice <= 0) continue;
    points.push({
      timestamp: spotCandle.time.toISOString(),
      spot: spotCandle.close,
      strike,
      cePrice,
      pePrice,
      straddlePrice: Math.round((cePrice + pePrice) * 100) / 100,
      syntheticFuture: computeSyntheticFuture(strike, cePrice, pePrice),
    });
  }

  if (opts.persist !== false && points.length) {
    const first = new Date(points[0].timestamp);
    const last = new Date(points[points.length - 1].timestamp);
    const existing = await prisma.straddleSnapshot.count({
      where: {
        symbol,
        expiry: expiryLabel,
        timestamp: { gte: first, lte: last },
      },
    });
    if (!existing) {
      await prisma.straddleSnapshot.createMany({
        data: points.map((point) => ({
          timestamp: new Date(point.timestamp),
          symbol,
          expiry: expiryLabel,
          spot: point.spot,
          strike: point.strike,
          cePrice: point.cePrice,
          pePrice: point.pePrice,
          straddlePrice: point.straddlePrice,
          syntheticFuture: point.syntheticFuture,
          source: "kite-history",
        })),
      });
    }
  }

  return {
    expiry: expiryLabel,
    points,
    instrumentsFound: true,
    note: points.length
      ? `Reconstructed ${points.length} ${symbol} rolling-ATM straddle bars from Kite historical CE/PE candles (step ${step}).`
      : `Kite ${symbol} instruments were found, but no matching CE/PE candles were returned for this session.`,
  };
}
