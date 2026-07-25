import { NextRequest, NextResponse } from "next/server";
import { parseTradesCsv } from "@/lib/trades/parse";
import { bookSummary, saveTradesBook } from "@/lib/trades/store";
import { analyzeBook } from "@/lib/trades/analytics";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "";
    let text = "";
    let fileName = "trades.csv";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!file || !(file instanceof File)) {
        return NextResponse.json({ error: "Missing file field" }, { status: 400 });
      }
      fileName = file.name || fileName;
      text = await file.text();
    } else {
      const body = (await req.json()) as { csv?: string; fileName?: string };
      if (!body.csv) {
        return NextResponse.json({ error: "Provide multipart file or JSON { csv }" }, { status: 400 });
      }
      text = body.csv;
      fileName = body.fileName || fileName;
    }

    const book = parseTradesCsv(text, fileName);
    if (!book.sessions.length) {
      return NextResponse.json({ error: "No trade sessions found in CSV" }, { status: 400 });
    }
    saveTradesBook(book);
    const analytics = analyzeBook(book);

    return NextResponse.json({
      ok: true,
      summary: bookSummary(book),
      analytics: {
        totalPnl: analytics.totalPnl,
        winRate: analytics.winRate,
        profitFactor: analytics.profitFactor,
        maxDrawdown: analytics.maxDrawdown,
        expectancy: analytics.expectancy,
        bestDays: analytics.bestDays.slice(0, 5),
        worstDays: analytics.worstDays.slice(0, 5),
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Upload failed" },
      { status: 400 }
    );
  }
}
