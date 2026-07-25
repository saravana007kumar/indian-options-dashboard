import fs from "fs";
import path from "path";
import { computeSnapshot } from "./calculations";
import { prisma } from "./db";
import { formatExpiryLabel } from "./firstock";
import { formatISTDate, slotsForDate } from "./market-hours";
import { KiteClient, type KiteCandle, type KiteInstrument } from "./kite";
import { strikesFromLegs } from "./strike-filter";
import { computeSyntheticFuture } from "./straddle";
import type { OptionLeg } from "./firstock";

const HOURLY_TIMES = ["09:30", "10:30", "11:30", "12:30", "13:30", "14:30", "15:25"];

export type BackfillOpts = {
  from?: string;
  to?: string;
  /** ATM ± half window; 21 → ±10 strikes (matches UI “ATM ±10”) */
  strikeWindow?: number;
  replace?: boolean;
  hourly?: boolean;
  symbol?: "NIFTY" | "SENSEX";
};

export type BackfillResult = {
  from: string;
  to: string;
  symbol: string;
  expiry: string;
  oiSlots: number;
  straddles: number;
  hourlyRows: number;
  optionTokens: number;
  skippedDays: string[];
  message: string;
};

function addDaysIST(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return formatISTDate(dt);
}

function defaultFrom(to: string, lookbackDays = 120): string {
  return addDaysIST(to, -lookbackDays);
}

function candleKey(t: Date): string {
  return t.toISOString();
}

