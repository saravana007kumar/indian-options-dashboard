/** End-of-day summary from OI snapshots, walls, PCR, candle, and ATM straddle. */

export type EodSnap = {
  timestamp: string;
  niftySpot: number;
  totalCallOi: number;
  totalPutOi: number;
  callOiChange: number;
  putOiChange: number;
  netOiFlow: number;
  pcr: number;
  marketBias: string;
  strikes?: Array<{
    strike: number;
    callOi: number;
    putOi: number;
  }>;
};

export type EodStraddle = {
  timestamp: string;
  straddlePrice: number;
  cePrice: number;
  pePrice: number;
  strike: number;
};

export type EodSummary = {
  date: string;
  candle: {
    open: number;
    high: number;
    low: number;
    close: number;
    change: number;
    changePct: number;
    color: "green" | "red" | "doji";
    range: number;
  };
  oi: {
    callStart: number;
    callEnd: number;
    putStart: number;
    putEnd: number;
    callChg: number;
    putChg: number;
    netDay: number;
    bias: string;
  };
  pcr: {
    open: number;
    close: number;
    change: number;
    trend: "rising" | "falling" | "flat";
  };
  walls: {
    callWall: number | null;
    putWall: number | null;
    callWallOi: number;
    putWallOi: number;
    spotVsCall: number | null;
    spotVsPut: number | null;
  };
  straddle: {
    open: number | null;
    close: number | null;
    change: number | null;
    changePct: number | null;
    strike: number | null;
  };
  reasons: string[];
  verdict: string;
  direction: "up" | "down" | "flat";
};

function compact(n: number): string {
  const a = Math.abs(n);
  const s = n < 0 ? "-" : n > 0 ? "+" : "";
  if (a >= 1e7) return `${s}${(a / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${s}${(a / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}k`;
  return `${s}${Math.round(a)}`;
}

function wallsFrom(
  strikes: EodSnap["strikes"]
): { callWall: number | null; putWall: number | null; callWallOi: number; putWallOi: number } {
  if (!strikes?.length) {
    return { callWall: null, putWall: null, callWallOi: 0, putWallOi: 0 };
  }
  let callWall = strikes[0].strike;
  let putWall = strikes[0].strike;
  let callWallOi = strikes[0].callOi;
  let putWallOi = strikes[0].putOi;
  for (const s of strikes) {
    if (s.callOi > callWallOi) {
      callWallOi = s.callOi;
      callWall = s.strike;
    }
    if (s.putOi > putWallOi) {
      putWallOi = s.putOi;
      putWall = s.strike;
    }
  }
  return { callWall, putWall, callWallOi, putWallOi };
}

