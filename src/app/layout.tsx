import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Indian Options Dashboard | OI · Flow · Footprint · Scanner",
  description:
    "Nifty/Sensex OI, flow, straddle, footprint, scanner, and trades terminal",
};

function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="rounded-lg px-3 py-1.5 text-sm font-medium text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
    >
      {children}
    </Link>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="font-sans">
        <header className="sticky top-0 z-30 border-b border-terminal-border bg-terminal-bg/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div>
              <h1 className="text-lg font-semibold tracking-tight">Indian Options Dashboard</h1>
              <p className="text-xs text-zinc-500">
                OI · Pre/Post · Straddle · Scanner · Charts · Trades · Telegram · 09:15–15:30 IST
              </p>
            </div>
            <nav className="flex items-center gap-1 rounded-xl border border-terminal-border bg-terminal-panel/60 p-1">
              <NavLink href="/oi-dashboard">OI Dashboard</NavLink>
              <NavLink href="/market-brief">Pre/Post Market</NavLink>
              <NavLink href="/straddle-history">Straddle History</NavLink>
              <NavLink href="/scanner">Momentum Scanner</NavLink>
              <NavLink href="/volume-spike">Volume Spikes</NavLink>
              <NavLink href="/market-volume">Market Volume</NavLink>
              <NavLink href="/vega-analysis">Vega Analysis</NavLink>
              <NavLink href="/chart-terminal">Chart Terminal</NavLink>
              <NavLink href="/trades-terminal">Trades Terminal</NavLink>
              <NavLink href="/telegram-bot">Telegram Bot</NavLink>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-[1600px] px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
