import type { BarFeatures, SnapInput, StraddlePoint, StrikeFeat } from "./types";

const ROLL = 20;

function mean(xs: number[]): number {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function std(xs: number[], m: number): number {
  if (xs.length < 2) return 0;
  const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(v);
}

function zScore(x: number, m: number, s: number): number | null {
  if (s < 1e-9) return null;
  return (x - m) / s;
}

function walls(strikes: StrikeFeat[] | undefined): {
  callWall: number | null;
  putWall: number | null;
  callWallOi: number;
  putWallOi: number;
} {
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

function nearestStraddle(
  ts: string,
  points: StraddlePoint[],
  tolMs = 4 * 60_000
): StraddlePoint | null {
  const t = new Date(ts).getTime();
  let best: StraddlePoint | null = null;
  let bestDiff = tolMs + 1;
  for (const p of points) {
    const d = Math.abs(new Date(p.timestamp).getTime() - t);
    if (d < bestDiff) {
      bestDiff = d;
      best = p;
    }
  }
  return bestDiff <= tolMs ? best : null;
}

/** Feature Engine — derived metrics + rolling stats per bar. */
export function buildFeatures(
  snaps: SnapInput[],
  straddles: StraddlePoint[] = [],
  strikeStep = 50
): BarFeatures[] {
  const out: BarFeatures[] = [];
  let prevStraddle: number | null = null;

  for (let i = 0; i < snaps.length; i++) {
    const s = snaps[i];
    const w = walls(s.strikes);
    const atm = s.atmStrike ?? Math.round(s.niftySpot / strikeStep) * strikeStep;
    const st = nearestStraddle(s.timestamp, straddles);
    const straddlePrice = st?.straddlePrice ?? null;
    let straddleChg: number | null = null;
    let straddleChgPct: number | null = null;
    if (straddlePrice != null && prevStraddle != null) {
      straddleChg = straddlePrice - prevStraddle;
      straddleChgPct = prevStraddle ? (straddleChg / prevStraddle) * 100 : null;
    }
    if (straddlePrice != null) prevStraddle = straddlePrice;

    const window = out.slice(Math.max(0, i - ROLL), i);
    const nets = window.map((b) => b.netOiFlow);
    const pcrs = window.map((b) => b.pcr);
    const moves = window.map((b) => b.spotMove);
    const rollNetMean = mean(nets);
    const rollNetStd = std(nets, rollNetMean);
    const rollPcrMean = mean(pcrs);
    const rollPcrStd = std(pcrs, rollPcrMean);
    const rollSpotMoveMean = mean(moves);
    const rollSpotMoveStd = std(moves, rollSpotMoveMean);

    const netOiFlow = s.netOiFlow;
    const pcr = s.pcr;
    const spotMove = s.spotMove ?? 0;

    out.push({
      timestamp: typeof s.timestamp === "string" ? s.timestamp : new Date(s.timestamp).toISOString(),
      spot: s.niftySpot,
      atm,
      callOiChange: s.callOiChange,
      putOiChange: s.putOiChange,
      netOiFlow,
      pcr,
      pcrChange: s.pcrChange ?? 0,
      spotMove,
      spotMovePct: s.spotMovePct ?? 0,
      marketBias: s.marketBias,
      callWall: w.callWall,
      putWall: w.putWall,
      callWallOi: w.callWallOi,
      putWallOi: w.putWallOi,
      distToCallWall: w.callWall != null ? s.niftySpot - w.callWall : null,
      distToPutWall: w.putWall != null ? s.niftySpot - w.putWall : null,
      straddlePrice,
      straddleChg,
      straddleChgPct,
      rollNetMean,
      rollNetStd,
      rollPcrMean,
      rollPcrStd,
      rollSpotMoveMean,
      rollSpotMoveStd,
      netZ: window.length >= 8 ? zScore(netOiFlow, rollNetMean, rollNetStd) : null,
      pcrZ: window.length >= 8 ? zScore(pcr, rollPcrMean, rollPcrStd) : null,
      spotMoveZ: window.length >= 8 ? zScore(spotMove, rollSpotMoveMean, rollSpotMoveStd) : null,
      idx: i,
    });
  }

  return out;
}
