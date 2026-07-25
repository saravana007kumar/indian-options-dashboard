import { NextRequest, NextResponse } from "next/server";
import { KiteClient } from "@/lib/kite";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const requestToken = url.searchParams.get("request_token");
  const status = url.searchParams.get("status");

  const origin = `${url.protocol}//${url.host}`;
  const fail = (msg: string) =>
    NextResponse.redirect(`${origin}/oi-dashboard?kite=error&msg=${encodeURIComponent(msg)}`);

  if (status === "failed" || !requestToken) {
    return fail(url.searchParams.get("message") || "login_cancelled");
  }

  const client = new KiteClient();
  const result = await client.exchangeRequestToken(requestToken);
  if (!result.ok) return fail(result.message);

  return NextResponse.redirect(`${origin}/oi-dashboard?kite=connected`);
}
