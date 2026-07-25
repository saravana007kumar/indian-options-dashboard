import { buildFeatures } from "./features";
import { inferEvents } from "./inference";
import type { EventMessage, SnapInput, StraddlePoint } from "./types";

export type { EventMessage, Severity, Sentiment, SnapInput, StraddlePoint } from "./types";

/**
 * Run full pipeline: Feature Engine → Event/Inference/Anomaly → messages.
 * IV / GEX / volume not available on stored OI snapshots — those rules are omitted.
 */
export function runOiIntelligence(
  snaps: SnapInput[],
  opts?: {
    straddles?: StraddlePoint[];
    strikeStep?: number;
    /** Keep only last N messages after sort (newest first) */
    limit?: number;
  }
): EventMessage[] {
  if (!snaps.length) return [];
  const strikeStep = opts?.strikeStep ?? 50;
  const features = buildFeatures(snaps, opts?.straddles ?? [], strikeStep);
  let messages = inferEvents(features, strikeStep);

  // Deduplicate same label within ~9 minutes (keep highest confidence)
  messages.sort((a, b) => {
    const t = new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    if (t !== 0) return t;
    return b.confidence - a.confidence;
  });

  const kept: EventMessage[] = [];
  const recent = new Map<string, number>();
  for (const m of messages) {
    const key = `${m.label}-${m.strike ?? ""}`;
    const t = new Date(m.timestamp).getTime();
    const prev = recent.get(key);
    if (prev != null && Math.abs(prev - t) < 9 * 60_000) continue;
    recent.set(key, t);
    kept.push(m);
  }

  const limit = opts?.limit ?? 80;
  return kept.slice(0, limit);
}
