import type { OiSnapshot, StrikeSnapshot } from "@prisma/client";

export type StrikeFilter =
  | "all"
  | "atm"
  | "1otm"
  | "2otm"
  | "3otm"
  | "4otm"
  | "5otm"
  | "1itm"
  | "2itm"
  | "3itm"
  | "4itm"
  | "5itm";

export const STRIKE_FILTER_OPTIONS: { id: StrikeFilter; label: string }[] = [
  { id: "all", label: "All strikes (ATM ±10)" },
  { id: "atm", label: "ATM" },
  { id: "1otm", label: "1 OTM" },
  { id: "2otm", label: "2 OTM" },
  { id: "3otm", label: "3 OTM" },
  { id: "4otm", label: "4 OTM" },
  { id: "5otm", label: "5 OTM" },
  { id: "1itm", label: "1 ITM" },
  { id: "2itm", label: "2 ITM" },
  { id: "3itm", label: "3 ITM" },
  { id: "4itm", label: "4 ITM" },
  { id: "5itm", label: "5 ITM" },
];

type StrikeRow = {
  strike: number;
  callOi: number;
  putOi: number;
  callOiChg: number;
  putOiChg: number;
};

type Agg = {
  totalCallOi: number;
  totalPutOi: number;
  callOiChange: number;
  putOiChange: number;
  netOiFlow: number;
  pcr: number;
  bullScore: number;
  bearScore: number;
};

function sumAll(rows: StrikeRow[]): Agg {
  let totalCallOi = 0;
  let totalPutOi = 0;
  let callOiChange = 0;
  let putOiChange = 0;
  let putAddition = 0;
  let callUnwinding = 0;
  let callAddition = 0;
  let putUnwinding = 0;

  for (const s of rows) {
    totalCallOi += s.callOi;
    totalPutOi += s.putOi;
    callOiChange += s.callOiChg;
    putOiChange += s.putOiChg;
    if (s.callOiChg > 0) callAddition += s.callOiChg;
    else callUnwinding += Math.abs(s.callOiChg);
    if (s.putOiChg > 0) putAddition += s.putOiChg;
    else putUnwinding += Math.abs(s.putOiChg);
  }

  const netOiFlow = putOiChange - callOiChange;
  return {
    totalCallOi,
    totalPutOi,
    callOiChange,
    putOiChange,
    netOiFlow,
    pcr: totalCallOi > 0 ? totalPutOi / totalCallOi : 0,
    bullScore: Math.round(putAddition + callUnwinding),
    bearScore: Math.round(callAddition + putUnwinding),
  };
}

/** CE from ceStrike row, PE from peStrike row (moneyness pair) */
function fromCePePair(
  map: Map<number, StrikeRow>,
  ceStrike: number,
  peStrike: number
): Agg {
  const ce = map.get(ceStrike);
  const pe = map.get(peStrike);
  const callOiChange = ce?.callOiChg ?? 0;
  const putOiChange = pe?.putOiChg ?? 0;
  const callAddition = callOiChange > 0 ? callOiChange : 0;
  const callUnwinding = callOiChange < 0 ? Math.abs(callOiChange) : 0;
  const putAddition = putOiChange > 0 ? putOiChange : 0;
  const putUnwinding = putOiChange < 0 ? Math.abs(putOiChange) : 0;
  const totalCallOi = ce?.callOi ?? 0;
  const totalPutOi = pe?.putOi ?? 0;
  const netOiFlow = putOiChange - callOiChange;

  return {
    totalCallOi,
    totalPutOi,
    callOiChange,
    putOiChange,
    netOiFlow,
    pcr: totalCallOi > 0 ? totalPutOi / totalCallOi : 0,
    bullScore: Math.round(putAddition + callUnwinding),
    bearScore: Math.round(callAddition + putUnwinding),
  };
}

export function aggregateForStrikeFilter(
  strikes: StrikeRow[],
  atmStrike: number,
  filter: StrikeFilter,
  step = 50
): Agg | null {
  if (!strikes.length && filter !== "all") return null;

  if (filter === "all") return sumAll(strikes);

  const map = new Map(strikes.map((s) => [s.strike, s]));

  if (filter === "atm") {
    return fromCePePair(map, atmStrike, atmStrike);
  }

  const otmMatch = filter.match(/^(\d)otm$/);
  if (otmMatch) {
    const n = Number(otmMatch[1]);
    return fromCePePair(map, atmStrike + n * step, atmStrike - n * step);
  }

  const itmMatch = filter.match(/^(\d)itm$/);
  if (itmMatch) {
    const n = Number(itmMatch[1]);
    return fromCePePair(map, atmStrike - n * step, atmStrike + n * step);
  }

  return sumAll(strikes);
}

