/** Shared Telegram Bot API helper for the OI dashboard. */

export async function sendTelegramMessage(
  text: string,
  opts?: { parseMode?: "HTML" | "Markdown" | null }
): Promise<{ ok: boolean; messageId?: number; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  const chatId = process.env.TELEGRAM_CHANNEL_ID || "";
  if (!token || !chatId) {
    return {
      ok: false,
      error: "Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID in .env",
    };
  }

  const body: Record<string, unknown> = {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
  };
  if (opts?.parseMode !== null) {
    body.parse_mode = opts?.parseMode ?? "HTML";
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const json = (await res.json()) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    };
    if (!json.ok) {
      return { ok: false, error: json.description || "Telegram send failed" };
    }
    return { ok: true, messageId: json.result?.message_id };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Telegram network error",
    };
  }
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
