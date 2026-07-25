import fs from "fs";
import { getFirstockConfig } from "../src/lib/env";

const API = "https://api.firstock.in/V1";

async function post(endpoint: string, body: Record<string, unknown>) {
  const res = await fetch(`${API}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function main() {
  const cfg = getFirstockConfig();
  const session = JSON.parse(fs.readFileSync(cfg.sessionPath, "utf-8"));
  const jKey = session[cfg.userId]?.jKey;
  const auth = { userId: cfg.userId, jKey };

  const quote = await post("getQuote", {
    ...auth,
    exchange: "NFO",
    tradingSymbol: "NIFTY14JUL26C24000",
  });
  console.log(JSON.stringify({ getQuote: quote }, null, 2));
}

main().catch(console.error);