export function parseStrikeFilter(raw: string | null): StrikeFilter {
  if (raw && STRIKE_FILTER_OPTIONS.some((o) => o.id === raw)) {
    return raw as StrikeFilter;
  }
  return "all";
}

type SnapWithStrikes = OiSnapshot & { strikes: StrikeSnapshot[] };

export function remapSnapshotsForStrike(
  snapshots: SnapWithStrikes[],
  filter: StrikeFilter
): { snapshots: OiSnapshot[]; strikeDataAvailable: boolean } {
  if (filter === "all") {
    return { snapshots, strikeDataAvailable: true };
  }

  const hasStrikes = snapshots.some((s) => s.strikes.length > 0);
  if (!hasStrikes) {
    return { snapshots, strikeDataAvailable: false };
  }

  const rows: StrikeRow[] = [];
  const out: OiSnapshot[] = [];
  let prev: { pcr: number; niftySpot: number; netOiFlow: number } | null = null;

  for (const snap of snapshots) {
    const strikeRows: StrikeRow[] = snap.strikes.map((s) => ({
      strike: s.strike,
      callOi: s.callOi,
      putOi: s.putOi,
      callOiChg: s.callOiChg,
      putOiChg: s.putOiChg,
    }));

    const atm = snap.atmStrike ?? strikeRows[Math.floor(strikeRows.length / 2)]?.strike ?? 0;
    const agg = aggregateForStrikeFilter(strikeRows, atm, filter);

    if (!agg) {
      out.push(snap);
      continue;
    }

    const pcrChange = prev ? agg.pcr - prev.pcr : null;
    const spotMove = prev ? snap.niftySpot - prev.niftySpot : null;
    const spotMovePct =
      prev && prev.niftySpot ? ((snap.niftySpot - prev.niftySpot) / prev.niftySpot) * 100 : null;
    const netOiFlowPct =
      prev && prev.netOiFlow !== 0
        ? ((agg.netOiFlow - prev.netOiFlow) / Math.abs(prev.netOiFlow)) * 100
        : null;

    let marketBias = "Neutral";
    if (pcrChange != null) {
      if (agg.netOiFlow > 0 && pcrChange > 0) marketBias = "Bullish";
      else if (agg.netOiFlow < 0 && pcrChange < 0) marketBias = "Bearish";
    }

    out.push({
      ...snap,
      totalCallOi: agg.totalCallOi,
      totalPutOi: agg.totalPutOi,
      callOiChange: agg.callOiChange,
      putOiChange: agg.putOiChange,
      netOiFlow: agg.netOiFlow,
      netOiFlowPct,
      pcr: agg.pcr,
      pcrChange,
      spotMove,
      spotMovePct,
      bullScore: agg.bullScore,
      bearScore: agg.bearScore,
      marketBias,
    });

    prev = { pcr: agg.pcr, niftySpot: snap.niftySpot, netOiFlow: agg.netOiFlow };
  }

  return { snapshots: out, strikeDataAvailable: true };
}

export function strikesFromLegs(
  legs: { strike: number; optionType: string; openInterest: number; oiChange: number }[],
  previousStrikes?: { strike: number; callOi: number; putOi: number }[] | null
): StrikeRow[] {
  const prevMap = new Map((previousStrikes || []).map((s) => [s.strike, s]));
  const byStrike = new Map<number, StrikeRow>();
  for (const l of legs) {
    const row = byStrike.get(l.strike) || {
      strike: l.strike,
      callOi: 0,
      putOi: 0,
      callOiChg: 0,
      putOiChg: 0,
    };
    if (l.optionType === "CE") {
      row.callOi = l.openInterest;
      row.callOiChg = l.oiChange;
    } else {
      row.putOi = l.openInterest;
      row.putOiChg = l.oiChange;
    }
    byStrike.set(l.strike, row);
  }

  // Derive strike-level OI change from previous snapshot when API change is missing
  for (const row of byStrike.values()) {
    const prev = prevMap.get(row.strike);
    if (!prev) continue;
    if (row.callOiChg === 0) row.callOiChg = row.callOi - prev.callOi;
    if (row.putOiChg === 0) row.putOiChg = row.putOi - prev.putOi;
  }

  return [...byStrike.values()];
}
