export type ChainLeg = {
  strike: number;
  optionType: "CE" | "PE";
  volume: number;
  oi: number;
  oiChange: number;
  ltp: number;
  change: number;
  tradingSymbol?: string;
  buyQty?: number;
  sellQty?: number;
};

export type StrikeFlowRow = {
  strike: number;
  callBuy: number;
  callSell: number;
  putBuy: number;
  putSell: number;
  callVol: number;
  putVol: number;
  isAtm: boolean;
};

export type FlowPayload = {
  symbol: string;
  symbolLabel: string;
  spot: number;
  expiry: string;
  atmStrike: number;
  updatedAt: string;
  callVol: number;
  putVol: number;
  callBuy: number;
  callSell: number;
  putBuy: number;
  putSell: number;
  cpRatio: number;
  callRatio: number;
  putRatio: number;
  sentiment: "Bullish" | "Bearish" | "Neutral";
  strikes: StrikeFlowRow[];
  source: "firstock" | "kite" | "demo";
};

export function splitBuySell(
  volume: number,
  priceChange: number,
  oiChange: number,
  oi = 0
): { buy: number; sell: number } {
  let vol = volume;
  if (vol <= 0) vol = Math.abs(oiChange);
  if (vol <= 0 && oi > 0) vol = Math.max(100, Math.round(oi / 500));
  if (vol <= 0) return { buy: 0, sell: 0 };

  let buyPct = 0.5;
  if (priceChange > 0) buyPct += Math.min(0.42, priceChange / 50);
  else if (priceChange < 0) buyPct -= Math.min(0.42, Math.abs(priceChange) / 50);

  if (oiChange > 0 && priceChange >= 0) buyPct += 0.08;
  if (oiChange > 0 && priceChange < 0) buyPct -= 0.08;
  if (oiChange < 0 && priceChange >= 0) buyPct += 0.05;
  if (oiChange < 0 && priceChange < 0) buyPct -= 0.05;

  buyPct = Math.max(0.08, Math.min(0.92, buyPct));
  const buy = Math.round(vol * buyPct);
  return { buy, sell: vol - buy };
}

export function legBuySell(leg: ChainLeg): { buy: number; sell: number } {
  if (leg.buyQty != null && leg.sellQty != null && (leg.buyQty > 0 || leg.sellQty > 0)) {
    return { buy: leg.buyQty, sell: leg.sellQty };
  }
  return splitBuySell(leg.volume, leg.change, leg.oiChange, leg.oi);
}

export function buildFlowFromLegs(
  symbol: string,
  symbolLabel: string,
  spot: number,
  expiry: string,
  atmStrike: number,
  legs: ChainLeg[],
  strikeWindow: number,
  source: "firstock" | "kite" | "demo",
  strikeStep = 50
): FlowPayload {
  const half = Math.floor(strikeWindow / 2);
  const minStrike = atmStrike - half * strikeStep;
  const maxStrike = atmStrike + half * strikeStep;

  const byStrike = new Map<number, StrikeFlowRow>();
  for (let s = minStrike; s <= maxStrike; s += strikeStep) {
    byStrike.set(s, {
      strike: s,
      callBuy: 0,
      callSell: 0,
      putBuy: 0,
      putSell: 0,
      callVol: 0,
      putVol: 0,
      isAtm: s === atmStrike,
    });
  }

  for (const leg of legs) {
    if (leg.strike < minStrike || leg.strike > maxStrike) continue;
    const row = byStrike.get(leg.strike);
    if (!row) continue;
    const { buy, sell } = legBuySell(leg);
    const vol = leg.volume || buy + sell;
    if (leg.optionType === "CE") {
      row.callBuy += buy;
      row.callSell += sell;
      row.callVol += vol;
    } else {
      row.putBuy += buy;
      row.putSell += sell;
      row.putVol += vol;
    }
  }

  const strikes = [...byStrike.values()].sort((a, b) => b.strike - a.strike);
  let callBuy = 0, callSell = 0, putBuy = 0, putSell = 0, callVol = 0, putVol = 0;
  for (const s of strikes) {
    callBuy += s.callBuy;
    callSell += s.callSell;
    putBuy += s.putBuy;
    putSell += s.putSell;
    callVol += s.callVol;
    putVol += s.putVol;
  }

  const cpRatio = callVol > 0 ? putVol / callVol : 0;
  const callRatio = callSell > 0 ? callBuy / callSell : callBuy > 0 ? 99 : 0;
  const putRatio = putSell > 0 ? putBuy / putSell : putBuy > 0 ? 99 : 0;

  let sentiment: "Bullish" | "Bearish" | "Neutral" = "Neutral";
  if (callRatio >= 1.2 && putRatio <= 0.9) sentiment = "Bullish";
  else if (callRatio <= 0.85 && putRatio >= 1.1) sentiment = "Bearish";
  else if (callBuy > putBuy && cpRatio < 1) sentiment = "Bullish";
  else if (putBuy > callBuy && cpRatio > 1) sentiment = "Bearish";

  return {
    symbol,
    symbolLabel,
    spot,
    expiry,
    atmStrike,
    updatedAt: new Date().toISOString(),
    callVol,
    putVol,
    callBuy,
    callSell,
    putBuy,
    putSell,
    cpRatio: Math.round(cpRatio * 100) / 100,
    callRatio: Math.round(callRatio * 100) / 100,
    putRatio: Math.round(putRatio * 100) / 100,
    sentiment,
    strikes,
    source,
  };
}

export function demoChainLegs(spot: number, atm: number, count: number, seed: number, strikeStep = 50): ChainLeg[] {
  const half = Math.floor(count / 2);
  const legs: ChainLeg[] = [];
  for (let i = -half; i <= half; i++) {
    const strike = atm + i * strikeStep;
    const dist = Math.abs(i);
    const volC = Math.round(8000 + Math.sin(seed / 1000 + i) * 4000 + (half - dist) * 1200);
    const volP = Math.round(9000 + Math.cos(seed / 1000 + i) * 4500 + (half - dist) * 1100);
    const chC = Math.round((Math.sin(seed / 500 + i) * 8 + i * 0.5) * 10) / 10;
    const chP = Math.round((Math.cos(seed / 500 + i) * 8 - i * 0.4) * 10) / 10;
    legs.push({
      strike,
      optionType: "CE",
      volume: Math.max(500, volC),
      oi: 500_000 - dist * 20000,
      oiChange: Math.round(Math.sin(seed + i) * 5000),
      ltp: Math.max(1, spot - strike + 120),
      change: chC,
    });
    legs.push({
      strike,
      optionType: "PE",
      volume: Math.max(500, volP),
      oi: 520_000 - dist * 18000,
      oiChange: Math.round(Math.cos(seed + i) * 5500),
      ltp: Math.max(1, strike - spot + 115),
      change: chP,
    });
  }
  return legs;
}
