"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatNum, formatTimeIST } from "@/lib/utils";

type Snap = {
  niftySpot: number;
  pcr: number;
  netOiFlow: number;
  marketBias: string;
};

type Analytics = {
  dayHighFlow: number;
  dayLowFlow: number;
  strongestBull: { timestamp: string; bullScore: number } | null;
  strongestBear: { timestamp: string; bearScore: number } | null;
};

export function SummaryCards({
  latest,
  analytics,
  symbolLabel = "Nifty",
}: {
  latest: Snap | null;
  analytics: Analytics;
  symbolLabel?: string;
}) {
  const cards = [
    { label: `${symbolLabel} Spot`, value: latest ? formatNum(latest.niftySpot) : "—" },
    { label: "PCR", value: latest ? latest.pcr.toFixed(3) : "—" },
    {
      label: "Net OI Flow",
      value: latest ? formatNum(latest.netOiFlow, true) : "—",
      tone: latest && latest.netOiFlow >= 0 ? "text-emerald-400" : "text-red-400",
    },
    {
      label: "Market Bias",
      value: latest?.marketBias || "—",
      badge: true,
    },
    {
      label: "Day High Net Flow",
      value: formatNum(analytics.dayHighFlow, true),
      tone: "text-emerald-400",
    },
    {
      label: "Day Low Net Flow",
      value: formatNum(analytics.dayLowFlow, true),
      tone: "text-red-400",
    },
    {
      label: "Strongest Bull Interval",
      value: analytics.strongestBull
        ? `${formatTimeIST(analytics.strongestBull.timestamp)} (${formatNum(analytics.strongestBull.bullScore, true)})`
        : "—",
    },
    {
      label: "Strongest Bear Interval",
      value: analytics.strongestBear
        ? `${formatTimeIST(analytics.strongestBear.timestamp)} (${formatNum(analytics.strongestBear.bearScore, true)})`
        : "—",
    },
  ];

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((c) => (
        <Card key={c.label}>
          <CardHeader>
            <CardTitle>{c.label}</CardTitle>
          </CardHeader>
          <CardContent>
            {c.badge ? (
              <Badge
                className={
                  latest?.marketBias === "Bullish"
                    ? "bg-emerald-600/40 text-emerald-100"
                    : latest?.marketBias === "Bearish"
                      ? "bg-red-600/40 text-red-100"
                      : "bg-yellow-500/25 text-yellow-100"
                }
              >
                {c.value}
              </Badge>
            ) : (
              <p className={`font-mono text-2xl font-semibold ${c.tone || ""}`}>{c.value}</p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
