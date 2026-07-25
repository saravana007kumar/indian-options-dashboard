import { NextRequest, NextResponse } from "next/server";

const ENGINE_URL =
  process.env.OI_WALL_ENGINE_URL?.replace(/\/$/, "") || "http://127.0.0.1:8100";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${ENGINE_URL}/current-analysis`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const text = await upstream.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = { error: text || "Empty response from OI wall engine" };
    }
    return NextResponse.json(json, { status: upstream.status });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Engine unreachable";
    return NextResponse.json(
      {
        error: `OI Wall engine unreachable at ${ENGINE_URL}. ${msg}`,
      },
      { status: 502 }
    );
  }
}
