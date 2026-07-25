import fs from "fs";
import path from "path";

export type NewsItem = {
  title: string;
  link: string;
  source: string;
  published: string | null;
};

const CACHE_DIR = path.join(process.cwd(), "data", "market-brief");
const CACHE_FILE = path.join(CACHE_DIR, "news.json");
const CACHE_TTL_MS = 10 * 60 * 1000;

const FEEDS: Array<{ source: string; url: string }> = [
  {
    source: "Google News · Markets",
    url: "https://news.google.com/rss/search?q=NSE+Nifty+India+stock+market&hl=en-IN&gl=IN&ceid=IN:en",
  },
  {
    source: "Google News · FII",
    url: "https://news.google.com/rss/search?q=FII+DII+India&hl=en-IN&gl=IN&ceid=IN:en",
  },
];

type CacheShape = { at: number; items: NewsItem[] };

function readCache(): CacheShape | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) as CacheShape;
    if (!raw?.at || Date.now() - raw.at > CACHE_TTL_MS) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeCache(items: NewsItem[]) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({ at: Date.now(), items } satisfies CacheShape)
    );
  } catch {
    /* ignore */
  }
}

function decodeXml(s: string) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseRss(xml: string, source: string): NewsItem[] {
  const items: NewsItem[] = [];
  const blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const block of blocks.slice(0, 8)) {
    const title = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
    const link = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1];
    const pub = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1];
    if (!title) continue;
    items.push({
      title: decodeXml(title),
      link: decodeXml(link || ""),
      source,
      published: pub ? decodeXml(pub) : null,
    });
  }
  return items;
}

export async function fetchMarketNews(force = false): Promise<{
  items: NewsItem[];
  error?: string;
}> {
  if (!force) {
    const cached = readCache();
    if (cached) return { items: cached.items };
  }

  const all: NewsItem[] = [];
  const errors: string[] = [];

  await Promise.all(
    FEEDS.map(async (feed) => {
      try {
        const res = await fetch(feed.url, {
          headers: { "User-Agent": "Mozilla/5.0", Accept: "application/rss+xml,application/xml" },
          cache: "no-store",
        });
        if (!res.ok) {
          errors.push(`${feed.source}: HTTP ${res.status}`);
          return;
        }
        const xml = await res.text();
        all.push(...parseRss(xml, feed.source));
      } catch (e) {
        errors.push(
          `${feed.source}: ${e instanceof Error ? e.message : "failed"}`
        );
      }
    })
  );

  // Dedupe by title
  const seen = new Set<string>();
  const items = all.filter((n) => {
    const key = n.title.toLowerCase().slice(0, 80);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);

  if (items.length) writeCache(items);

  return {
    items,
    error: items.length ? undefined : errors.join("; ") || "No news",
  };
}
