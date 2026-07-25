import { NextResponse } from "next/server";
import { KiteClient } from "@/lib/kite";
import { SUGGESTED_QUESTIONS } from "@/lib/trades/ask";
import { isCursorConfigured } from "@/lib/trades/env-pick";
import { bookSummary, loadTradesBook } from "@/lib/trades/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const kite = new KiteClient();
  const book = loadTradesBook();
  return NextResponse.json({
    kite: {
      configured: kite.configured,
      connected: kite.hasSession,
      loginUrl: "/api/kite/login",
    },
    cursor: {
      configured: isCursorConfigured(),
    },
    book: book ? bookSummary(book) : null,
    suggested: SUGGESTED_QUESTIONS,
  });
}
