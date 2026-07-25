import fs from "fs";
import path from "path";

export type FirstockConfig = {
  userId: string;
  password: string;
  vendorCode: string;
  apiKey: string;
  totp: string;
  sessionPath: string;
};

export type KiteConfig = {
  apiKey: string;
  apiSecret: string;
  redirectUrl: string;
  sessionPath: string;
  accessToken: string;
};

export type BrokerName = "kite" | "firstock" | "auto";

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

function loadFileEnv(filePath: string): Record<string, string> {
  try {
    if (fs.existsSync(filePath)) {
      return parseEnvFile(fs.readFileSync(filePath, "utf-8"));
    }
  } catch {
    /* ignore */
  }
  return {};
}

function pickEnv(key: string): string {
  const workshopEnv = loadFileEnv(
    path.resolve(process.cwd(), "../07-supertrendalgo/.env")
  );
  const localEnv = loadFileEnv(path.resolve(process.cwd(), ".env"));
  return process.env[key] || localEnv[key] || workshopEnv[key] || "";
}

export function getFirstockConfig(): FirstockConfig {
  return {
    userId: pickEnv("FIRSTOCK_USER_ID"),
    password: pickEnv("FIRSTOCK_PASSWORD"),
    vendorCode: pickEnv("FIRSTOCK_VENDOR_CODE"),
    apiKey: pickEnv("FIRSTOCK_API_KEY"),
    totp: pickEnv("FIRSTOCK_TOTP"),
    sessionPath:
      pickEnv("FIRSTOCK_SESSION_PATH") ||
      path.resolve(process.cwd(), "data/firstock_session.json"),
  };
}

export function isFirstockConfigured(cfg: FirstockConfig): boolean {
  return Boolean(
    cfg.userId &&
      cfg.password &&
      cfg.vendorCode &&
      cfg.apiKey &&
      cfg.totp
  );
}

export function getKiteConfig(): KiteConfig {
  return {
    apiKey: pickEnv("KITE_API_KEY"),
    apiSecret: pickEnv("KITE_API_SECRET"),
    redirectUrl:
      pickEnv("KITE_REDIRECT_URL") ||
      "http://127.0.0.1:3001/api/kite/callback",
    sessionPath:
      pickEnv("KITE_SESSION_PATH") ||
      path.resolve(process.cwd(), "data/kite_session.json"),
    accessToken: pickEnv("KITE_ACCESS_TOKEN"),
  };
}

export function isKiteConfigured(cfg: KiteConfig): boolean {
  return Boolean(cfg.apiKey && cfg.apiSecret);
}

export function getBrokerPreference(): BrokerName {
  const raw = (pickEnv("BROKER") || "kite").toLowerCase();
  if (raw === "firstock" || raw === "kite" || raw === "auto") return raw;
  return "kite";
}
