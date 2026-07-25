/** Forward-path outcome labels + accuracy scoring for OI-wall time travel. */

export type Behaviour =
  | "rejection"
  | "breakout"
  | "retest"
  | "fakeout"
  | "absorption"
  | "unknown";

/** Lightweight classifier mirroring the Python engine (confirmation in pts). */
export function classifyForwardOutcome(
  spots: number[],
  startIdx: number,
  strike: number,
  opts: { confirmationPts?: number; lookAhead?: number; absorptionMax?: number } = {}
): Behaviour {
  const conf = opts.confirmationPts ?? 25;
  const lookAhead = opts.lookAhead ?? 20;
  const absorptionMax = opts.absorptionMax ?? 15;

  if (startIdx < 0 || startIdx >= spots.length) return "unknown";
  const end = Math.min(spots.length - 1, startIdx + lookAhead);
  const window = spots.slice(startIdx, end + 1);
  if (window.length < 2) return "unknown";

  const entry = window[0];
  let brokeUp = false;
  let brokeDown = false;
  let breakI = 0;
  for (let i = 1; i < window.length; i++) {
    if (window[i] >= strike + conf) {
      brokeUp = true;
      breakI = i;
      break;
    }
    if (window[i] <= strike - conf) {
      brokeDown = true;
      breakI = i;
      break;
    }
  }

  const maxExc = Math.max(...window.map((x) => Math.abs(x - entry)));

  if (brokeUp || brokeDown) {
    const post = window.slice(breakI);
    if (brokeUp) {
      const returned = post.some((c) => c < strike);
      const thenBrokeHigh = post.some((c) => c > window[breakI] + conf * 0.5);
      if (returned && post.some((c) => c < strike - conf * 0.5)) return "fakeout";
      // retest: return to wall then continue up
      let touched = false;
      for (let i = breakI + 1; i < window.length; i++) {
        if (Math.abs(window[i] - strike) <= conf) touched = true;
        if (touched && window[i] >= strike + conf) return "retest";
      }
      if (returned && thenBrokeHigh) return "fakeout";
      return "breakout";
    }
    const returned = post.some((c) => c > strike);
    if (returned && post.some((c) => c > strike + conf * 0.5)) return "fakeout";
    let touched = false;
    for (let i = breakI + 1; i < window.length; i++) {
      if (Math.abs(window[i] - strike) <= conf) touched = true;
      if (touched && window[i] <= strike - conf) return "retest";
    }
    return "breakout";
  }

  if (maxExc <= absorptionMax) return "absorption";
  // approached wall but no confirm → rejection
  if (Math.abs(entry - strike) <= conf * 2 || window.some((c) => Math.abs(c - strike) <= conf)) {
    return "rejection";
  }
  return "unknown";
}

export type AccuracyTrial = {
  ts: string;
  strike: number;
  spot: number;
  predicted: string;
  predictedPct: number;
  actual: Behaviour;
  hit: boolean;
  top2Hit: boolean;
  probs: Record<string, number>;
};

export type AccuracyReport = {
  n: number;
  hits: number;
  hitRate: number;
  top2Hits: number;
  top2Rate: number;
  byBehaviour: Record<
    string,
    { predicted: number; actual: number; correct: number; precision: number; recall: number }
  >;
  trials: AccuracyTrial[];
  avgConfidenceWhenHit: number;
  avgConfidenceWhenMiss: number;
};

export function scoreTrials(trials: AccuracyTrial[]): AccuracyReport {
  const behaviours = ["rejection", "breakout", "retest", "fakeout", "absorption"];
  const byBehaviour: AccuracyReport["byBehaviour"] = {};
  for (const b of behaviours) {
    byBehaviour[b] = { predicted: 0, actual: 0, correct: 0, precision: 0, recall: 0 };
  }

  let hits = 0;
  let top2Hits = 0;
  let confHit = 0;
  let confMiss = 0;
  let nHit = 0;
  let nMiss = 0;

  for (const t of trials) {
    if (t.hit) {
      hits++;
      confHit += t.predictedPct;
      nHit++;
    } else {
      confMiss += t.predictedPct;
      nMiss++;
    }
    if (t.top2Hit) top2Hits++;

    if (byBehaviour[t.predicted]) {
      byBehaviour[t.predicted].predicted++;
      if (t.hit) byBehaviour[t.predicted].correct++;
    }
    if (byBehaviour[t.actual]) {
      byBehaviour[t.actual].actual++;
    }
  }

  for (const b of behaviours) {
    const row = byBehaviour[b];
    row.precision = row.predicted ? row.correct / row.predicted : 0;
    row.recall = row.actual
      ? trials.filter((t) => t.actual === b && t.predicted === b).length / row.actual
      : 0;
  }

  const n = trials.length;
  return {
    n,
    hits,
    hitRate: n ? hits / n : 0,
    top2Hits,
    top2Rate: n ? top2Hits / n : 0,
    byBehaviour,
    trials,
    avgConfidenceWhenHit: nHit ? confHit / nHit : 0,
    avgConfidenceWhenMiss: nMiss ? confMiss / nMiss : 0,
  };
}
