import type { OptionLeg } from "./firstock";

export type ComputedSnapshot = {
  niftySpot: number;
  totalCallOi: number;
  totalPutOi: number;
  callOiChange: number;
  putOiChange: number;
  netOiFlow: number;
  netOiFlowPct: number | null;
  pcr: number;
  pcrChange: number | null;
  spotMove: number | null;
  spotMovePct: number | null;
  bullScore: number;
  bearScore: number;
  marketBias: "Bullish" | "Bearish" | "Neutral";
  expiry: string;
  atmStrike: number;
};

export function aggregateLegs(
  legs: OptionLeg[],
  previousTotals?: { totalCallOi: number; totalPutOi: number } | null
) {
  let totalCallOi = 0;
  let totalPutOi = 0;
  let callOiChange = 0;
  let putOiChange = 0;
  let putAddition = 0;
  let callUnwinding = 0;
  let callAddition = 0;
  let putUnwinding = 0;
  let apiHasChange = false;

  for (const leg of legs) {
    if (leg.optionType === "CE") {
      totalCallOi += leg.openInterest;
      callOiChange += leg.oiChange;
      if (leg.oiChange !== 0) apiHasChange = true;
      if (leg.oiChange > 0) callAddition += leg.oiChange;
      else callUnwinding += Math.abs(leg.oiChange);
    } else {
      totalPutOi += leg.openInterest;
      putOiChange += leg.oiChange;
      if (leg.oiChange !== 0) apiHasChange = true;
      if (leg.oiChange > 0) putAddition += leg.oiChange;
      else putUnwinding += Math.abs(leg.oiChange);
    }
  }

  // Firstock optionChainGreeks only returns absolute OI — derive interval change from previous snapshot
  if (!apiHasChange && previousTotals) {
    callOiChange = totalCallOi - previousTotals.totalCallOi;
    putOiChange = totalPutOi - previousTotals.totalPutOi;
    callAddition = callOiChange > 0 ? callOiChange : 0;
    callUnwinding = callOiChange < 0 ? Math.abs(callOiChange) : 0;
    putAddition = putOiChange > 0 ? putOiChange : 0;
    putUnwinding = putOiChange < 0 ? Math.abs(putOiChange) : 0;
  }

  const netOiFlow = putOiChange - callOiChange;
  const pcr = totalCallOi > 0 ? totalPutOi / totalCallOi : 0;

  return {
    totalCallOi,
    totalPutOi,
    callOiChange,
    putOiChange,
    netOiFlow,
    pcr,
    bullScore: Math.round(putAddition + callUnwinding),
    bearScore: Math.round(callAddition + putUnwinding),
  };
}

export function computeSnapshot(
  spot: number,
  legs: OptionLeg[],
  expiry: string,
  atmStrike: number,
  previous?: {
    pcr: number;
    niftySpot: number;
    netOiFlow: number;
    totalCallOi?: number;
    totalPutOi?: number;
  } | null
): ComputedSnapshot {
  const agg = aggregateLegs(
    legs,
    previous?.totalCallOi != null && previous?.totalPutOi != null
      ? { totalCallOi: previous.totalCallOi, totalPutOi: previous.totalPutOi }
      : null
  );
  const pcrChange = previous ? agg.pcr - previous.pcr : null;
  const spotMove = previous ? spot - previous.niftySpot : null;
  const spotMovePct =
    previous && previous.niftySpot
      ? ((spot - previous.niftySpot) / previous.niftySpot) * 100
      : null;
  const netOiFlowPct =
    previous && previous.netOiFlow !== 0
      ? ((agg.netOiFlow - previous.netOiFlow) / Math.abs(previous.netOiFlow)) * 100
      : null;

  let marketBias: "Bullish" | "Bearish" | "Neutral" = "Neutral";
  if (pcrChange != null) {
    if (agg.netOiFlow > 0 && pcrChange > 0) marketBias = "Bullish";
    else if (agg.netOiFlow < 0 && pcrChange < 0) marketBias = "Bearish";
  }

  return {
    niftySpot: spot,
    ...agg,
    netOiFlowPct,
    pcrChange,
    spotMove,
    spotMovePct,
    marketBias,
    expiry,
    atmStrike,
  };
}

