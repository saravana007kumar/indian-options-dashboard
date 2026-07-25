"use client";

import type { FlowPayload } from "@/lib/flow-engine";
import { formatNum } from "@/lib/utils";

export function FlowSummaryCards({ flow }: { flow: FlowPayload }) {
  const cards = [
    { label: "CALL VOL", value: formatNum(flow.callVol), color: "text-call" },
    { label: "PUT VOL", value: formatNum(flow.putVol), color: "text-put" },
    { label: "C/P RATIO", value: flow.cpRatio.toFixed(2), color: "text-yellow-400" },
    {
      label: "SENTIMENT",
      value: flow.sentiment,
      color:
        flow.sentiment === "Bullish"
          ? "text-buy"
          : flow.sentiment === "Bearish"
            ? "text-sell"
            : "text-yellow-400",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((c) => (
        <div
          key={c.label}
          className="rounded-xl border border-border bg-card/80 px-4 py-3 backdrop-blur-sm"
        >
          <p className="text-[10px] font-semibold tracking-widest text-zinc-500">{c.label}</p>
          <p className={`mt-1 font-mono text-2xl font-bold ${c.color}`}>{c.value}</p>
        </div>
      ))}
    </div>
  );
}

export function SideSummary({
  title,
  buy,
  sell,
  ratio,
  accent,
}: {
  title: string;
  buy: number;
  sell: number;
  ratio: number;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card/90 px-4 py-3 backdrop-blur-md">
      <p className={`text-xs font-bold tracking-wide ${accent}`}>{title}</p>
      <div className="mt-2 space-y-1 text-sm">
        <div className="flex justify-between">
          <span className="text-zinc-500">Buy</span>
          <span className="font-mono text-buy">{formatNum(buy)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-500">Sell</span>
          <span className="font-mono text-sell">{formatNum(sell)}</span>
        </div>
        <div className="flex justify-between border-t border-border pt-1">
          <span className="text-zinc-500">Ratio</span>
          <span className={`font-mono font-semibold ${ratio >= 1 ? "text-buy" : "text-sell"}`}>
            {ratio.toFixed(2)}
          </span>
        </div>
      </div>
    </div>
  );
}
