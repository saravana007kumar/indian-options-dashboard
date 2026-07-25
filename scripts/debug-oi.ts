import { FirstockClient } from "../src/lib/firstock";

async function main() {
  const c = new FirstockClient();
  const chain = await c.fetchNiftyChain(5);
  if (!chain) {
    console.log(JSON.stringify({ error: "no chain" }));
    return;
  }
  console.log(
    JSON.stringify(
      {
        spot: chain.spot,
        sample: chain.legs.slice(0, 4),
        absOiChg: chain.legs.reduce((s, l) => s + Math.abs(l.oiChange), 0),
        totalCallOi: chain.legs.filter((l) => l.optionType === "CE").reduce((s, l) => s + l.openInterest, 0),
        totalPutOi: chain.legs.filter((l) => l.optionType === "PE").reduce((s, l) => s + l.openInterest, 0),
      },
      null,
      2
    )
  );
}

main().catch(console.error);
