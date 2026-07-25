const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Normalize for comparison: 14-Jul-2026 and 14JUL2026 → same key */
export function expiryKey(e: string): string {
  const m = e.match(/(\d{1,2})[-\s]?([A-Za-z]{3})[-\s]?(\d{4})/);
  if (!m) return e.replace(/[-\s]/g, "").toUpperCase();
  const mon = m[2].toUpperCase();
  return `${Number(m[1])}${mon}${m[3]}`;
}

/** Canonical display/storage format: 14-Jul-2026 */
export function canonicalExpiry(e: string): string {
  const m = e.match(/(\d{1,2})[-\s]?([A-Za-z]{3})[-\s]?(\d{4})/i);
  if (!m) return e;
  const idx = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  const mon = idx >= 0 ? MONTHS[idx] : m[2];
  return `${Number(m[1])}-${mon}-${m[3]}`;
}

/** `14-Jul-2026` → `2026-07-14` for date compares */
export function expiryToIsoDate(e: string): string | null {
  const m = e.match(/(\d{1,2})[-\s]?([A-Za-z]{3})[-\s]?(\d{4})/i);
  if (!m) return null;
  const idx = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  if (idx < 0) return null;
  const day = String(Number(m[1])).padStart(2, "0");
  const mon = String(idx + 1).padStart(2, "0");
  return `${m[3]}-${mon}-${day}`;
}

export function isoToExpiryLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d}-${MONTHS[m - 1]}-${y}`;
}

/** Weekly expiry weekday: NIFTY=Thu(4), SENSEX=Tue(2). */
export function weeklyExpiryWeekday(symbol = "NIFTY"): number {
  return symbol.toUpperCase() === "SENSEX" ? 2 : 4;
}

/**
 * True if this expiry is the monthly contract (last weekly of the month).
 * On monthly week the front weekly IS this contract — keep it then.
 */
export function isMonthlyExpiry(expiry: string, _symbol = "NIFTY"): boolean {
  const iso = expiryToIsoDate(expiry);
  if (!iso) return false;
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const nextWeek = new Date(dt);
  nextWeek.setUTCDate(dt.getUTCDate() + 7);
  return nextWeek.getUTCMonth() !== dt.getUTCMonth();
}

/** Prefer pure weeklies; if only monthly remains (monthly week), keep it. */
export function preferWeeklyExpiries(expiries: string[], symbol = "NIFTY"): string[] {
  const uniq = [...new Set(expiries.map(canonicalExpiry).filter(Boolean))];
  const weeklies = uniq.filter((e) => !isMonthlyExpiry(e, symbol));
  return weeklies.length ? weeklies : uniq;
}

/** Next weekly expiry ISO on/after session date (ignores holiday shifts). */
export function nextWeeklyExpiryIso(dateStr: string, symbol = "NIFTY"): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const wd = weeklyExpiryWeekday(symbol);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const day = dt.getUTCDay();
  const add = (wd - day + 7) % 7;
  dt.setUTCDate(dt.getUTCDate() + add);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function nextWeeklyExpiryLabel(dateStr: string, symbol = "NIFTY"): string {
  return isoToExpiryLabel(nextWeeklyExpiryIso(dateStr, symbol));
}

/**
 * Nearest expiry for a session date:
 * 1) Prefer expiries with snapshots for that date
 * 2) Among those, pick earliest expiry on/after the date (front week)
 * 3) Else closest expiry by calendar distance
 */
export function pickNearestExpiryForDate(
  dateStr: string,
  expiries: string[],
  withData?: Record<string, number>
): string {
  if (!expiries.length) return "";
  const withSnaps = withData
    ? expiries.filter((e) => (withData[e] || 0) > 0)
    : [];
  const pool = withSnaps.length ? withSnaps : expiries;

  const ranked = pool
    .map((e) => ({ e, iso: expiryToIsoDate(e) }))
    .filter((x): x is { e: string; iso: string } => !!x.iso);

  if (!ranked.length) return pool[0];

  const onOrAfter = ranked
    .filter((x) => x.iso >= dateStr)
    .sort((a, b) => a.iso.localeCompare(b.iso));
  if (onOrAfter.length) return onOrAfter[0].e;

  return ranked.sort((a, b) => b.iso.localeCompare(a.iso))[0].e;
}

/**
 * Auto weekly front expiry for a session date.
 * Prefers weekly contracts over further monthly when both exist in the pool.
 */
export function pickWeeklyExpiryForDate(
  dateStr: string,
  expiries: string[],
  symbol = "NIFTY",
  withData?: Record<string, number>
): string {
  // The front weekly contract is the monthly contract during monthly-expiry
  // week. Rank the actual available expiries by date instead of excluding all
  // monthly-labelled contracts, which could incorrectly jump to next week.
  const picked = pickNearestExpiryForDate(dateStr, expiries, withData);
  if (picked) return canonicalExpiry(picked);
  return nextWeeklyExpiryLabel(dateStr, symbol);
}

export function expiriesMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  return expiryKey(a) === expiryKey(b);
}

export function pickExpiry(requested: string | undefined, available: string[]): string {
  if (!requested) {
    return available[0] ? canonicalExpiry(available[0]) : "";
  }
  const match = available.find((e) => expiriesMatch(e, requested));
  return match ? canonicalExpiry(match) : canonicalExpiry(requested);
}

/** Years to a specific expiry label/ISO from as-of instant. */
export function yearsToExpiryLabel(asOf: Date, expiry: string): number {
  const iso =
    /^\d{4}-\d{2}-\d{2}$/.test(expiry) ? expiry : expiryToIsoDate(expiry);
  if (!iso) return 1 / (365 * 48);
  const [y, m, d] = iso.split("-").map(Number);
  const expMs = Date.UTC(y, m - 1, d, 10, 0, 0); // 15:30 IST
  const ms = expMs - asOf.getTime();
  return Math.max(ms / (365.25 * 24 * 3600 * 1000), 1 / (365 * 48));
}
