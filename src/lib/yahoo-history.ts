export type Bar = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

type YahooChartResponse = {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
    error?: { description?: string };
  };
};

export async function fetchYahooDaily(
  ticker: string,
  range = "3mo"
): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    ticker
  )}?interval=1d&range=${range}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!res.ok) return [];
  const json = (await res.json()) as YahooChartResponse;
  const result = json.chart?.result?.[0];
  if (!result?.timestamp?.length) return [];
  const q = result.indicators?.quote?.[0];
  if (!q) return [];

  const bars: Bar[] = [];
  for (let i = 0; i < result.timestamp.length; i++) {
    const close = q.close?.[i];
    const high = q.high?.[i];
    if (close == null || high == null || !Number.isFinite(close)) continue;
    bars.push({
      date: new Date(result.timestamp[i] * 1000).toISOString().slice(0, 10),
      open: Number(q.open?.[i] ?? close),
      high: Number(high),
      low: Number(q.low?.[i] ?? close),
      close: Number(close),
      volume: Number(q.volume?.[i] ?? 0),
    });
  }
  return bars;
}
