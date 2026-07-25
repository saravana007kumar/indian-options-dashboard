import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type IncomingMessage = {
  title?: string;
  body?: string;
  timestamp?: string;
  sentiment?: string;
  severity?: string;
  strike?: number | null;
  symbol?: string;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatOne(m: IncomingMessage, symbolLabel: string): string {
  const sentiment =
    m.sentiment === "positive" ? "+" : m.sentiment === "negative" ? "−" : "·";
  const time = m.timestamp
    ? new Date(m.timestamp).toLocaleTimeString("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
  const strike =
    m.strike != null && Number.isFinite(m.strike) ? ` · ${m.strike}` : "";
  const title = escapeHtml(m.title || "OI event");
  const body = escapeHtml(m.body || "");
  return (
    `<b>${escapeHtml(symbolLabel)} OI</b> ${sentiment}` +
    (time ? ` · <code>${time} IST</code>` : "") +
    `${strike}\n` +
    `<b>${title}</b>\n` +
    `${body}\n\n` +
    `<i>Educational content — not investment advice.</i>`
  );
}

export async function POST(req: NextRequest) {
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  const chatId = process.env.TELEGRAM_CHANNEL_ID || "";
  if (!token || !chatId) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID in 16-oidhashboard/.env",
      },
      { status: 503 }
    );
  }

  const payload = (await req.json()) as {
    messages?: IncomingMessage[];
    symbolLabel?: string;
  };
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  if (!messages.length) {
    return NextResponse.json(
      { ok: false, error: "No messages selected." },
      { status: 400 }
    );
  }
  if (messages.length > 20) {
    return NextResponse.json(
      { ok: false, error: "Select at most 20 messages." },
      { status: 400 }
    );
  }

  const symbolLabel = payload.symbolLabel || "NIFTY";
  const sent: number[] = [];
  const errors: string[] = [];

  for (const message of messages) {
    const text = formatOne(message, symbolLabel);
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text,
            parse_mode: "HTML",
            disable_web_page_preview: true,
          }),
          cache: "no-store",
        }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        description?: string;
        result?: { message_id?: number };
      };
      if (!json.ok) {
        errors.push(json.description || "Telegram send failed");
        break;
      }
      sent.push(json.result?.message_id || 0);
      // Gentle pacing so Telegram rate limits don't trip
      await new Promise((r) => setTimeout(r, 350));
    } catch (e) {
      errors.push(e instanceof Error ? e.message : "Network error");
      break;
    }
  }

  return NextResponse.json({
    ok: errors.length === 0,
    sent: sent.length,
    errors,
  });
}