function nearestCandle(map: Map<string, KiteCandle>, slot: Date, tolMs = 90_000): KiteCandle | null {
  const exact = map.get(candleKey(slot));
  if (exact) return exact;
  let best: KiteCandle | null = null;
  let bestDiff = tolMs + 1;
  for (const c of map.values()) {
    const diff = Math.abs(c.time.getTime() - slot.getTime());
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return bestDiff <= tolMs ? best : null;
}

function indexCandles(candles: KiteCandle[]): Map<string, KiteCandle> {
  const map = new Map<string, KiteCandle>();
  for (const c of candles) map.set(candleKey(c.time), c);
  return map;
}

function dteOnDate(expiryIso: string, dateStr: string): number {
  const [ey, em, ed] = expiryIso.split("-").map(Number);
  const [y, m, d] = dateStr.split("-").map(Number);
  const exp = Date.UTC(ey, em - 1, ed);
  const day = Date.UTC(y, m - 1, d);
  return Math.max(0, Math.round((exp - day) / 86_400_000));
}

function pickFrontExpiry(expiriesIso: string[], dateStr: string): string | null {
  const eligible = expiriesIso.filter((e) => e >= dateStr).sort();
  return eligible[0] || null;
}

export async function backfillKiteHistory(opts: BackfillOpts = {}): Promise<BackfillResult> {
  const kite = new KiteClient();
  if (!kite.configured) {
    return emptyResult(opts, "kite_credentials_missing");
  }
  if (!kite.hasSession) {
    return emptyResult(opts, "kite_login_required — open /api/kite/login");
  }

  const to = opts.to || formatISTDate(new Date());
  const symbol = opts.symbol === "SENSEX" ? "SENSEX" : "NIFTY";
  const strikeWindow = opts.strikeWindow ?? 21;
  const half = Math.floor(strikeWindow / 2);
  const step = symbol === "SENSEX" ? 100 : 50;
  const replace = opts.replace !== false;
  const doHourly = opts.hourly !== false;

  await kite.ensureInstruments(true);

  const spotInst =
    symbol === "SENSEX"
      ? kite.getInstrument("BSE", "SENSEX")
      : kite.getInstrument("NSE", "NIFTY 50");
  if (!spotInst) {
    return emptyResult({ to }, `${symbol} spot instrument not found`);
  }

  const vixInst = kite.getInstrument("NSE", "INDIA VIX");
  const options = kite.getOptionInstruments(symbol).filter((o) => o.expiry);
  const expiriesIso = [...new Set(options.map((o) => o.expiry))].sort();
  if (!expiriesIso.length) {
    return emptyResult({ to }, `no ${symbol} option expiries in instruments`);
  }

  // Max history: earliest live expiry − 45d, at least 180d lookback when contracts allow
  const from =
    opts.from ||
    (() => {
      const earliest = expiriesIso[0];
      const deep = addDaysIST(earliest, -45);
      const capped = defaultFrom(to, 180);
      return deep < capped ? deep : capped;
    })();

  console.log(`[kite-backfill] ${symbol} spot 3minute ${from} → ${to}`);
  const spotCandles = await kite.getHistoricalRange(
    spotInst.instrument_token,
    "3minute",
    from,
    to,
    false
  );
  if (!spotCandles.length) {
    return emptyResult({ from, to }, "no spot candles (market holiday range or token expired)");
  }

  let vixByDay = new Map<string, number>();
  if (vixInst && doHourly) {
    const vixCandles = await kite.getHistoricalRange(
      vixInst.instrument_token,
      "day",
      from,
      to,
      false
    );
    for (const c of vixCandles) {
      vixByDay.set(formatISTDate(c.time), c.close);
    }
  }

  const tradingDays = [...new Set(spotCandles.map((c) => formatISTDate(c.time)))].sort();
  const skippedDays: string[] = [];
  const dayExpiry = new Map<string, string>();
  for (const day of tradingDays) {
    const exp = pickFrontExpiry(expiriesIso, day);
    if (!exp) {
      skippedDays.push(day);
      continue;
    }
    dayExpiry.set(day, exp);
  }

  const neededTokens = new Map<number, KiteInstrument>();
  const spotByKey = indexCandles(spotCandles);

  for (const day of tradingDays) {
    const expIso = dayExpiry.get(day);
    if (!expIso) continue;
    const dayOptions = options.filter((o) => o.expiry === expIso);
    const byStrikeType = new Map<string, KiteInstrument>();
    for (const o of dayOptions) {
      byStrikeType.set(`${o.strike}-${o.instrument_type}`, o);
    }

    for (const slot of slotsForDate(day)) {
      const spotC = nearestCandle(spotByKey, slot);
      if (!spotC?.close) continue;
      const atm = Math.round(spotC.close / step) * step;
      for (let i = -half; i <= half; i++) {
        const strike = atm + i * step;
        for (const t of ["CE", "PE"] as const) {
          const inst = byStrikeType.get(`${strike}-${t}`);
          if (inst) neededTokens.set(inst.instrument_token, inst);
        }
      }
    }
  }

  console.log(`[kite-backfill] fetching ${neededTokens.size} option tokens (3minute+oi)`);
  const optCandles = new Map<number, Map<string, KiteCandle>>();
  let fetched = 0;
  for (const [token, inst] of neededTokens) {
    const candles = await kite.getHistoricalRange(token, "3minute", from, to, true);
    optCandles.set(token, indexCandles(candles));
    fetched++;
    if (fetched % 10 === 0) {
      console.log(`[kite-backfill] options ${fetched}/${neededTokens.size}`);
    }
  }

  // Build option lookup by expiry+strike+type
  const instByKey = new Map<string, KiteInstrument>();
  for (const inst of neededTokens.values()) {
    instByKey.set(`${inst.expiry}-${inst.strike}-${inst.instrument_type}`, inst);
  }

  let oiSlots = 0;
  let straddles = 0;
  const hourlyLines: string[] = [];

  let prevTotals: { totalCallOi: number; totalPutOi: number; pcr: number; niftySpot: number; netOiFlow: number } | null =
    null;
  let prevStrikes: { strike: number; callOi: number; putOi: number }[] | null = null;
  let prevExpiry = "";

  for (const day of tradingDays) {
    const expIso = dayExpiry.get(day);
    if (!expIso) continue;
    const expiryLabel = formatExpiryLabel(
      new Date(Number(expIso.slice(0, 4)), Number(expIso.slice(5, 7)) - 1, Number(expIso.slice(8, 10)))
    );

    if (replace) {
      const { start, end } = await import("./market-hours").then((m) => m.dayRangeUTCForDate(day));
      await prisma.oiSnapshot.deleteMany({
        where: {
          symbol,
          timestamp: { gte: start, lte: end },
          source: { in: ["demo", "kite"] },
        },
      });
      await prisma.straddleSnapshot.deleteMany({
        where: {
          timestamp: { gte: start, lte: end },
          symbol,
          source: { in: ["demo", "kite"] },
        },
      });
    }

    if (expIso !== prevExpiry) {
      prevTotals = null;
      prevStrikes = null;
      prevExpiry = expIso;
    }

    for (const slot of slotsForDate(day)) {
      if (slot.getTime() > Date.now()) break;
      const spotC = nearestCandle(spotByKey, slot);
      if (!spotC?.close) continue;
      const spot = spotC.close;
      const atm = Math.round(spot / step) * step;

      const legs: OptionLeg[] = [];
      let cePrice = 0;
      let pePrice = 0;

      for (let i = -half; i <= half; i++) {
        const strike = atm + i * step;
        for (const opt of ["CE", "PE"] as const) {
          const inst = instByKey.get(`${expIso}-${strike}-${opt}`);
          if (!inst) continue;
          const c = nearestCandle(optCandles.get(inst.instrument_token) || new Map(), slot);
          if (!c) continue;
          legs.push({
            strike,
            optionType: opt,
            openInterest: c.oi || 0,
            oiChange: 0,
          });
          if (strike === atm && opt === "CE") cePrice = c.close;
          if (strike === atm && opt === "PE") pePrice = c.close;
        }
      }

      if (legs.length < 4) continue;

      const computed = computeSnapshot(spot, legs, expiryLabel, atm, prevTotals);
      const existing = await prisma.oiSnapshot.findUnique({
        where: { symbol_timestamp: { symbol, timestamp: slot } },
      });
      const data = {
        symbol,
        niftySpot: computed.niftySpot,
        totalCallOi: computed.totalCallOi,
        totalPutOi: computed.totalPutOi,
        callOiChange: computed.callOiChange,
        putOiChange: computed.putOiChange,
        netOiFlow: computed.netOiFlow,
        netOiFlowPct: computed.netOiFlowPct,
        pcr: computed.pcr,
        pcrChange: computed.pcrChange,
        spotMove: computed.spotMove,
        spotMovePct: computed.spotMovePct,
        bullScore: computed.bullScore,
        bearScore: computed.bearScore,
        marketBias: computed.marketBias,
        expiry: expiryLabel,
        atmStrike: atm,
        source: "kite",
      };

      const snap = existing
        ? await prisma.oiSnapshot.update({
            where: { symbol_timestamp: { symbol, timestamp: slot } },
            data,
          })
        : await prisma.oiSnapshot.create({ data: { timestamp: slot, ...data } });

      const strikeRows = strikesFromLegs(legs, prevStrikes);
      await prisma.strikeSnapshot.deleteMany({ where: { snapshotId: snap.id } });
      if (strikeRows.length) {
        await prisma.strikeSnapshot.createMany({
          data: strikeRows.map((r) => ({
            snapshotId: snap.id,
            strike: r.strike,
            callOi: r.callOi,
            putOi: r.putOi,
            callOiChg: r.callOiChg,
            putOiChg: r.putOiChg,
          })),
        });
      }

      prevTotals = {
        totalCallOi: computed.totalCallOi,
        totalPutOi: computed.totalPutOi,
        pcr: computed.pcr,
        niftySpot: computed.niftySpot,
        netOiFlow: computed.netOiFlow,
      };
      prevStrikes = strikeRows.map((s) => ({
        strike: s.strike,
        callOi: s.callOi,
        putOi: s.putOi,
      }));
      oiSlots++;

      if (cePrice > 0 && pePrice > 0) {
        const straddlePrice = Math.round((cePrice + pePrice) * 100) / 100;
        await prisma.straddleSnapshot.create({
          data: {
            timestamp: slot,
            symbol,
            expiry: expiryLabel,
            spot,
            strike: atm,
            cePrice,
            pePrice,
            straddlePrice,
            syntheticFuture: computeSyntheticFuture(atm, cePrice, pePrice),
            source: "kite",
          },
        });
        straddles++;
      }
    }

    if (doHourly) {
      const vix = vixByDay.get(day) ?? null;
      const dte = dteOnDate(expIso, day);
      const { fromISTParts } = await import("./market-hours");
      const anchor = new Date(
        Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 12, 0, 0)
      );
      for (const time of HOURLY_TIMES) {
        const [hh, mm] = time.split(":").map(Number);
        const tSlot = fromISTParts(hh, mm, anchor);

        const spotC = nearestCandle(spotByKey, tSlot, 5 * 60_000);
        if (!spotC?.close) continue;
        const atm = Math.round(spotC.close / step) * step;
        const ceInst = instByKey.get(`${expIso}-${atm}-CE`);
        const peInst = instByKey.get(`${expIso}-${atm}-PE`);
        if (!ceInst || !peInst) continue;
        const ce = nearestCandle(optCandles.get(ceInst.instrument_token) || new Map(), tSlot, 5 * 60_000);
        const pe = nearestCandle(optCandles.get(peInst.instrument_token) || new Map(), tSlot, 5 * 60_000);
        if (!ce?.close || !pe?.close) continue;
        const premium = Math.round((ce.close + pe.close) * 100) / 100;
        const futures = computeSyntheticFuture(atm, ce.close, pe.close);
        const timeKey = `${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}`;
        const datetime = `${day} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
        hourlyLines.push(
          [
            symbol,
            day,
            datetime,
            dte,
            time,
            timeKey,
            premium,
            spotC.close,
            futures,
            atm,
            vix ?? "",
            `t${timeKey}_d${dte}`,
            "kite",
          ].join(",")
        );
      }
    }
  }

  let hourlyRows = 0;
  if (doHourly && hourlyLines.length) {
    hourlyRows = appendHourlyCsv(hourlyLines);
  }

  const front = dayExpiry.values().next().value || expiriesIso[0];
  const expiryLabel = formatExpiryLabel(
    new Date(Number(front.slice(0, 4)), Number(front.slice(5, 7)) - 1, Number(front.slice(8, 10)))
  );

  return {
    from,
    to,
    symbol,
    expiry: expiryLabel,
    oiSlots,
    straddles,
    hourlyRows,
    optionTokens: neededTokens.size,
    skippedDays,
    message: oiSlots
      ? `Backfilled ${symbol}: ${oiSlots} OI slots + ${straddles} straddles from Zerodha`
      : "No slots written — listed option contracts may not cover this date range (expired weeklies are dropped from Kite instruments)",
  };
}

function emptyResult(
  opts: { from?: string; to?: string },
  message: string
): BackfillResult {
  return {
    from: opts.from || "",
    to: opts.to || "",
    symbol: "",
    expiry: "",
    oiSlots: 0,
    straddles: 0,
    hourlyRows: 0,
    optionTokens: 0,
    skippedDays: [],
    message,
  };
}

function appendHourlyCsv(lines: string[]): number {
  const csvPath = path.resolve(process.cwd(), "data/straddle_hourly_2y.csv");
  if (!fs.existsSync(csvPath)) {
    const header =
      "symbol,date,datetime,dte,time,time_key,premium,spot,futures,strike,vix,tag,source\n";
    fs.writeFileSync(csvPath, header + lines.join("\n") + "\n");
    return lines.length;
  }

  const existing = fs.readFileSync(csvPath, "utf-8");
  const existingKeys = new Set(
    existing
      .split(/\r?\n/)
      .slice(1)
      .filter(Boolean)
      .map((l) => {
        const c = l.split(",");
        return `${c[0]}|${c[1]}|${c[4]}|${c[3]}`; // symbol|date|time|dte
      })
  );

  const fresh = lines.filter((l) => {
    const c = l.split(",");
    return !existingKeys.has(`${c[0]}|${c[1]}|${c[4]}|${c[3]}`);
  });
  if (!fresh.length) return 0;
  fs.appendFileSync(csvPath, fresh.join("\n") + "\n");
  return fresh.length;
}