export type HeatStyle = {
  backgroundColor?: string;
  color?: string;
  backdropFilter?: string;
  WebkitBackdropFilter?: string;
  border?: string;
  boxShadow?: string;
};

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

/** Frosted-glass heat cell — tinted rgba + blur + soft luminous border */
export function heatGradientStyle(value: number, maxAbs: number): HeatStyle {
  const cap = Math.max(maxAbs, 1);
  const norm = Math.max(-1, Math.min(1, value / cap));
  const t = Math.abs(norm);

  const glassBase: HeatStyle = {
    backdropFilter: "blur(10px)",
    WebkitBackdropFilter: "blur(10px)",
  };

  if (t < 0.03) {
    return {
      ...glassBase,
      backgroundColor: "rgba(255, 255, 255, 0.05)",
      border: "1px solid rgba(255, 255, 255, 0.1)",
      boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.08)",
      color: "#cbd5e1",
    };
  }

  const fill = lerp(0.1, 0.32, t);
  const borderA = lerp(0.2, 0.45, t);
  const glow = lerp(0.08, 0.22, t);

  if (norm > 0) {
    return {
      ...glassBase,
      backgroundColor: `rgba(52, 211, 153, ${fill})`,
      border: `1px solid rgba(110, 231, 183, ${borderA})`,
      boxShadow: `inset 0 1px 0 rgba(167, 243, 208, ${0.15 + t * 0.2}), 0 0 ${6 + t * 14}px rgba(16, 185, 129, ${glow})`,
      color: "#ecfdf5",
    };
  }

  return {
    ...glassBase,
    backgroundColor: `rgba(251, 113, 133, ${fill})`,
    border: `1px solid rgba(253, 164, 175, ${borderA})`,
    boxShadow: `inset 0 1px 0 rgba(254, 205, 211, ${0.15 + t * 0.2}), 0 0 ${6 + t * 14}px rgba(244, 63, 94, ${glow})`,
    color: "#fff1f2",
  };
}

export function rowMaxAbs(values: number[]): number {
  if (!values.length) return 1;
  return Math.max(...values.map((v) => Math.abs(v)), 1);
}

export function oiChangeHeatStyle(value: number, maxAbs: number): HeatStyle {
  return heatGradientStyle(value, maxAbs);
}

export function netFlowHeatStyle(value: number, maxAbs: number): HeatStyle {
  return heatGradientStyle(value, maxAbs);
}

/** @deprecated use heatGradientStyle with row max */
export function oiChangeHeatClass(value: number): string {
  return netFlowHeatClass(value);
}

export function netFlowHeatClass(value: number): string {
  if (value > 500_000) return "bg-emerald-700/90 text-white";
  if (value > 250_000) return "bg-emerald-600/70 text-white";
  if (value > 0) return "bg-emerald-500/30 text-emerald-100";
  if (value > -250_000) return "bg-red-500/30 text-red-100";
  if (value > -500_000) return "bg-red-600/70 text-white";
  return "bg-red-700/90 text-white";
}

export function pcrHeatClass(change: number | null): string {
  if (change == null)
    return "bg-white/5 backdrop-blur-md border border-white/10 text-zinc-400";
  if (change > 0)
    return "bg-emerald-400/10 backdrop-blur-md border border-emerald-400/25 text-emerald-100 shadow-[inset_0_1px_0_rgba(167,243,208,0.15)]";
  if (change < 0)
    return "bg-rose-400/10 backdrop-blur-md border border-rose-400/25 text-rose-100 shadow-[inset_0_1px_0_rgba(254,205,211,0.15)]";
  return "bg-amber-400/10 backdrop-blur-md border border-amber-400/20 text-amber-100";
}

export function biasHeatClass(bias: string): string {
  if (bias === "Bullish")
    return "bg-emerald-400/12 backdrop-blur-md border border-emerald-400/30 text-emerald-100 font-semibold shadow-[inset_0_1px_0_rgba(167,243,208,0.2)]";
  if (bias === "Bearish")
    return "bg-rose-400/12 backdrop-blur-md border border-rose-400/30 text-rose-100 font-semibold shadow-[inset_0_1px_0_rgba(254,205,211,0.2)]";
  return "bg-amber-400/10 backdrop-blur-md border border-amber-400/25 text-amber-100 shadow-[inset_0_1px_0_rgba(253,230,138,0.15)]";
}
