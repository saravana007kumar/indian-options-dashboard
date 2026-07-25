/** Tiny env helper so trades modules can read .env without circular imports. */
import fs from "fs";
import path from "path";

function parseEnvFile(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

export function pickEnv(key: string): string {
  try {
    const local = path.resolve(process.cwd(), ".env");
    if (fs.existsSync(local)) {
      const v = parseEnvFile(fs.readFileSync(local, "utf-8"))[key];
      if (v) return v;
    }
  } catch {
    /* ignore */
  }
  return process.env[key] || "";
}

export function getCursorApiKey(): string {
  return (process.env.CURSOR_API_KEY || pickEnv("CURSOR_API_KEY") || "").trim();
}

export function isCursorConfigured(): boolean {
  return Boolean(getCursorApiKey());
}
