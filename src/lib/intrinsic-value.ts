/** Intrinsic value for index options + below-intrinsic alerts. */

export type IntrinsicSide = "CE" | "PE";

export type IntrinsicRow = {
  strike: number;
  optionType: IntrinsicSide;
  spot: number;
  ltp: number;
  intrinsic: number;
  timeValue: number;
  discount: number;
  discountPct: number;
  belowIntrinsic: boolean;
  moneyness: "ITM" | "ATM" | "OTM";
  oi: number;
};

export type IntrinsicAlert = {
  id: string;
  strike: number;
  optionType: IntrinsicSide;
  spot: number;
  ltp: number;
  intrinsic: number;
  discount: number;
  discountPct: number;
  message: string;
};

/** Call IV = max(S−K, 0); Put IV = max(K−S, 0) */
export function intrinsicValue(spot: number, strike: number, optionType: IntrinsicSide): number {
  if (optionType === "CE") return Math.max(0, spot - strike);
  return Math.max(0, strike - spot);
}

export function moneynessOf(
  spot: number,
  strike: number,
  optionType: IntrinsicSide,
  atmStrike: number,
  strikeStep: number
): "ITM" | "ATM" | "OTM" {
  if (Math.abs(strike - atmStrike) < strikeStep * 0.25) return "ATM";
  if (optionType === "CE") return spot > strike ? "ITM" : "OTM";
  return spot < strike ? "ITM" : "OTM";
}

/**
 * Flag when LTP trades below intrinsic.
 * `epsilon` absorbs tick/rounding noise (default ₹0.05).
 */
export function isBelowIntrinsic(ltp: number, intrinsic: number, epsilon = 0.05): boolean {
  if (intrinsic <= epsilon) return false; // OTM / worthless — no IV arb
  if (ltp <= 0) return false;
  return ltp + epsilon < intrinsic;
}

export function buildIntrinsicRows(
  spot: number,
  atmStrike: number,
  strikeStep: number,
  legs: Array<{
    strike: number;
    optionType: IntrinsicSide;
    ltp: number;
    oi?: number;
  }>,
  epsilon = 0.05
): { rows: IntrinsicRow[]; alerts: IntrinsicAlert[] } {
  const rows: IntrinsicRow[] = [];
  const alerts: IntrinsicAlert[] = [];

  for (const leg of legs) {
    const intrinsic = intrinsicValue(spot, leg.strike, leg.optionType);
    const ltp = Number(leg.ltp) || 0;
    const timeValue = ltp - intrinsic;
    const discount = intrinsic - ltp;
    const discountPct = intrinsic > 0 ? (discount / intrinsic) * 100 : 0;
    const below = isBelowIntrinsic(ltp, intrinsic, epsilon);

    rows.push({
      strike: leg.strike,
      optionType: leg.optionType,
      spot,
      ltp,
      intrinsic,
      timeValue,
      discount,
      discountPct,
      belowIntrinsic: below,
      moneyness: moneynessOf(spot, leg.strike, leg.optionType, atmStrike, strikeStep),
      oi: leg.oi ?? 0,
    });

    if (below) {
      alerts.push({
        id: `${leg.optionType}-${leg.strike}`,
        strike: leg.strike,
        optionType: leg.optionType,
        spot,
        ltp,
        intrinsic,
        discount,
        discountPct,
        message: `${leg.optionType} ${leg.strike} LTP ₹${ltp.toFixed(2)} < IV ₹${intrinsic.toFixed(2)} (−₹${discount.toFixed(2)} / ${discountPct.toFixed(1)}%)`,
      });
    }
  }

  rows.sort((a, b) => a.strike - b.strike || a.optionType.localeCompare(b.optionType));
  alerts.sort((a, b) => b.discount - a.discount);

  return { rows, alerts };
}

/** Pair CE/PE into chain table rows by strike */
export type ChainStrikeRow = {
  strike: number;
  isAtm: boolean;
  ce: IntrinsicRow | null;
  pe: IntrinsicRow | null;
};

export function pairByStrike(rows: IntrinsicRow[], atmStrike: number): ChainStrikeRow[] {
  const map = new Map<number, ChainStrikeRow>();
  for (const r of rows) {
    let row = map.get(r.strike);
    if (!row) {
      row = { strike: r.strike, isAtm: r.strike === atmStrike, ce: null, pe: null };
      map.set(r.strike, row);
    }
    if (r.optionType === "CE") row.ce = r;
    else row.pe = r;
  }
  return [...map.values()].sort((a, b) => a.strike - b.strike);
}

/**
 * Keep 5 ITM + ATM + 15 OTM for one side.
 * CE: ITM = strike < spot (descending toward ATM), OTM = strike > spot
 * PE: ITM = strike > spot, OTM = strike < spot
 */
export function selectItmOtmRows(
  rows: IntrinsicRow[],
  side: IntrinsicSide,
  spot: number,
  itmCount = 5,
  otmCount = 15
): IntrinsicRow[] {
  const sideRows = rows.filter((r) => r.optionType === side);
  if (!sideRows.length) return [];

  const itm =
    side === "CE"
      ? sideRows.filter((r) => r.strike < spot).sort((a, b) => b.strike - a.strike)
      : sideRows.filter((r) => r.strike > spot).sort((a, b) => a.strike - b.strike);

  const atm = sideRows.filter((r) => Math.abs(r.strike - spot) < 1e-6 || r.moneyness === "ATM");

  const otm =
    side === "CE"
      ? sideRows.filter((r) => r.strike > spot).sort((a, b) => a.strike - b.strike)
      : sideRows.filter((r) => r.strike < spot).sort((a, b) => b.strike - a.strike);

  // Prefer moneyness ATM if present; else nearest to spot
  let atmRow = atm[0];
  if (!atmRow) {
    const sorted = [...sideRows].sort(
      (a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot)
    );
    atmRow = sorted[0];
  }

  const itmPick = itm.filter((r) => r.strike !== atmRow?.strike).slice(0, itmCount);
  const otmPick = otm.filter((r) => r.strike !== atmRow?.strike).slice(0, otmCount);

  // Display: deep ITM → ATM → OTM
  const ordered =
    side === "CE"
      ? [...itmPick].reverse().concat(atmRow ? [atmRow] : []).concat(otmPick)
      : [...otmPick].reverse().concat(atmRow ? [atmRow] : []).concat(itmPick);

  // Dedupe by strike
  const seen = new Set<number>();
  return ordered.filter((r) => {
    if (seen.has(r.strike)) return false;
    seen.add(r.strike);
    return true;
  });
}
