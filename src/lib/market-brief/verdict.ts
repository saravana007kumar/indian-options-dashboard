import type { EodSummary } from "@/lib/eod-summary";
import type { AdrQuote } from "@/lib/market-brief/adrs";
import type { FiiDiiRow } from "@/lib/market-brief/fii-dii";
import type { ImportantLevels } from "@/lib/market-brief/levels";
import type { MacroQuote } from "@/lib/market-brief/macros";

export type Bias = "bullish" | "bearish" | "neutral";

type OiLike = {
  spot: number | null;
  pcr: number | null;
  callWall: number | null;
  putWall: number | null;
};

type StraddleLike = {
  straddle: number | null;
  vix: number | null;
  vixChangePct: number | null;
};

export type BiasReason = {
  factor: string;
  detail: string;
  lean: Bias;
  weight: number;
};

export type MarketBiasVerdict = {
  bias: Bias;
  score: number;
  label: string;
  emoji: string;
  summary: string;
  reasons: BiasReason[];
  confidence: "low" | "medium" | "high";
};

function leanFromScore(score: number): Bias {
  if (score >= 2) return "bullish";
  if (score <= -2) return "bearish";
  return "neutral";
}

function conf(absScore: number, reasonCount: number): "low" | "medium" | "high" {
  if (absScore >= 5 && reasonCount >= 4) return "high";
  if (absScore >= 3 || reasonCount >= 3) return "medium";
  return "low";
}

