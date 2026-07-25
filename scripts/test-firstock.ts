import { FirstockClient } from "../src/lib/firstock";
import { getFirstockConfig, isFirstockConfigured } from "../src/lib/env";

async function main() {
  const cfg = getFirstockConfig();
  const client = new FirstockClient();

  const sessionOk = await client.login(false);
  const quote = sessionOk ? await client.getQuote("NSE", "NIFTY") : null;
  const expiries = sessionOk ? await client.listExpiries() : [];
  let chainError: string | null = null;
  let chainLegs = 0;
  if (sessionOk && expiries.length) {
    const chain = await client.fetchNiftyChain(5, expiries[0]);
    if (chain) chainLegs = chain.legs.length;
    else chainError = "fetchNiftyChain returned null";
  }

  console.log(
    JSON.stringify(
      {
        configured: isFirstockConfigured(cfg),
        userId: cfg.userId,
        sessionOk,
        quote: quote
          ? {
              ltp: quote.lastTradedPrice ?? quote.ltp,
              keys: Object.keys(quote).slice(0, 8),
            }
          : null,
        expiriesCount: expiries.length,
        chainLegs,
        chainError,
        connected: Boolean(quote && chainLegs > 0),
        note:
          chainLegs === 0 && sessionOk
            ? "Session works for expiries but quote/chain failed — token may be stale"
            : undefined,
      },
      null,
      2
    )
  );
}

main().catch((e) => {
  console.error(JSON.stringify({ connected: false, error: String(e) }));
  process.exit(1);
});
