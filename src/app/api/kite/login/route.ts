import { NextResponse } from "next/server";
import { getKiteConfig, isKiteConfigured } from "@/lib/env";
import { KiteClient } from "@/lib/kite";

export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getKiteConfig();
  if (!isKiteConfigured(cfg)) {
    return NextResponse.json(
      {
        error: "KITE_API_KEY and KITE_API_SECRET missing in .env",
        hint: "Add credentials from https://developers.kite.trade then retry /api/kite/login",
      },
      { status: 400 }
    );
  }

  const client = new KiteClient(cfg);
  return NextResponse.redirect(client.loginUrl);
}
