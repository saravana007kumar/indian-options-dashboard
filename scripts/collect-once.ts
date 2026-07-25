/** CLI: run one collection cycle (for cron / Task Scheduler) */
import { collectSnapshot } from "../src/lib/collector";
import { isMarketOpen } from "../src/lib/market-hours";

async function main() {
  const force = process.argv.includes("--force");
  const demo = process.argv.includes("--demo");

  if (!force && !isMarketOpen()) {
    console.log(JSON.stringify({ status: "market_closed" }));
    return;
  }

  const result = await collectSnapshot({ forceDemo: demo });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
