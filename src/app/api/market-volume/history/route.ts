import { NextRequest, NextResponse } from "next/server";
import {
  getHistoricalVolumeJob,
  startHistoricalVolumeJob,
} from "@/lib/historical-market-volume";
import {
  isMarketVolumeTimeframe,
  isMarketVolumeUniverse,
} from "@/lib/market-volume-scanner";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function validDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(new Date(`${value}T00:00:00+05:30`).getTime())
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    if (!validDate(body.date)) {
      return NextResponse.json({ error: "A valid date is required." }, { status: 400 });
    }
    const universe = String(body.universe || "nifty500");
    const timeframe = Number(body.timeframe || 5);
    if (!isMarketVolumeUniverse(universe)) {
      return NextResponse.json({ error: "Invalid universe." }, { status: 400 });
    }
    if (!isMarketVolumeTimeframe(timeframe)) {
      return NextResponse.json({ error: "Invalid timeframe." }, { status: 400 });
    }
    const job = startHistoricalVolumeJob({
      date: body.date,
      universe,
      timeframeMinutes: timeframe,
      threshold: Number(body.threshold || 2),
      lookbackSessions: Number(body.lookback || 20),
      force: body.force === true,
    });
    return NextResponse.json(job, {
      status: job.status === "failed" ? 500 : job.status === "complete" ? 200 : 202,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to start historical scan.",
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("jobId");
  if (!id) {
    return NextResponse.json({ error: "jobId is required." }, { status: 400 });
  }
  const job = getHistoricalVolumeJob(id);
  if (!job) {
    return NextResponse.json({ error: "Historical scan not found." }, { status: 404 });
  }
  return NextResponse.json(job);
}
