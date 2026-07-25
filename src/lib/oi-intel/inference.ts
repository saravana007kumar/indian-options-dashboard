import type {
  BarFeatures,
  EventMessage,
  InferenceLabel,
  Sentiment,
  Severity,
} from "./types";

function compact(n: number): string {
  const a = Math.abs(n);
  const s = n < 0 ? "-" : n > 0 ? "+" : "";
  if (a >= 1e7) return `${s}${(a / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${s}${(a / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}k`;
  return `${s}${Math.round(a)}`;
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function sentimentFor(label: InferenceLabel, b: BarFeatures): Sentiment {
  switch (label) {
    case "fresh_put_writing":
    case "long_buildup_ce":
    case "short_covering_ce":
    case "approach_put_wall":
      return "positive";
    case "fresh_call_writing":
    case "long_buildup_pe":
    case "short_covering_pe":
    case "long_unwinding":
    case "approach_call_wall":
      return "negative";
    case "oi_anomaly":
      if (b.netOiFlow > 0) return "positive";
      if (b.netOiFlow < 0) return "negative";
      return "neutral";
    case "pcr_anomaly":
      if (b.pcrChange > 0) return "positive";
      if (b.pcrChange < 0) return "negative";
      return "neutral";
    case "premium_anomaly":
      if (b.straddleChg != null && b.straddleChg < 0) return "positive";
      if (b.straddleChg != null && b.straddleChg > 0) return "negative";
      return "neutral";
    case "straddle_writing":
    default:
      return "neutral";
  }
}

function msg(
  b: BarFeatures,
  label: InferenceLabel,
  severity: Severity,
  title: string,
  body: string,
  confidence: number,
  reasons: string[],
  tags: string[],
  strike?: number
): EventMessage {
  return {
    id: `${label}-${b.idx}-${b.timestamp}`,
    timestamp: b.timestamp,
    severity,
    sentiment: sentimentFor(label, b),
    title,
    body,
    confidence: clamp01(confidence),
    strike,
    tags,
    reasons,
    label,
  };
}

/** Significant absolute OI change vs rolling mean scale. */
function significantOi(b: BarFeatures, absChg: number): boolean {
  const thr = Math.max(Math.abs(b.rollNetMean) * 1.5, b.rollNetStd * 1.2, 50_000);
  return Math.abs(absChg) >= thr;
}

/**
 * Inference Engine + Event Detector + Anomaly Detector.
 * Rule-based labels with confidence; IV/GEX omitted (not in stored data).
 */
export function inferEvents(bars: BarFeatures[], strikeStep = 50): EventMessage[] {
  const out: EventMessage[] = [];
  const approachBand = strikeStep * 1.5;

  for (const b of bars) {
    if (b.idx < 3) continue;

    const ceUp = b.callOiChange > 0;
    const peUp = b.putOiChange > 0;
    const spotUp = b.spotMove > 0;
    const spotDown = b.spotMove < 0;
    const spotFlat = Math.abs(b.spotMove) < strikeStep * 0.15;

    // --- Approach high-OI walls ---
    if (b.callWall != null && b.distToCallWall != null) {
      const dist = Math.abs(b.distToCallWall);
      if (dist <= approachBand && b.callWallOi > 0) {
        const conf = clamp01(0.55 + (1 - dist / approachBand) * 0.35);
        out.push(
          msg(
            b,
            "approach_call_wall",
            dist <= strikeStep * 0.5 ? "high" : "warning",
            `Spot near CE OI wall ${b.callWall}`,
            `Price ${b.spot.toFixed(1)} is ${dist.toFixed(0)} pts from max-CE-OI strike ${b.callWall} (OI ${compact(b.callWallOi)}).`,
            conf,
            [
              `Call wall @ ${b.callWall}`,
              `Distance ${dist.toFixed(0)} pts`,
              `CE OI ${compact(b.callWallOi)}`,
            ],
            ["wall", "CE", "approach"],
            b.callWall
          )
        );
      }
    }

    if (b.putWall != null && b.distToPutWall != null) {
      const dist = Math.abs(b.distToPutWall);
      if (dist <= approachBand && b.putWallOi > 0) {
        const conf = clamp01(0.55 + (1 - dist / approachBand) * 0.35);
        out.push(
          msg(
            b,
            "approach_put_wall",
            dist <= strikeStep * 0.5 ? "high" : "warning",
            `Spot near PE OI wall ${b.putWall}`,
            `Price ${b.spot.toFixed(1)} is ${dist.toFixed(0)} pts from max-PE-OI strike ${b.putWall} (OI ${compact(b.putWallOi)}).`,
            conf,
            [
              `Put wall @ ${b.putWall}`,
              `Distance ${dist.toFixed(0)} pts`,
              `PE OI ${compact(b.putWallOi)}`,
            ],
            ["wall", "PE", "approach"],
            b.putWall
          )
        );
      }
    }

    // --- Positioning rules (need meaningful OI Δ) ---
    if (significantOi(b, b.callOiChange) || significantOi(b, b.putOiChange)) {
      // Fresh call writing: CE OI↑, spot flat/down
      if (ceUp && significantOi(b, b.callOiChange) && (spotDown || spotFlat)) {
        const conf = clamp01(0.5 + Math.min(0.35, Math.abs(b.callOiChange) / 5e6));
        out.push(
          msg(
            b,
            "fresh_call_writing",
            "warning",
            "Fresh call writing",
            `CE OI ${compact(b.callOiChange)} while spot ${spotFlat ? "flat" : "soft"} (${b.spotMove.toFixed(1)}). Suggests call writers adding.`,
            conf,
            [`CE Δ ${compact(b.callOiChange)}`, `Spot Δ ${b.spotMove.toFixed(1)}`, `PCR ${b.pcr.toFixed(2)}`],
            ["CE", "writing"],
            b.atm
          )
        );
      }

      // Fresh put writing: PE OI↑, spot flat/up
      if (peUp && significantOi(b, b.putOiChange) && (spotUp || spotFlat)) {
        const conf = clamp01(0.5 + Math.min(0.35, Math.abs(b.putOiChange) / 5e6));
        out.push(
          msg(
            b,
            "fresh_put_writing",
            "warning",
            "Fresh put writing",
            `PE OI ${compact(b.putOiChange)} with spot ${spotFlat ? "flat" : "firm"} (${b.spotMove.toFixed(1)}). Put writers active.`,
            conf,
            [`PE Δ ${compact(b.putOiChange)}`, `Spot Δ ${b.spotMove.toFixed(1)}`, `PCR ${b.pcr.toFixed(2)}`],
            ["PE", "writing"],
            b.atm
          )
        );
      }

      // Long build-up CE: CE OI↑ + spot↑
      if (ceUp && spotUp && significantOi(b, b.callOiChange)) {
        out.push(
          msg(
            b,
            "long_buildup_ce",
            "info",
            "Long build-up (CE)",
            `CE OI ${compact(b.callOiChange)} with spot up ${b.spotMove.toFixed(1)} — possible long call build-up.`,
            clamp01(0.48 + Math.min(0.3, b.spotMove / 40)),
            [`CE Δ ${compact(b.callOiChange)}`, `Spot +${b.spotMove.toFixed(1)}`],
            ["CE", "long"],
            b.atm
          )
        );
      }

      // Long build-up PE: PE OI↑ + spot↓
      if (peUp && spotDown && significantOi(b, b.putOiChange)) {
        out.push(
          msg(
            b,
            "long_buildup_pe",
            "info",
            "Long build-up (PE)",
            `PE OI ${compact(b.putOiChange)} with spot down ${b.spotMove.toFixed(1)} — possible long put build-up.`,
            clamp01(0.48 + Math.min(0.3, Math.abs(b.spotMove) / 40)),
            [`PE Δ ${compact(b.putOiChange)}`, `Spot ${b.spotMove.toFixed(1)}`],
            ["PE", "long"],
            b.atm
          )
        );
      }

      // Short covering CE: CE OI↓ + spot↑
      if (!ceUp && b.callOiChange < 0 && spotUp && significantOi(b, b.callOiChange)) {
        out.push(
          msg(
            b,
            "short_covering_ce",
            "high",
            "Short covering (CE)",
            `CE OI ${compact(b.callOiChange)} as spot rises ${b.spotMove.toFixed(1)} — call shorts covering.`,
            clamp01(0.55 + Math.min(0.3, b.spotMove / 35)),
            [`CE Δ ${compact(b.callOiChange)}`, `Spot +${b.spotMove.toFixed(1)}`],
            ["CE", "covering"],
            b.atm
          )
        );
      }

      // Short covering PE: PE OI↓ + spot↓
      if (!peUp && b.putOiChange < 0 && spotDown && significantOi(b, b.putOiChange)) {
        out.push(
          msg(
            b,
            "short_covering_pe",
            "high",
            "Short covering (PE)",
            `PE OI ${compact(b.putOiChange)} as spot falls ${b.spotMove.toFixed(1)} — put shorts covering.`,
            clamp01(0.55 + Math.min(0.3, Math.abs(b.spotMove) / 35)),
            [`PE Δ ${compact(b.putOiChange)}`, `Spot ${b.spotMove.toFixed(1)}`],
            ["PE", "covering"],
            b.atm
          )
        );
      }

      // Long unwinding: OI↓ + spot↓ on calls or both
      if (
        b.callOiChange < 0 &&
        spotDown &&
        significantOi(b, b.callOiChange) &&
        Math.abs(b.callOiChange) > Math.abs(b.putOiChange)
      ) {
        out.push(
          msg(
            b,
            "long_unwinding",
            "warning",
            "Long unwinding",
            `OI cutting (${compact(b.callOiChange)} CE) with falling spot — longs reducing.`,
            0.52,
            [`CE Δ ${compact(b.callOiChange)}`, `Spot ${b.spotMove.toFixed(1)}`],
            ["unwind"],
            b.atm
          )
        );
      }
    }

    // Straddle writing: both sides OI↑ + straddle premium↓
    if (
      ceUp &&
      peUp &&
      significantOi(b, b.callOiChange) &&
      significantOi(b, b.putOiChange) &&
      b.straddleChg != null &&
      b.straddleChg < 0 &&
      (b.straddleChgPct ?? 0) < -0.8
    ) {
      out.push(
        msg(
          b,
          "straddle_writing",
          "high",
          "Straddle writing",
          `CE+PE OI rising while ATM straddle ${compact(b.straddleChg)} (${(b.straddleChgPct ?? 0).toFixed(1)}%) — straddle sellers active.`,
          clamp01(0.6 + Math.min(0.25, Math.abs(b.straddleChgPct ?? 0) / 10)),
          [
            `CE Δ ${compact(b.callOiChange)}`,
            `PE Δ ${compact(b.putOiChange)}`,
            `Straddle ${(b.straddleChgPct ?? 0).toFixed(1)}%`,
          ],
          ["straddle", "writing"],
          b.atm
        )
      );
    }

    // --- Anomalies vs last ~20 bars ---
    if (b.netZ != null && Math.abs(b.netZ) >= 2.2) {
      out.push(
        msg(
          b,
          "oi_anomaly",
          Math.abs(b.netZ) >= 3 ? "high" : "warning",
          "Unusual net OI flow",
          `Net OI ${compact(b.netOiFlow)} is ${b.netZ.toFixed(1)}σ vs last ${Math.min(20, b.idx)} bars (mean ${compact(b.rollNetMean)}).`,
          clamp01(0.5 + Math.min(0.4, (Math.abs(b.netZ) - 2) / 3)),
          [`z=${b.netZ.toFixed(2)}`, `Net ${compact(b.netOiFlow)}`, `Roll μ ${compact(b.rollNetMean)}`],
          ["anomaly", "OI"],
          b.atm
        )
      );
    }

    if (b.pcrZ != null && Math.abs(b.pcrZ) >= 2.2) {
      out.push(
        msg(
          b,
          "pcr_anomaly",
          Math.abs(b.pcrZ) >= 3 ? "high" : "warning",
          "Unusual PCR move",
          `PCR ${b.pcr.toFixed(3)} is ${b.pcrZ.toFixed(1)}σ vs rolling mean ${b.rollPcrMean.toFixed(3)}.`,
          clamp01(0.5 + Math.min(0.35, (Math.abs(b.pcrZ) - 2) / 3)),
          [`z=${b.pcrZ.toFixed(2)}`, `PCR ${b.pcr.toFixed(3)}`],
          ["anomaly", "PCR"]
        )
      );
    }

    if (
      b.straddleChgPct != null &&
      Math.abs(b.straddleChgPct) >= 3 &&
      b.straddlePrice != null
    ) {
      out.push(
        msg(
          b,
          "premium_anomaly",
          Math.abs(b.straddleChgPct) >= 5 ? "high" : "info",
          "ATM premium spike",
          `Straddle ${b.straddlePrice.toFixed(1)} moved ${(b.straddleChgPct).toFixed(1)}% this bar.`,
          clamp01(0.45 + Math.min(0.35, Math.abs(b.straddleChgPct) / 12)),
          [`Straddle Δ ${(b.straddleChgPct).toFixed(1)}%`],
          ["premium", "straddle"],
          b.atm
        )
      );
    }
  }

  return out;
}
