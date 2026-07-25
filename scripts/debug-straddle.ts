import { fetchStraddleLive } from "../src/lib/straddle";

async function main() {
  const live = await fetchStraddleLive("NIFTY", "14-Jul-2026");
  console.log(JSON.stringify(live, null, 2));
}

main().catch(console.error);
