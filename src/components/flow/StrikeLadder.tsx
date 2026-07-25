"use client";

import type { FlowPayload } from "@/lib/flow-engine";
import { SideSummary } from "./FlowSummaryCards";

function Bar({
  buy,
  sell,
  max,
  side,
}: {
  buy: number;
  sell: number;
  max: number;
  side: "call" | "put";
}) {
  const buyW = max ? (buy / max) * 100 : 0;
  const sellW = max ? (sell / max) * 100 : 0;

  if (side === "call") {
    return (
      <div className="flex h-5 flex-1 items-center justify-end gap-0.5">
        <div
          className="h-3 rounded-l-sm bg-sell/85 transition-all"
          style={{ width: `${sellW}%`, minWidth: sell ? 2 : 0 }}
        />
        <div
          className="h-3 rounded-r-sm bg-buy/85 transition-all"
          style={{ width: `${buyW}%`, minWidth: buy ? 2 : 0 }}
        />
      </div>
    );
  }

  return (
    <div className="flex h-5 flex-1 items-center gap-0.5">
      <div
        className="h-3 rounded-l-sm bg-buy/85 transition-all"
        style={{ width: `${buyW}%`, minWidth: buy ? 2 : 0 }}
      />
      <div
        className="h-3 rounded-r-sm bg-sell/85 transition-all"
        style={{ width: `${sellW}%`, minWidth: sell ? 2 : 0 }}
      />
    </div>
  );
}

export function StrikeLadder({ flow }: { flow: FlowPayload }) {
  const maxCall = Math.max(...flow.strikes.map((s) => Math.max(s.callBuy, s.callSell)), 1);
  const maxPut = Math.max(...flow.strikes.map((s) => Math.max(s.putBuy, s.putSell)), 1);

  return (
    <div className="rounded-xl border border-border bg-card/60 p-4 backdrop-blur-md">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-buy" /> Buy
          </span>
          <span className="text-zinc-600">|</span>
          <span className="font-semibold text-zinc-300">CALLS ↔ PUTS</span>
          <span className="text-zinc-600">|</span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-sell" /> Sell
          </span>
        </div>
        <span className="font-mono text-zinc-400">
          Exp: {flow.expiry} · Spot {flow.spot.toLocaleString("en-IN")}
        </span>
      </div>

      <div className="mb-4 grid gap-3 md:grid-cols-2">
        <SideSummary
          title={`CALLS · ${flow.strikes.length} strikes`}
          buy={flow.callBuy}
          sell={flow.callSell}
          ratio={flow.callRatio}
          accent="text-call"
        />
        <SideSummary
          title={`PUTS · ${flow.strikes.length} strikes`}
          buy={flow.putBuy}
          sell={flow.putSell}
          ratio={flow.putRatio}
          accent="text-put"
        />
      </div>

      <div className="space-y-1">
        {flow.strikes.map((row) => (
          <div key={row.strike} className="grid grid-cols-[1fr_72px_1fr] items-center gap-2">
            <Bar buy={row.callBuy} sell={row.callSell} max={maxCall} side="call" />
            <div
              className={`text-center font-mono text-sm font-semibold ${
                row.isAtm
                  ? "rounded-md bg-yellow-500/20 py-1 text-yellow-300 ring-1 ring-yellow-500/40"
                  : "text-zinc-300"
              }`}
            >
              {row.strike.toLocaleString("en-IN")}
            </div>
            <Bar buy={row.putBuy} sell={row.putSell} max={maxPut} side="put" />
          </div>
        ))}
      </div>
    </div>
  );
}
