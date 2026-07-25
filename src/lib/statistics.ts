import type { OiSnapshot } from "@prisma/client";

export type ProbabilityRow = {
  condition: string;
  sampleSize: number;
  closeGreen?: number;
  closeRed?: number;
  move15Bull?: number;
  move15Bear?: number;
  move30Bull?: number;
  move30Bear?: number;
};

export function buildProbabilityTables(snapshots: OiSnapshot[]): ProbabilityRow[] {
  const sorted = [...snapshots].sort(
    (a, b) => a.timestamp.getTime() - b.timestamp.getTime()
  );

  const strongBull = sorted.filter((s) => s.netOiFlow > 500_000);
  const strongBear = sorted.filter((s) => s.netOiFlow < -500_000);

  const nextMove = (idx: number, steps: number) => {
    const future = sorted[idx + steps];
    if (!future) return null;
    const now = sorted[idx];
    return future.niftySpot - now.niftySpot;
  };

  function probStrongBull() {
    let closeGreen = 0;
    let m15 = 0;
    let m30 = 0;
    let n15 = 0;
    let n30 = 0;
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].netOiFlow <= 500_000) continue;
      const last = sorted[sorted.length - 1];
      if (sorted[i].niftySpot < last.niftySpot) closeGreen++;
      const mv15 = nextMove(i, 5);
      if (mv15 != null) {
        n15++;
        if (mv15 > 0) m15++;
      }
      const mv30 = nextMove(i, 10);
      if (mv30 != null) {
        n30++;
        if (mv30 > 0) m30++;
      }
    }
    const n = strongBull.length || 1;
    return {
      condition: "Net OI Flow > +500k",
      sampleSize: strongBull.length,
      closeGreen: roundPct(closeGreen, n),
      move15Bull: roundPct(m15, n15),
      move30Bull: roundPct(m30, n30),
    };
  }

  function probStrongBear() {
    let closeRed = 0;
    let m15 = 0;
    let m30 = 0;
    let n15 = 0;
    let n30 = 0;
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].netOiFlow >= -500_000) continue;
      const last = sorted[sorted.length - 1];
      if (sorted[i].niftySpot > last.niftySpot) closeRed++;
      const mv15 = nextMove(i, 5);
      if (mv15 != null) {
        n15++;
        if (mv15 < 0) m15++;
      }
      const mv30 = nextMove(i, 10);
      if (mv30 != null) {
        n30++;
        if (mv30 < 0) m30++;
      }
    }
    const n = strongBear.length || 1;
    return {
      condition: "Net OI Flow < -500k",
      sampleSize: strongBear.length,
      closeRed: roundPct(closeRed, n),
      move15Bear: roundPct(m15, n15),
      move30Bear: roundPct(m30, n30),
    };
  }

  return [probStrongBull(), probStrongBear()];
}

function roundPct(num: number, den: number): number {
  if (!den) return 0;
  return Math.round((num / den) * 1000) / 10;
}

export function dayAnalytics(snapshots: OiSnapshot[]) {
  if (!snapshots.length) {
    return {
      avgNetFlow: 0,
      avgPcr: 0,
      bullish: 0,
      bearish: 0,
      neutral: 0,
      dayHighFlow: 0,
      dayLowFlow: 0,
      strongestBull: null as OiSnapshot | null,
      strongestBear: null as OiSnapshot | null,
    };
  }
  const flows = snapshots.map((s) => s.netOiFlow);
  const strongestBull = [...snapshots].sort((a, b) => b.bullScore - a.bullScore)[0];
  const strongestBear = [...snapshots].sort((a, b) => b.bearScore - a.bearScore)[0];
  return {
    avgNetFlow: Math.round(flows.reduce((a, b) => a + b, 0) / flows.length),
    avgPcr: round4(snapshots.reduce((a, s) => a + s.pcr, 0) / snapshots.length),
    bullish: snapshots.filter((s) => s.marketBias === "Bullish").length,
    bearish: snapshots.filter((s) => s.marketBias === "Bearish").length,
    neutral: snapshots.filter((s) => s.marketBias === "Neutral").length,
    dayHighFlow: Math.max(...flows),
    dayLowFlow: Math.min(...flows),
    strongestBull,
    strongestBear,
  };
}

function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}
