# Indian Options Dashboard

Unified dashboard for Indian markets — **OI analytics** + **Call/Put flow** + **Hourly straddle history** + **Momentum scanner**.

## Dashboards

| Route | Description |
|-------|-------------|
| `/oi-dashboard` | Nifty OI heatmap, PCR, live ATM straddle, history, export |
| `/flow-dashboard` | SPY-style call/put buy-sell ladder (NIFTY, BankNifty, etc.) |
| `/straddle-history` | Hourly ATM straddle vs last N weeks + India VIX + HIGH/LOW |
| `/scanner` | **Momentum scanner** — Nifty 50/100/Mid/Small/500, flag filters, MTF score (Yahoo) |

Open **http://localhost:3001** (redirects to OI dashboard)

Hourly CSV lives at `data/straddle_hourly_2y.csv` (copied from `D:\products\straddle-compare\data`). Override with `STRADDLE_HOURLY_CSV` in `.env` if needed.

Momentum scanner universes: **Nifty 50**, **Large Cap (Nifty 100)**, **Mid Cap**, **Small Cap**, **Nifty 500**, sectors.  
Flag filters (AND/ANY): 1d up, 2d up, week/month breakout, near highs, full MTF. Results cached 5 minutes per universe.

## Stack

- Next.js 15 · TypeScript · Tailwind CSS · Recharts
- Prisma ORM · SQLite (default) or PostgreSQL
- Server Actions / API Routes

## Quick Start

```powershell
cd 16-oidhashboard
npm install
copy .env.example .env
npm run db:push
npm run dev
```

Open **http://localhost:3001**

### Seed demo data (no API required)

Click **Seed Demo Day** in the UI, or:

```powershell
curl -X POST http://localhost:3001/api/seed
```

## Firstock Setup

Copy credentials from `../07-supertrendalgo/.env` into `.env`:

```env
FIRSTOCK_USER_ID=
FIRSTOCK_PASSWORD=
FIRSTOCK_VENDOR_CODE=
FIRSTOCK_API_KEY=
FIRSTOCK_TOTP=
FIRSTOCK_SESSION_PATH=./data/firstock_session.json
```

Optional: copy an existing session file from another project:

```powershell
mkdir data
copy ..\13-premarket-dashboard\backend\data\firstock_session.json data\
```

## Data Collection

### Automatic (every 3 minutes)

The dashboard auto-refreshes and triggers collection during market hours.

### Cron / Task Scheduler

```powershell
# Every 3 minutes during market hours (Windows Task Scheduler or VPS cron)
npm run collect

# Force outside hours / demo mode
npm run collect -- --force --demo
```

### HTTP endpoint

```http
POST /api/cron/collect?force=1
Authorization: Bearer local-dev-secret
```

## API Routes

| Route | Description |
|-------|-------------|
| `GET /api/snapshots?date=2026-07-12` | Snapshots for a specific IST day |
| `GET /api/history/dates` | List all stored trading days with snapshot counts |
| `GET /api/analytics` | Day analytics only |
| `POST /api/cron/collect` | Collect current 3-min slot |
| `POST /api/seed` | Seed full demo trading day |
| `GET /api/export?format=csv&date=2026-07-12` | Export a specific day |
| `GET /api/export?format=xlsx` | Export today's Excel |
| `GET /api/export?format=csv&scope=all` | Export all historical data |

## Metrics

| Metric | Formula |
|--------|---------|
| Total Call OI | Sum of all CE OI |
| Total Put OI | Sum of all PE OI |
| Net OI Flow | Put OI Change − Call OI Change |
| PCR | Total Put OI / Total Call OI |
| Bull Score | Put Addition + Call Unwinding |
| Bear Score | Call Addition + Put Unwinding |

**Market Bias:** Bullish if Net OI Flow > 0 and PCR rising; Bearish if Net OI Flow < 0 and PCR falling; else Neutral.

## PostgreSQL

Change `prisma/schema.prisma`:

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
```

Then set `DATABASE_URL` and run `npm run db:push`.

## Production

```powershell
npm run build
npm start
```

Set `CRON_SECRET` and configure a cron job calling `/api/cron/collect` with Bearer auth every 3 minutes.

## Project Structure

```
src/
├── app/              # Pages + API routes
├── components/       # Dashboard UI (heatmap, cards, analytics)
└── lib/
    ├── firstock.ts   # Firstock API client
    ├── collector.ts  # Snapshot collection
    ├── calculations.ts
    ├── statistics.ts # Probability engine
    └── market-hours.ts
```

## Deploy (GitHub + Vercel)

**Note:** This is a **Next.js** app. [Streamlit Community Cloud](https://streamlit.io/cloud) only hosts Streamlit (Python) apps — use **Vercel** (or similar) instead.

1. Push this repo to GitHub (already under `16-oidhashboard/`).
2. Go to [vercel.com](https://vercel.com) → **Add New Project** → import the repo.
3. Set **Root Directory** to `16-oidhashboard`.
4. Build command: `npm run build` · Output: Next.js default.
5. Add environment variables from `.env.example` (Kite, Telegram, `CRON_SECRET`, etc.).
6. For production DB, prefer **Postgres** (`DATABASE_URL`) — SQLite on Vercel is ephemeral.
7. Set `KITE_REDIRECT_URL` to `https://YOUR-APP.vercel.app/api/kite/callback`.
8. Telegram schedules need a always-on runner (`python main.py run` on a PC/VPS) or Vercel Cron hitting `/api/cron/*` with `CRON_SECRET`.
