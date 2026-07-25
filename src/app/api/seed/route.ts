import { NextRequest, NextResponse } from "next/server";
import { seedDemoDay } from "@/lib/collector";
import { lastFridayIST } from "@/lib/market-hours";

export async function POST(req: NextRequest) {
  try {
    const dateParam = req.nextUrl.searchParams.get("date");
    const preset = req.nextUrl.searchParams.get("preset");
    const expiry = req.nextUrl.searchParams.get("expiry") || undefined;
    const force = req.nextUrl.searchParams.get("force") !== "0";

    let date = dateParam || undefined;
    if (preset === "friday") date = lastFridayIST();

    const result = await seedDemoDay(date, expiry, {
      force,
      symbol: req.nextUrl.searchParams.get("symbol") || undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    console.error("seed error", e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Seed failed" },
      { status: 500 }
    );
  }
}