export function buildMarketBias(input: {
  mode: "pre" | "post";
  fiiDii: FiiDiiRow | null;
  macros: MacroQuote[];
  oi: OiLike;
  levels: ImportantLevels;
  straddleVix: StraddleLike;
  adrs: {
    quotes: AdrQuote[];
    avgChangePct: number | null;
    up: number;
    down: number;
  };
  eod: EodSummary | null;
}): MarketBiasVerdict {
  const reasons: BiasReason[] = [];
  let score = 0;

  const fii = input.fiiDii;
  if (fii?.fiiNet != null) {
    if (fii.fiiNet >= 1000) {
      score += 2;
      reasons.push({
        factor: "FII",
        detail: `FII net bought ₹${Math.round(fii.fiiNet).toLocaleString("en-IN")} Cr`,
        lean: "bullish",
        weight: 2,
      });
    } else if (fii.fiiNet <= -1000) {
      score -= 2;
      reasons.push({
        factor: "FII",
        detail: `FII net sold ₹${Math.abs(Math.round(fii.fiiNet)).toLocaleString("en-IN")} Cr`,
        lean: "bearish",
        weight: 2,
      });
    } else if (Math.abs(fii.fiiNet) >= 300) {
      const lean: Bias = fii.fiiNet > 0 ? "bullish" : "bearish";
      score += fii.fiiNet > 0 ? 1 : -1;
      reasons.push({
        factor: "FII",
        detail: `FII mild ${fii.fiiNet > 0 ? "buy" : "sell"} ₹${Math.round(fii.fiiNet).toLocaleString("en-IN")} Cr`,
        lean,
        weight: 1,
      });
    }
  }

  if (fii?.diiNet != null) {
    if (fii.diiNet >= 1000) {
      score += 1;
      reasons.push({
        factor: "DII",
        detail: `DII net bought ₹${Math.round(fii.diiNet).toLocaleString("en-IN")} Cr`,
        lean: "bullish",
        weight: 1,
      });
    } else if (fii.diiNet <= -1000) {
      score -= 1;
      reasons.push({
        factor: "DII",
        detail: `DII net sold ₹${Math.abs(Math.round(fii.diiNet)).toLocaleString("en-IN")} Cr`,
        lean: "bearish",
        weight: 1,
      });
    }
  }

  const vix = input.macros.find((m) => m.id === "vix");
  const vixChg = input.straddleVix.vixChangePct ?? vix?.changePct;
  if (vixChg != null) {
    if (vixChg <= -3) {
      score += 2;
      reasons.push({
        factor: "VIX",
        detail: `India VIX easing ${vixChg.toFixed(1)}% — risk-on cue`,
        lean: "bullish",
        weight: 2,
      });
    } else if (vixChg >= 3) {
      score -= 2;
      reasons.push({
        factor: "VIX",
        detail: `India VIX up ${vixChg.toFixed(1)}% — caution / risk-off`,
        lean: "bearish",
        weight: 2,
      });
    } else if (Math.abs(vixChg) >= 1.5) {
      score += vixChg < 0 ? 1 : -1;
      reasons.push({
        factor: "VIX",
        detail: `VIX ${vixChg >= 0 ? "+" : ""}${vixChg.toFixed(1)}%`,
        lean: vixChg < 0 ? "bullish" : "bearish",
        weight: 1,
      });
    }
  }

  const pcr = input.oi.pcr;
  if (pcr != null) {
    if (pcr >= 1.15) {
      score += 1;
      reasons.push({
        factor: "PCR",
        detail: `PCR ${pcr.toFixed(2)} elevated — put writing / support bias`,
        lean: "bullish",
        weight: 1,
      });
    } else if (pcr <= 0.7) {
      score -= 1;
      reasons.push({
        factor: "PCR",
        detail: `PCR ${pcr.toFixed(2)} low — call-heavy / caution`,
        lean: "bearish",
        weight: 1,
      });
    }
  }

  const spot = input.oi.spot;
  const callWall = input.oi.callWall ?? input.levels.callWall;
  const putWall = input.oi.putWall ?? input.levels.putWall;
  if (spot != null && callWall != null && spot > callWall + 20) {
    score += 1;
    reasons.push({
      factor: "OI wall",
      detail: `Spot above CE wall ${callWall} — bulls cleared resistance OI`,
      lean: "bullish",
      weight: 1,
    });
  } else if (spot != null && putWall != null && spot < putWall - 20) {
    score -= 1;
    reasons.push({
      factor: "OI wall",
      detail: `Spot below PE wall ${putWall} — put support broken`,
      lean: "bearish",
      weight: 1,
    });
  } else if (spot != null && putWall != null && callWall != null) {
    reasons.push({
      factor: "OI wall",
      detail: `Range PE ${putWall} → CE ${callWall} (spot ${spot.toFixed(0)})`,
      lean: "neutral",
      weight: 0,
    });
  }

  const usdinr = input.macros.find((m) => m.id === "usdinr");
  if (usdinr?.changePct != null && Math.abs(usdinr.changePct) >= 0.25) {
    if (usdinr.changePct >= 0.25) {
      score -= 1;
      reasons.push({
        factor: "USDINR",
        detail: `USDINR +${usdinr.changePct.toFixed(2)}% (INR weaker)`,
        lean: "bearish",
        weight: 1,
      });
    } else {
      score += 1;
      reasons.push({
        factor: "USDINR",
        detail: `USDINR ${usdinr.changePct.toFixed(2)}% (INR firmer)`,
        lean: "bullish",
        weight: 1,
      });
    }
  }

  const adrAvg = input.adrs.avgChangePct;
  if (adrAvg != null) {
    if (adrAvg >= 0.8) {
      score += 2;
      reasons.push({
        factor: "ADRs",
        detail: `India ADR basket +${adrAvg.toFixed(2)}% — overnight positive`,
        lean: "bullish",
        weight: 2,
      });
    } else if (adrAvg <= -0.8) {
      score -= 2;
      reasons.push({
        factor: "ADRs",
        detail: `India ADR basket ${adrAvg.toFixed(2)}% — overnight pressure`,
        lean: "bearish",
        weight: 2,
      });
    } else if (Math.abs(adrAvg) >= 0.3) {
      score += adrAvg > 0 ? 1 : -1;
      reasons.push({
        factor: "ADRs",
        detail: `ADRs ${adrAvg >= 0 ? "+" : ""}${adrAvg.toFixed(2)}% (${input.adrs.up}↑ ${input.adrs.down}↓)`,
        lean: adrAvg > 0 ? "bullish" : "bearish",
        weight: 1,
      });
    }
  }

  if (input.eod) {
    if (input.eod.direction === "up") {
      score += 1;
      reasons.push({
        factor: "Session",
        detail: input.eod.verdict,
        lean: "bullish",
        weight: 1,
      });
    } else if (input.eod.direction === "down") {
      score -= 1;
      reasons.push({
        factor: "Session",
        detail: input.eod.verdict,
        lean: "bearish",
        weight: 1,
      });
    }
  }

  const nifty = input.macros.find((m) => m.id === "nifty");
  if (nifty?.changePct != null && Math.abs(nifty.changePct) >= 0.4) {
    const lean: Bias = nifty.changePct > 0 ? "bullish" : "bearish";
    score += nifty.changePct > 0 ? 1 : -1;
    reasons.push({
      factor: "Nifty",
      detail: `Nifty ${nifty.changePct >= 0 ? "+" : ""}${nifty.changePct.toFixed(2)}% on ref session`,
      lean,
      weight: 1,
    });
  }

  // Keep top weighted reasons first, neutrals last
  reasons.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight) || a.factor.localeCompare(b.factor));

  const bias = leanFromScore(score);
  const active = reasons.filter((r) => r.weight !== 0);
  const confidence = conf(Math.abs(score), active.length);

  const label =
    bias === "bullish" ? "BULLISH" : bias === "bearish" ? "BEARISH" : "NEUTRAL";
  const emoji = bias === "bullish" ? "🟢" : bias === "bearish" ? "🔴" : "⚪";

  const modeLabel = input.mode === "pre" ? "Pre-market" : "Post-market";
  let summary: string;
  if (bias === "bullish") {
    summary = `${modeLabel} lean is bullish — buyers have the edge on net factors.`;
  } else if (bias === "bearish") {
    summary = `${modeLabel} lean is bearish — pressure factors outweigh support.`;
  } else {
    summary = `${modeLabel} lean is neutral — mixed cues, wait for confirmation.`;
  }

  return {
    bias,
    score,
    label,
    emoji,
    summary,
    reasons: reasons.slice(0, 8),
    confidence,
  };
}
