"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatNum } from "@/lib/utils";
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type Analytics = {
  avgNetFlow: number;
  avgPcr: number;
  bullish: number;
  bearish: number;
  neutral: number;
};

type Prob = {
  condition: string;
  sampleSize: number;
  closeGreen?: number;
  closeRed?: number;
  move15Bull?: number;
  move15Bear?: number;
  move30Bull?: number;
  move30Bear?: number;
};

export function AnalyticsPanel({
  analytics,
  probabilities,
}: {
  analytics: Analytics;
  probabilities: Prob[];
}) {
  const biasData = [
    { name: "Bullish", count: analytics.bullish, fill: "#22c55e" },
    { name: "Neutral", count: analytics.neutral, fill: "#eab308" },
    { name: "Bearish", count: analytics.bearish, fill: "#ef4444" },
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Day Analytics</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-zinc-500">Avg Net OI Flow</p>
            <p className="font-mono text-lg">{formatNum(analytics.avgNetFlow, true)}</p>
          </div>
          <div>
            <p className="text-zinc-500">Avg PCR</p>
            <p className="font-mono text-lg">{analytics.avgPcr.toFixed(4)}</p>
          </div>
          <div>
            <p className="text-zinc-500">Bullish snapshots</p>
            <p className="font-mono text-lg text-emerald-400">{analytics.bullish}</p>
          </div>
          <div>
            <p className="text-zinc-500">Bearish snapshots</p>
            <p className="font-mono text-lg text-red-400">{analytics.bearish}</p>
          </div>
          <div>
            <p className="text-zinc-500">Neutral snapshots</p>
            <p className="font-mono text-lg text-yellow-300">{analytics.neutral}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bias Distribution</CardTitle>
        </CardHeader>
        <CardContent className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={biasData}>
              <XAxis dataKey="name" tick={{ fill: "#a1a1aa", fontSize: 11 }} />
              <YAxis tick={{ fill: "#71717a", fontSize: 10 }} />
              <Tooltip contentStyle={{ background: "#0f1623", border: "1px solid #1e293b" }} />
              <Bar dataKey="count" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Historical Research — Probability Tables</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs uppercase text-zinc-500">
              <tr>
                <th className="pb-2">Condition</th>
                <th className="pb-2">N</th>
                <th className="pb-2">Close Green/Red %</th>
                <th className="pb-2">Next 15m Bull/Bear %</th>
                <th className="pb-2">Next 30m Bull/Bear %</th>
              </tr>
            </thead>
            <tbody>
              {probabilities.map((p) => (
                <tr key={p.condition} className="border-t border-terminal-border">
                  <td className="py-2">{p.condition}</td>
                  <td className="py-2 font-mono">{p.sampleSize}</td>
                  <td className="py-2 font-mono">
                    {p.closeGreen != null ? `${p.closeGreen}% green` : `${p.closeRed}% red`}
                  </td>
                  <td className="py-2 font-mono">
                    {p.move15Bull != null ? `${p.move15Bull}% bull` : `${p.move15Bear}% bear`}
                  </td>
                  <td className="py-2 font-mono">
                    {p.move30Bull != null ? `${p.move30Bull}% bull` : `${p.move30Bear}% bear`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
