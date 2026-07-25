import path from "path";
import { getCursorApiKey, isCursorConfigured } from "./env-pick";

export { isCursorConfigured, getCursorApiKey };

/**
 * One-shot Cursor agent answer using precomputed tool context (no file edits).
 * Loads @cursor/sdk via dynamic import so Next.js doesn't bundle it into webpack.
 */
export async function askWithCursorAgent(params: {
  question: string;
  context: Record<string, unknown>;
  modelId?: string;
}): Promise<{ answer: string; model: string; runId?: string }> {
  const apiKey = getCursorApiKey();
  if (!apiKey) {
    throw new Error(
      "CURSOR_API_KEY not set. Add it to .env from https://cursor.com/dashboard/integrations"
    );
  }

  const modelId = params.modelId || process.env.CURSOR_MODEL || "composer-2.5";
  const prompt = [
    "You are a Nifty options / non-directional backtest analyst inside an OI dashboard.",
    "Answer the USER QUESTION using ONLY the CONTEXT JSON below.",
    "Be specific to what they asked (e.g. if they ask peak MTM by DTE, discuss DTE buckets — do NOT dump an unrelated reversal report).",
    "Use Indian ₹ formatting. Short markdown. No file edits, no code, no tool calls.",
    "If context is missing a field needed for the answer, say what is missing clearly.",
    "",
    "USER QUESTION:",
    params.question,
    "",
    "CONTEXT JSON:",
    JSON.stringify(params.context, null, 2),
  ].join("\n");

  // Dynamic import — keep SDK out of the Next webpack graph
  const { Agent, CursorAgentError } = await import("@cursor/sdk");

  try {
    const result = await Agent.prompt(prompt, {
      apiKey,
      model: { id: modelId },
      local: {
        cwd: path.resolve(process.cwd()),
        settingSources: [],
      },
    });

    if (result.status === "error") {
      throw new Error(`Cursor agent run failed (${result.id || "no-id"})`);
    }

    const answer =
      (typeof result.result === "string" && result.result) ||
      "_Empty response from Cursor agent._";

    return {
      answer: String(answer).trim(),
      model: modelId,
      runId: result.id,
    };
  } catch (err) {
    if (err instanceof CursorAgentError) {
      throw new Error(`Cursor API: ${err.message}`);
    }
    throw err;
  }
}
