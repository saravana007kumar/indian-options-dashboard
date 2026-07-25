"use client";

import { useCallback, useEffect, useState } from "react";

type ScheduleRow = {
  id: string;
  name: string;
  description: string;
  when: string;
  hour: number;
  minute: number;
  mode?: string;
  slot?: string;
  briefMode?: string;
  action?: string;
  limit?: number;
  enabled: boolean;
  runner: string;
  nextRun: string;
};

type StatusPayload = {
  ok: boolean;
  telegram: {
    configured: boolean;
    tokenConfigured: boolean;
    tokenPreview: string;
    channel: string | null;
    cronSecretConfigured: boolean;
  };
  note: string;
  schedules: ScheduleRow[];
  serverTimeIst: string;
};

type RunResult = {
  ok: boolean;
  dryRun?: boolean;
  count?: number;
  symbols?: string[];
  preview?: string;
  messageId?: number;
  error?: string;
  scheduleId?: string | null;
  bias?: string;
  score?: number;
  action?: string;
};

type Draft = { time: string; enabled: boolean };

function formatNext(iso: string) {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!m) return iso;
  return `${m[1]} ${m[2]} IST`;
}

function toTimeInput(hour: number, minute: number) {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function stripHtml(html: string) {
  return html
    .replace(/<\/?pre>/gi, "")
    .replace(/<\/?b>/gi, "")
    .replace(/<\/?i>/gi, "")
    .replace(/<\/?code>/gi, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

export default function TelegramBotPanel() {
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const applySchedules = (schedules: ScheduleRow[]) => {
    const next: Record<string, Draft> = {};
    for (const s of schedules) {
      next[s.id] = {
        time: toTimeInput(s.hour, s.minute),
        enabled: s.enabled,
      };
    }
    setDrafts(next);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/telegram/schedules", { cache: "no-store" });
      const json = (await res.json()) as StatusPayload;
      if (!json.ok) throw new Error("Failed to load schedules");
      setStatus(json);
      applySchedules(json.schedules);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = (status?.schedules || []).some((s) => {
    const d = drafts[s.id];
    if (!d) return false;
    return d.time !== toTimeInput(s.hour, s.minute) || d.enabled !== s.enabled;
  });

  const saveTimes = async () => {
    setSaving(true);
    setSaveMsg(null);
    setError(null);
    try {
      const schedules = Object.entries(drafts).map(([id, d]) => ({
        id,
        time: d.time,
        enabled: d.enabled,
      }));
      const res = await fetch("/api/telegram/schedules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schedules }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        schedules?: ScheduleRow[];
      };
      if (!json.ok || !json.schedules) {
        throw new Error(json.error || "Save failed");
      }
      setStatus((prev) =>
        prev ? { ...prev, schedules: json.schedules! } : prev
      );
      applySchedules(json.schedules);
      setSaveMsg("Times saved. Bot reloads within a few minutes (or restart python main.py run).");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const resetTimes = async () => {
    setSaving(true);
    setSaveMsg(null);
    setError(null);
    try {
      const res = await fetch("/api/telegram/schedules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reset: true }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        schedules?: ScheduleRow[];
      };
      if (!json.ok || !json.schedules) {
        throw new Error(json.error || "Reset failed");
      }
      setStatus((prev) =>
        prev ? { ...prev, schedules: json.schedules! } : prev
      );
      applySchedules(json.schedules);
      setSaveMsg("Reset to defaults.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reset failed");
    } finally {
      setSaving(false);
    }
  };

  const runSchedule = async (id: string, dry: boolean) => {
    setBusyId(`${id}:${dry ? "dry" : "live"}`);
    setResult(null);
    setError(null);
    try {
      const res = await fetch("/api/telegram/schedules/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId: id, dry }),
      });
      const json = (await res.json()) as RunResult;
      if (!json.ok) {
        setError(json.error || "Run failed");
        setResult(json);
        return;
      }
      setResult(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Run failed");
    } finally {
      setBusyId(null);
    }
  };

  const tg = status?.telegram;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
            Telegram Bot
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-zinc-500">
            Auto-posts: Pre/Post market bias and weekly breakouts. Edit run
            times below, then Save. Keep{" "}
            <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-300">
              python main.py run
            </code>{" "}
            running.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-terminal-border bg-terminal-panel px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800"
          >
            Refresh
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void resetTimes()}
            className="rounded-lg border border-terminal-border bg-terminal-panel px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800 disabled:opacity-50"
          >
            Reset times
          </button>
          <button
            type="button"
            disabled={saving || !dirty}
            onClick={() => void saveTimes()}
            className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
          >
            {saving ? "Saving…" : dirty ? "Save times" : "Saved"}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <StatusChip
          ok={Boolean(tg?.configured)}
          label={
            tg?.configured
              ? `Channel ${tg.channel}`
              : "Telegram not configured"
          }
        />
        <StatusChip
          ok={Boolean(tg?.tokenConfigured)}
          label={
            tg?.tokenConfigured
              ? `Bot ${tg.tokenPreview}`
              : "Bot token missing"
          }
        />
        <StatusChip
          ok={Boolean(tg?.cronSecretConfigured)}
          label={
            tg?.cronSecretConfigured ? "CRON_SECRET set" : "CRON_SECRET missing"
          }
        />
        {status?.serverTimeIst && (
          <span className="rounded-lg border border-terminal-border bg-terminal-panel/50 px-2.5 py-1 font-mono text-xs text-zinc-400">
            IST {status.serverTimeIst}
          </span>
        )}
      </div>

      {loading && (
        <p className="text-sm text-zinc-500">Loading schedules…</p>
      )}
      {error && (
        <p className="rounded-lg border border-rose-900/60 bg-rose-950/40 px-3 py-2 text-sm text-rose-300">
          {error}
        </p>
      )}
      {saveMsg && (
        <p className="rounded-lg border border-emerald-900/50 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-300">
          {saveMsg}
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-terminal-border bg-terminal-panel/40">
        <div className="border-b border-terminal-border px-4 py-3">
          <h3 className="text-sm font-semibold text-zinc-200">Schedules</h3>
          <p className="mt-0.5 text-xs text-zinc-500">{status?.note}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead>
              <tr className="border-b border-terminal-border text-xs uppercase tracking-wide text-zinc-500">
                <th className="px-4 py-2.5 font-medium">Job</th>
                <th className="px-4 py-2.5 font-medium">Time (IST)</th>
                <th className="px-4 py-2.5 font-medium">Universe</th>
                <th className="px-4 py-2.5 font-medium">Next run</th>
                <th className="px-4 py-2.5 font-medium">On</th>
                <th className="px-4 py-2.5 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(status?.schedules || []).map((s) => {
                const d = drafts[s.id] || {
                  time: toTimeInput(s.hour, s.minute),
                  enabled: s.enabled,
                };
                return (
                  <tr
                    key={s.id}
                    className="border-b border-terminal-border/70 last:border-0"
                  >
                    <td className="px-4 py-3 align-top">
                      <div className="font-medium text-zinc-100">{s.name}</div>
                      <div className="mt-0.5 max-w-xs text-xs text-zinc-500">
                        {s.description}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-600">
                        Mon–Fri
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <input
                        type="time"
                        value={d.time}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [s.id]: { ...d, time: e.target.value },
                          }))
                        }
                        className="rounded-md border border-terminal-border bg-zinc-950 px-2 py-1.5 font-mono text-sm text-emerald-300 outline-none focus:border-sky-700"
                      />
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-300">
                        {s.action === "market_brief"
                          ? s.briefMode || s.slot || "brief"
                          : s.mode || "—"}
                      </span>
                      {s.limit != null && (
                        <div className="mt-1 text-xs text-zinc-500">
                          top {s.limit}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top font-mono text-xs text-zinc-300">
                      {formatNext(s.nextRun)}
                    </td>
                    <td className="px-4 py-3 align-top">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
                        <input
                          type="checkbox"
                          checked={d.enabled}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [s.id]: { ...d, enabled: e.target.checked },
                            }))
                          }
                          className="rounded border-zinc-600 bg-zinc-900"
                        />
                        {d.enabled ? (
                          <span className="text-emerald-400">On</span>
                        ) : (
                          <span className="text-zinc-500">Off</span>
                        )}
                      </label>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={Boolean(busyId)}
                          onClick={() => void runSchedule(s.id, true)}
                          className="rounded-md border border-terminal-border bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                        >
                          {busyId === `${s.id}:dry` ? "…" : "Preview"}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyId) || !tg?.configured}
                          onClick={() => void runSchedule(s.id, false)}
                          className="rounded-md bg-sky-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-600 disabled:opacity-50"
                        >
                          {busyId === `${s.id}:live` ? "…" : "Post now"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && !status?.schedules?.length && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-sm text-zinc-500"
                  >
                    No schedules configured.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {result && (
        <div className="rounded-xl border border-terminal-border bg-terminal-panel/40 p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-zinc-200">
              {result.dryRun ? "Preview" : "Posted"}
            </h3>
            {typeof result.count === "number" && (
              <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-400">
                {result.count} stocks
              </span>
            )}
            {result.bias && (
              <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs uppercase text-zinc-400">
                {result.bias}
                {result.score != null
                  ? ` ${result.score >= 0 ? "+" : ""}${result.score}`
                  : ""}
              </span>
            )}
            {result.messageId != null && (
              <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-400">
                msg #{result.messageId}
              </span>
            )}
          </div>
          {result.symbols && result.symbols.length > 0 && (
            <p className="mb-2 font-mono text-xs text-sky-300/90">
              {result.symbols.join(" · ")}
            </p>
          )}
          {result.preview && (
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-terminal-border bg-zinc-950/60 p-3 font-mono text-[12px] leading-relaxed text-zinc-300">
              {stripHtml(result.preview)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function StatusChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`rounded-lg border px-2.5 py-1 text-xs ${
        ok
          ? "border-emerald-900/50 bg-emerald-950/40 text-emerald-300"
          : "border-amber-900/50 bg-amber-950/30 text-amber-300"
      }`}
    >
      {label}
    </span>
  );
}
