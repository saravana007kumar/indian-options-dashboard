"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type StatusPayload = {
  kite?: {
    configured?: boolean;
    connected: boolean;
    loginUrl: string;
  };
  cursor?: {
    configured?: boolean;
  };
  book?: {
    fileName: string;
    uploadedAt: string;
    sessions: number;
    tradingDays: number;
    startDate: string;
    endDate: string;
    totalPnl: number;
    wins: number;
    losses: number;
    winRate: number;
    note: string;
  } | null;
  suggested?: string[];
};

type ChatMsg = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  intent?: string;
};

function formatInr(n: number) {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return sign + "₹" + abs.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

/** Lightweight markdown-ish renderer for assistant answers */
function AnswerBody({ text }: { text: string }) {
  const blocks = text.split("\n");
  return (
    <div className="space-y-1 font-mono text-[13px] leading-relaxed text-zinc-200">
      {blocks.map((line, i) => {
        if (line.startsWith("## ")) {
          return (
            <div key={i} className="pt-2 text-sm font-semibold text-emerald-300">
              {line.slice(3)}
            </div>
          );
        }
        if (line.startsWith("### ")) {
          return (
            <div key={i} className="pt-2 text-sm font-semibold text-sky-300">
              {line.slice(4)}
            </div>
          );
        }
        if (line.startsWith("#### ")) {
          return (
            <div key={i} className="pt-1 text-xs font-semibold text-zinc-300">
              {line.slice(5)}
            </div>
          );
        }
        if (line.startsWith("- ")) {
          return (
            <div key={i} className="pl-2 text-zinc-300">
              <span className="text-zinc-600">•</span>{" "}
              <InlineMd text={line.slice(2)} />
            </div>
          );
        }
        if (!line.trim()) return <div key={i} className="h-1" />;
        return (
          <div key={i} className="text-zinc-300">
            <InlineMd text={line} />
          </div>
        );
      })}
    </div>
  );
}

function InlineMd({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|_[^_]+_)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith("**") && p.endsWith("**")) {
          return (
            <strong key={i} className="font-semibold text-zinc-100">
              {p.slice(2, -2)}
            </strong>
          );
        }
        if (p.startsWith("_") && p.endsWith("_")) {
          return (
            <em key={i} className="text-zinc-500">
              {p.slice(1, -1)}
            </em>
          );
        }
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

export default function TradesTerminal() {
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [uploading, setUploading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      id: "welcome",
      role: "system",
      text: "Upload a backtest trades CSV, then ask anything. Date questions dig Nifty + India VIX from Zerodha.",
    },
  ]);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/trades/status", { cache: "no-store" });
      const json = (await res.json()) as StatusPayload;
      setStatus(json);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

  async function onUpload(file: File) {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/trades/upload", { method: "POST", body: form });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Upload failed");
      await refresh();
      setMessages((m) => [
        ...m,
        {
          id: `up_${Date.now()}`,
          role: "assistant",
          text: [
            `Loaded **${json.summary.fileName}**`,
            `- ${json.summary.sessions} sessions · ${json.summary.tradingDays} days`,
            `- ${json.summary.startDate} → ${json.summary.endDate}`,
            `- Net P/L **${formatInr(json.summary.totalPnl)}** · WR ${json.summary.winRate.toFixed(1)}%`,
            json.summary.note ? `_${json.summary.note}_` : "",
            "",
            "Ask a question below, or click a suggestion.",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function ask(q: string) {
    const trimmed = q.trim();
    if (!trimmed || asking) return;
    if (!status?.book) {
      setError("Upload a trades CSV first.");
      return;
    }
    setAsking(true);
    setError(null);
    setQuestion("");
    setMessages((m) => [
      ...m,
      { id: `u_${Date.now()}`, role: "user", text: trimmed },
    ]);
    try {
      const res = await fetch("/api/trades/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Ask failed");
      setMessages((m) => [
        ...m,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: json.answer,
          intent: json.intent,
        },
      ]);
    } catch (e) {
      setMessages((m) => [
        ...m,
        {
          id: `e_${Date.now()}`,
          role: "assistant",
          text: e instanceof Error ? e.message : "Ask failed",
        },
      ]);
    } finally {
      setAsking(false);
    }
  }

  const book = status?.book;
  const kite = status?.kite;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
            Trades Terminal
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Upload backtest trades · ask questions · dig Zerodha Nifty / VIX history
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {kite?.connected ? (
            <span className="rounded-md border border-emerald-800/60 bg-emerald-950/40 px-2.5 py-1 font-mono text-xs text-emerald-400">
              Kite connected
            </span>
          ) : (
            <a
              href={kite?.loginUrl || "/api/kite/login"}
              className="rounded-md border border-amber-800/60 bg-amber-950/40 px-2.5 py-1 font-mono text-xs text-amber-300 hover:bg-amber-900/40"
            >
              Login Zerodha
            </a>
          )}
          {status?.cursor?.configured ? (
            <span className="rounded-md border border-sky-800/60 bg-sky-950/40 px-2.5 py-1 font-mono text-xs text-sky-300">
              Cursor API on
            </span>
          ) : (
            <span
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-500"
              title="Add CURSOR_API_KEY to .env for free-form answers"
            >
              Cursor API off
            </span>
          )}
          <label className="cursor-pointer rounded-md border border-terminal-border bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800">
            {uploading ? "Uploading…" : "Upload CSV"}
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onUpload(f);
              }}
            />
          </label>
        </div>
      </div>

      {book && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          <Metric label="File" value={book.fileName} mono={false} />
          <Metric label="Sessions" value={String(book.sessions)} />
          <Metric label="Days" value={String(book.tradingDays)} />
          <Metric label="Net P/L" value={formatInr(book.totalPnl)} accent={book.totalPnl >= 0} />
          <Metric label="Win rate" value={`${book.winRate.toFixed(1)}%`} />
          <Metric label="Range" value={`${book.startDate.slice(2)} → ${book.endDate.slice(2)}`} />
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-900/50 bg-red-950/30 px-3 py-2 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="flex min-h-[520px] flex-col overflow-hidden rounded-lg border border-terminal-border bg-[#0c0e12]">
        <div className="flex items-center justify-between border-b border-terminal-border px-3 py-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
            ask · trades · kite dig
          </span>
          <span className="font-mono text-[11px] text-zinc-600">
            {asking ? "digging…" : "ready"}
          </span>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
          {messages.map((m) => (
            <div
              key={m.id}
              className={
                m.role === "user"
                  ? "ml-8 rounded-md border border-sky-900/40 bg-sky-950/20 px-3 py-2"
                  : m.role === "system"
                    ? "rounded-md border border-terminal-border/60 bg-zinc-900/40 px-3 py-2 text-zinc-500"
                    : "mr-4 rounded-md border border-terminal-border bg-zinc-900/50 px-3 py-2"
              }
            >
              <div className="mb-1 font-mono text-[10px] uppercase tracking-wide text-zinc-600">
                {m.role === "user" ? "you" : m.role === "system" ? "terminal" : "analyst"}
                {m.intent ? ` · ${m.intent}` : ""}
              </div>
              {m.role === "assistant" ? (
                <AnswerBody text={m.text} />
              ) : (
                <div className="font-mono text-[13px] text-zinc-300">{m.text}</div>
              )}
            </div>
          ))}
          {asking && (
            <div className="font-mono text-xs text-zinc-500">
              Working… (reversal digs rebuild MTM from Zerodha history and can take 1–2 min)
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {status?.suggested && book && (
          <div className="flex flex-wrap gap-1.5 border-t border-terminal-border px-3 py-2">
            {status.suggested.map((s) => (
              <button
                key={s}
                type="button"
                disabled={asking}
                onClick={() => void ask(s)}
                className="rounded border border-terminal-border bg-zinc-900/80 px-2 py-1 font-mono text-[11px] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200 disabled:opacity-40"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        <form
          className="flex gap-2 border-t border-terminal-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              book
                ? "Ask anything — e.g. What happened on 2024-06-04?"
                : "Upload a CSV first…"
            }
            disabled={!book || asking}
            className="flex-1 rounded-md border border-terminal-border bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!book || asking || !question.trim()}
            className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-600 disabled:opacity-40"
          >
            Ask
          </button>
        </form>
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  accent,
  mono = true,
}: {
  label: string;
  value: string;
  accent?: boolean;
  mono?: boolean;
}) {
  return (
    <div className="rounded-md border border-terminal-border bg-terminal-panel/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div
        className={`mt-0.5 truncate text-sm ${mono ? "font-mono" : ""} ${
          accent === true
            ? "text-emerald-400"
            : accent === false
              ? "text-red-400"
              : "text-zinc-200"
        }`}
        title={value}
      >
        {value}
      </div>
    </div>
  );
}
