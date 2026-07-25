import { seedDemoDay } from "../src/lib/collector";
import { lastFridayIST } from "../src/lib/market-hours";

const friday = lastFridayIST();
console.log("Seeding Friday:", friday);
seedDemoDay(friday).then((r) => {
  console.log(JSON.stringify(r, null, 2));
});