export function buildEodSummary(
  snaps: EodSnap[],
  straddles: EodStraddle[] = [],
  dateLabel = ""
): EodSummary | null {
  if (!snaps.length) return null;
  const sorted = [...snaps].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const spots = sorted.map((s) => s.niftySpot);
  const open = first.niftySpot;
  const close = last.niftySpot;
  const high = Math.max(...spots);
  const low = Math.min(...spots);
  const change = close - open;
  const changePct = open ? (change / open) * 100 : 0;
  const color: "green" | "red" | "doji" =
    Math.abs(change) < open * 0.0003 ? "doji" : change > 0 ? "green" : "red";

  const callChg = sorted.reduce((a, s) => a + s.callOiChange, 0);
  const putChg = sorted.reduce((a, s) => a + s.putOiChange, 0);
  const netDay = putChg - callChg;

  const pcrOpen = first.pcr;
  const pcrClose = last.pcr;
  const pcrChange = pcrClose - pcrOpen;
  const pcrTrend: "rising" | "falling" | "flat" =
    Math.abs(pcrChange) < 0.02 ? "flat" : pcrChange > 0 ? "rising" : "falling";

  const w = wallsFrom(last.strikes);
  const spotVsCall = w.callWall != null ? close - w.callWall : null;
  const spotVsPut = w.putWall != null ? close - w.putWall : null;

  const straddlesSorted = [...straddles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const stOpen = straddlesSorted[0]?.straddlePrice ?? null;
  const stClose = straddlesSorted[straddlesSorted.length - 1]?.straddlePrice ?? null;
  const stChg = stOpen != null && stClose != null ? stClose - stOpen : null;
  const stChgPct = stOpen && stChg != null ? (stChg / stOpen) * 100 : null;

  const bullSnaps = sorted.filter((s) => s.marketBias === "Bullish").length;
  const bearSnaps = sorted.filter((s) => s.marketBias === "Bearish").length;
  const bias =
    bullSnaps > bearSnaps * 1.2 ? "Bullish" : bearSnaps > bullSnaps * 1.2 ? "Bearish" : "Mixed";

  const reasons: string[] = [];
  const direction: "up" | "down" | "flat" =
    color === "doji" ? "flat" : color === "green" ? "up" : "down";

  // Candle
  if (color === "green") {
    reasons.push(
      `Green day candle O ${open.toFixed(0)} → C ${close.toFixed(0)} (+${change.toFixed(0)} / ${changePct.toFixed(2)}%), range ${low.toFixed(0)}–${high.toFixed(0)}`
    );
  } else if (color === "red") {
    reasons.push(
      `Red day candle O ${open.toFixed(0)} → C ${close.toFixed(0)} (${change.toFixed(0)} / ${changePct.toFixed(2)}%), range ${low.toFixed(0)}–${high.toFixed(0)}`
    );
  } else {
    reasons.push(`Flat/doji session — spot barely changed (${change.toFixed(1)} pts)`);
  }

  // OI flow
  if (netDay > 200_000) {
    reasons.push(
      `Positive net OI flow ${compact(netDay)} (PE Δ ${compact(putChg)} vs CE Δ ${compact(callChg)}) — put writing / long put bias supported upside or cushion`
    );
  } else if (netDay < -200_000) {
    reasons.push(
      `Negative net OI flow ${compact(netDay)} (CE Δ ${compact(callChg)} vs PE Δ ${compact(putChg)}) — call writing / bearish OI pressure`
    );
  } else {
    reasons.push(
      `Muted net OI ${compact(netDay)} (CE ${compact(callChg)}, PE ${compact(putChg)}) — OI not the main driver`
    );
  }

  // PCR
  if (pcrTrend === "rising") {
    reasons.push(
      `PCR rose ${pcrOpen.toFixed(2)} → ${pcrClose.toFixed(2)} — relative put OI build (often supportive / hedging)`
    );
  } else if (pcrTrend === "falling") {
    reasons.push(
      `PCR fell ${pcrOpen.toFixed(2)} → ${pcrClose.toFixed(2)} — call OI build or put unwind (bearish tilt)`
    );
  } else {
    reasons.push(`PCR steady ~${pcrClose.toFixed(2)} — no strong PCR shift`);
  }

  // Walls
  if (w.callWall != null && spotVsCall != null) {
    if (spotVsCall > 0) {
      reasons.push(
        `Closed above CE OI wall ${w.callWall} by ${spotVsCall.toFixed(0)} pts (wall OI ${compact(w.callWallOi)}) — bulls cleared resistance OI`
      );
    } else if (spotVsCall < -50) {
      reasons.push(
        `Closed ${Math.abs(spotVsCall).toFixed(0)} pts below CE OI wall ${w.callWall} — call wall capped upside`
      );
    } else {
      reasons.push(`Spot pinned near CE OI wall ${w.callWall}`);
    }
  }
  if (w.putWall != null && spotVsPut != null) {
    if (spotVsPut < 0) {
      reasons.push(
        `Closed below PE OI wall ${w.putWall} by ${Math.abs(spotVsPut).toFixed(0)} pts — put support broken`
      );
    } else if (spotVsPut > 50) {
      reasons.push(
        `Held ${spotVsPut.toFixed(0)} pts above PE OI wall ${w.putWall} (OI ${compact(w.putWallOi)}) — put wall acted as support`
      );
    }
  }

  // Straddle
  if (stChgPct != null && stOpen != null && stClose != null) {
    if (stChgPct > 5) {
      reasons.push(
        `ATM straddle expanded ${stOpen.toFixed(0)} → ${stClose.toFixed(0)} (+${stChgPct.toFixed(1)}%) — volatility bid / directional stress`
      );
    } else if (stChgPct < -5) {
      reasons.push(
        `ATM straddle crushed ${stOpen.toFixed(0)} → ${stClose.toFixed(0)} (${stChgPct.toFixed(1)}%) — premium selling / range day`
      );
    } else {
      reasons.push(
        `ATM straddle stable ${stOpen.toFixed(0)} → ${stClose.toFixed(0)} (${stChgPct.toFixed(1)}%)`
      );
    }
  }

  // Verdict
  let verdict: string;
  if (direction === "up") {
    if (netDay > 0 || pcrTrend === "rising") {
      verdict = "Upside aligned with supportive OI/PCR (puts written or PCR rising).";
    } else if (stChgPct != null && stChgPct < -3) {
      verdict = "Upside with premium crush — short covering / squeeze more than fresh fear.";
    } else {
      verdict = "Price up; OI/PCR mixed — move may be spot-led or short-covering.";
    }
  } else if (direction === "down") {
    if (netDay < 0 || pcrTrend === "falling") {
      verdict = "Downside aligned with call writing / falling PCR.";
    } else if (w.callWall != null && spotVsCall != null && spotVsCall < 0) {
      verdict = "Rejected at/below CE OI wall — supply from call OI dominated.";
    } else {
      verdict = "Price down; check walls and straddle for vol vs OI confirmation.";
    }
  } else {
    verdict = "Range/flat day — OI walls and straddle crush likely capped expansion.";
  }

  return {
    date: dateLabel,
    candle: { open, high, low, close, change, changePct, color, range: high - low },
    oi: {
      callStart: first.totalCallOi,
      callEnd: last.totalCallOi,
      putStart: first.totalPutOi,
      putEnd: last.totalPutOi,
      callChg,
      putChg,
      netDay,
      bias,
    },
    pcr: { open: pcrOpen, close: pcrClose, change: pcrChange, trend: pcrTrend },
    walls: {
      callWall: w.callWall,
      putWall: w.putWall,
      callWallOi: w.callWallOi,
      putWallOi: w.putWallOi,
      spotVsCall,
      spotVsPut,
    },
    straddle: {
      open: stOpen,
      close: stClose,
      change: stChg,
      changePct: stChgPct,
      strike: straddlesSorted[straddlesSorted.length - 1]?.strike ?? null,
    },
    reasons,
    verdict,
    direction,
  };
}
