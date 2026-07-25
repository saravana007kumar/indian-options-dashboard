/** Black-Scholes helpers for reconstructing short-option MTM from spot + IV. */

function normCdf(x: number): number {
  // Abramowitz–Stegun approximation
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.3193815 +
      t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

export function bsPrice(
  spot: number,
  strike: number,
  tYears: number,
  iv: number,
  type: "CE" | "PE",
  r = 0.06
): number {
  if (spot <= 0 || strike <= 0) return 0;
  if (tYears <= 1 / (365 * 24 * 60)) {
    // Near expiry intrinsic
    return type === "CE" ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  }
  const vol = Math.max(0.05, iv);
  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(spot / strike) + (r + (vol * vol) / 2) * tYears) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  if (type === "CE") {
    return spot * normCdf(d1) - strike * Math.exp(-r * tYears) * normCdf(d2);
  }
  return strike * Math.exp(-r * tYears) * normCdf(-d2) - spot * normCdf(-d1);
}

/** Rough years-to-expiry: next weekly Thursday from as-of, floored to hours. */
export function yearsToWeeklyExpiry(asOf: Date): number {
  const ist = new Date(asOf.getTime() + 5.5 * 3600 * 1000);
  const day = ist.getUTCDay(); // 0 Sun … 4 Thu
  let add = (4 - day + 7) % 7;
  if (add === 0) {
    // Thursday: if after 15:30 IST treat as next week
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (mins >= 15 * 60 + 30) add = 7;
  }
  const expiry = new Date(ist.getTime() + add * 86400000);
  expiry.setUTCHours(10, 0, 0, 0); // ~15:30 IST
  const ms = expiry.getTime() - ist.getTime();
  return Math.max(ms / (365.25 * 24 * 3600 * 1000), 1 / (365 * 48));
}

export function parseTradeDateTime(date: string, time: string): Date | null {
  const t = time.trim();
  const m = t.match(/^(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2]);
  const s = Number(m[3]);
  const ap = m[4].toUpperCase();
  if (ap === "PM" && h !== 12) h += 12;
  if (ap === "AM" && h === 12) h = 0;
  // Build as IST wall time → UTC
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s) - 5.5 * 3600 * 1000);
}
