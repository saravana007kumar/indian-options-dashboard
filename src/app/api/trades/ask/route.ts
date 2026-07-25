import { NextRequest, NextResponse } from "next/server";
import { KiteClient } from "@/lib/kite";
import { askTrades } from "@/lib/trades/ask";
import { loadTradesBook } from "@/lib/trades/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const book = loadTradesBook();
  if (!book) {
    return NextResponse.json(
      { error: "No trades uploaded. Upload a CSV first." },
      { status: 400 }
    );
  }

  const body = (await req.json()) as { question?: string };
  const question = (body.question || "").trim();
  if (!question) {
    return NextResponse.json({ error: "question is required" }, { status: 400 });
  }

  try {
    const kite = new KiteClient();
    const result = await askTrades(book, question, kite);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Ask failed" },
      { status: 500 }
    );
  }
}
