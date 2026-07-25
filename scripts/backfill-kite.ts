/** CLI: backfill OI + straddle history from Zerodha Kite */
import { backfillKiteHistory } from "../src/lib/kite-backfill";

async function main() {
  const args = process.argv.slice(2);
  const get = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };

  const result = await backfillKiteHistory({
    from: get("--from"),
    to: get("--to"),
    replace: !args.includes("--keep"),
    hourly: !args.includes("--no-hourly"),
    strikeWindow: get("--window") ? Number(get("--window")) : 21,
    symbol: (get("--symbol") || "NIFTY").toUpperCase() === "SENSEX" ? "SENSEX" : "NIFTY",
  });

  console.log(JSON.stringify(result, null, 2));
  if (!result.oiSlots) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
