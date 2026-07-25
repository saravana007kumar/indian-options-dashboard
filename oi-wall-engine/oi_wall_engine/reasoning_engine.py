"""Step 11 — human-readable reasoning from similar history + OI/premium context."""

from __future__ import annotations

from typing import Any

from .oi_analyzer import classify_oi_flow


def build_reasoning(
    event: dict[str, Any],
    probs: dict[str, float],
    neighbors: list[dict[str, Any]],
    wall_strength: dict[str, Any] | None = None,
) -> dict[str, Any]:
    strike = int(event.get("strike") or 0)
    n = len(neighbors)
    flow = classify_oi_flow(
        float(event.get("call_oi_chg") or 0),
        float(event.get("put_oi_chg") or 0),
    )

    top = max(probs, key=probs.get) if probs else "unknown"
    top_pct = int(round(100 * probs.get(top, 0)))

    # Historical interpretation from dominant neighbour behaviour + OI regime
    hist_lines = []
    if n:
        hist_lines.append(
            f"Current setup matches {n} historical interactions near {strike}."
        )
    for key in ("breakout", "rejection", "retest", "fakeout", "absorption"):
        pct = int(round(100 * probs.get(key, 0)))
        if pct > 0:
            hist_lines.append(f"{key.title()} probability: {pct}%")

    observations = []
    if flow["call_writing"]:
        observations.append("Call OI increasing (call writing).")
    if flow["put_writing"]:
        observations.append("Put OI increasing (put writing).")
    if flow["call_covering"]:
        observations.append("Call OI decreasing (call covering).")
    if flow["put_covering"]:
        observations.append("Put OI decreasing (put covering).")

    prem = event.get("atm_straddle")
    if prem is not None:
        observations.append(f"ATM straddle ≈ {float(prem):.1f}.")
    if event.get("momentum") is not None:
        mom = float(event["momentum"])
        observations.append(
            "Short-term momentum " + ("up" if mom > 0 else "down" if mom < 0 else "flat") + f" ({mom:.1f} pts)."
        )

    # Interpretation templates
    interpretation = _interpret(flow, top, probs, neighbors)

    strength = None
    if wall_strength:
        strength = wall_strength.get("score")
        hist_lines.append(
            f"OI wall strength score: {strength:.2f}" if strength is not None else ""
        )

    narrative = (
        f"Price approaching {strike} OI Wall. "
        + " ".join(hist_lines[:3])
        + f" Dominant historical outcome: {top} ({top_pct}%). "
        + interpretation
    )

    return {
        "strike": strike,
        "match_count": n,
        "probabilities": {k: round(v, 4) for k, v in probs.items()},
        "dominant": top,
        "observations": observations,
        "historical_interpretation": interpretation,
        "narrative": narrative.strip(),
        "oi_regime": flow["regime"],
        "oi_bias": flow["oi_bias"],
        "wall_strength": wall_strength,
    }


def _interpret(
    flow: dict[str, Any],
    top: str,
    probs: dict[str, float],
    neighbors: list[dict[str, Any]],
) -> str:
    rej = int(round(100 * probs.get("rejection", 0)))
    brk = int(round(100 * probs.get("breakout", 0)))

    if flow["regime"] == "call_writing_put_covering":
        return (
            f"Aggressive call writing with put covering near resistance. "
            f"Historically this setup leaned {top}; rejection ~{rej}%, breakout ~{brk}%."
        )
    if flow["regime"] == "put_writing_call_covering":
        return (
            f"Put writing with call covering near support. "
            f"Historically leaned {top}; rejection ~{rej}%, breakout ~{brk}%."
        )
    if flow["regime"] == "both_writing":
        return (
            f"Both-side writing — range / absorption bias. "
            f"Dominant neighbour class: {top}."
        )
    if flow["regime"] == "both_covering":
        return (
            f"Both-side covering — premium/expansion risk. "
            f"Breakout probability ~{brk}% among similar events."
        )
    same = sum(1 for n in neighbors if n.get("behaviour") == top)
    return (
        f"OI regime {flow['regime']} ({flow['oi_bias']}). "
        f"{same}/{len(neighbors) or 1} nearest neighbours resolved as {top}."
    )


def oi_wall_strength(event: dict[str, Any], neighbors: list[dict[str, Any]]) -> dict[str, Any]:
    """Composite wall strength from OI size, change, and historical hold rate."""
    call_oi = float(event.get("call_oi") or 0)
    put_oi = float(event.get("put_oi") or 0)
    total = call_oi + put_oi
    chg = abs(float(event.get("call_oi_chg") or 0)) + abs(float(event.get("put_oi_chg") or 0))
    hold = 0.0
    if neighbors:
        hold = sum(
            1 for n in neighbors if n.get("behaviour") in ("rejection", "absorption", "retest")
        ) / len(neighbors)
    # Normalize roughly — score 0–1
    oi_component = min(1.0, total / 5_000_000) if total else 0.0
    chg_component = min(1.0, chg / 200_000) if chg else 0.0
    score = 0.45 * oi_component + 0.25 * chg_component + 0.30 * hold
    return {
        "score": round(score, 4),
        "total_oi": total,
        "oi_change_abs": chg,
        "historical_hold_rate": round(hold, 4),
        "call_oi": call_oi,
        "put_oi": put_oi,
    }
