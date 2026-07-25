import { resolveBroker } from "./broker";
import { prisma } from "./db";
import { computeSnapshot } from "./calculations";
import { canonicalExpiry, expiriesMatch, pickWeeklyExpiryForDate } from "./expiry-utils";
import { demoChain, demoExpiries, nearestDemoExpiry } from "./firstock";
import { currentSnapshotSlot, dayRangeUTC, dayRangeUTCForDate, formatISTDate, isMarketOpen } from "./market-hours";
import { strikesFromLegs } from "./strike-filter";
import { collectStraddle } from "./straddle";
import { getSymbol, parseOiSymbol, type OiSymbolId } from "./symbols";

type CollectOpts = {
  forceDemo?: boolean;
  expiry?: string;
  symbol?: string;
};

type SeedOpts = {
  force?: boolean;
  symbol?: string;
};

async function upsertStrikes(
  snapshotId: string,
  legs: ReturnType<typeof demoChain>["legs"],
  previousStrikes?: { strike: number; callOi: number; putOi: number }[] | null
) {
  const rows = strikesFromLegs(legs, previousStrikes);
  await prisma.strikeSnapshot.deleteMany({ where: { snapshotId } });
  if (rows.length) {
    await prisma.strikeSnapshot.createMany({
      data: rows.map((r) => ({
        snapshotId,
        strike: r.strike,
        callOi: r.callOi,
        putOi: r.putOi,
        callOiChg: r.callOiChg,
        putOiChg: r.putOiChg,
      })),
    });
  }
}

function demoOptsFor(symbol: OiSymbolId) {
  const sym = getSymbol(symbol);
  return {
    step: sym.strikeStep,
    spot: symbol === "SENSEX" ? 82000 : 24200,
  };
}

export async function collectSnapshot(opts: CollectOpts = {}) {
  const { forceDemo = false, expiry: expiryParam } = opts;
  const symbol = parseOiSymbol(opts.symbol);
  const slot = currentSnapshotSlot();

  const broker = resolveBroker();
  const available = (
    forceDemo || !broker.ready ? demoExpiries() : await broker.listExpiries(symbol)
  ).map(canonicalExpiry);
  const today = formatISTDate(slot);
  const expiryLabel =
    (expiryParam && canonicalExpiry(expiryParam)) ||
    pickWeeklyExpiryForDate(today, available, symbol) ||
    nearestDemoExpiry();

  const existing = await prisma.oiSnapshot.findUnique({
    where: { symbol_timestamp: { symbol, timestamp: slot } },
    include: { strikes: true },
  });

  let chain =
    forceDemo || !broker.ready
      ? null
      : await broker.fetchOiChain(symbol, 21, expiryLabel);
  if (!chain) chain = demoChain(slot.getTime(), expiryLabel, demoOptsFor(symbol));

  const previous = await prisma.oiSnapshot.findFirst({
    where: { symbol, timestamp: { lt: slot } },
    orderBy: { timestamp: "desc" },
    include: { strikes: true },
  });

  const prevForDelta =
    previous && expiriesMatch(previous.expiry, expiryLabel) ? previous : null;

  const computed = computeSnapshot(
    chain.spot,
    chain.legs,
    chain.expiry,
    chain.atmStrike,
    prevForDelta
      ? {
          pcr: prevForDelta.pcr,
          niftySpot: prevForDelta.niftySpot,
          netOiFlow: prevForDelta.netOiFlow,
          totalCallOi: prevForDelta.totalCallOi,
          totalPutOi: prevForDelta.totalPutOi,
        }
      : null
  );

  const data = {
    symbol,
    niftySpot: computed.niftySpot,
    totalCallOi: computed.totalCallOi,
    totalPutOi: computed.totalPutOi,
    callOiChange: computed.callOiChange,
    putOiChange: computed.putOiChange,
    netOiFlow: computed.netOiFlow,
    netOiFlowPct: computed.netOiFlowPct,
    pcr: computed.pcr,
    pcrChange: computed.pcrChange,
    spotMove: computed.spotMove,
    spotMovePct: computed.spotMovePct,
    bullScore: computed.bullScore,
    bearScore: computed.bearScore,
    marketBias: computed.marketBias,
    expiry: canonicalExpiry(expiryLabel),
    atmStrike: computed.atmStrike,
    source: chain.source,
  };

  const snapshot = existing
    ? await prisma.oiSnapshot.update({
        where: { symbol_timestamp: { symbol, timestamp: slot } },
        data,
      })
    : await prisma.oiSnapshot.create({
        data: { timestamp: slot, ...data },
      });

  await upsertStrikes(
    snapshot.id,
    chain.legs,
    prevForDelta?.strikes?.map((s) => ({
      strike: s.strike,
      callOi: s.callOi,
      putOi: s.putOi,
    }))
  );

  await collectStraddle(expiryLabel, forceDemo, symbol).catch(() => null);

  return {
    status: existing ? "updated" : "created",
    snapshot,
    expiry: canonicalExpiry(expiryLabel),
    symbol,
    marketOpen: isMarketOpen(),
  };
}

export async function seedDemoDay(dateStr?: string, expiry?: string, opts: SeedOpts = {}) {
  const force = opts.force !== false;
  const symbol = parseOiSymbol(opts.symbol);
  const { demoChain } = await import("./firstock");
  const { todaySlots, slotsForDate } = await import("./market-hours");

  const range = dateStr ? dayRangeUTCForDate(dateStr) : dayRangeUTC();
  const slots = dateStr ? slotsForDate(dateStr) : todaySlots();
  const expiryLabel = canonicalExpiry(
    expiry ||
      (dateStr
        ? nearestDemoExpiry(new Date(`${dateStr}T12:00:00Z`))
        : nearestDemoExpiry())
  );

  if (force) {
    await prisma.oiSnapshot.deleteMany({
      where: { symbol, timestamp: { gte: range.start, lte: range.end } },
    });
  }

  let prev: {
    pcr: number;
    niftySpot: number;
    netOiFlow: number;
    totalCallOi: number;
    totalPutOi: number;
  } | null = null;
  let prevStrikes: { strike: number; callOi: number; putOi: number }[] | null = null;
  let count = 0;
  let skipped = 0;
  const dOpts = demoOptsFor(symbol);

  for (const slot of slots) {
    const exists = await prisma.oiSnapshot.findUnique({
      where: { symbol_timestamp: { symbol, timestamp: slot } },
      include: { strikes: true },
    });

    if (exists && !force) {
      if (!expiriesMatch(exists.expiry, expiryLabel)) {
        skipped++;
        continue;
      }
      if (!exists.strikes.length) {
        const chain = demoChain(slot.getTime(), expiryLabel, dOpts);
        await upsertStrikes(exists.id, chain.legs, prevStrikes);
      }
      prev = {
        pcr: exists.pcr,
        niftySpot: exists.niftySpot,
        netOiFlow: exists.netOiFlow,
        totalCallOi: exists.totalCallOi,
        totalPutOi: exists.totalPutOi,
      };
      prevStrikes = exists.strikes.map((s) => ({
        strike: s.strike,
        callOi: s.callOi,
        putOi: s.putOi,
      }));
      skipped++;
      continue;
    }

    const chain = demoChain(slot.getTime(), expiryLabel, dOpts);
    const computed = computeSnapshot(chain.spot, chain.legs, chain.expiry, chain.atmStrike, prev);
    const created = await prisma.oiSnapshot.create({
      data: {
        timestamp: slot,
        symbol,
        niftySpot: computed.niftySpot,
        totalCallOi: computed.totalCallOi,
        totalPutOi: computed.totalPutOi,
        callOiChange: computed.callOiChange,
        putOiChange: computed.putOiChange,
        netOiFlow: computed.netOiFlow,
        netOiFlowPct: computed.netOiFlowPct,
        pcr: computed.pcr,
        pcrChange: computed.pcrChange,
        spotMove: computed.spotMove,
        spotMovePct: computed.spotMovePct,
        bullScore: computed.bullScore,
        bearScore: computed.bearScore,
        marketBias: computed.marketBias,
        expiry: expiryLabel,
        atmStrike: computed.atmStrike,
        source: "demo",
      },
    });
    await upsertStrikes(created.id, chain.legs, prevStrikes);
    prev = {
      pcr: computed.pcr,
      niftySpot: computed.niftySpot,
      netOiFlow: computed.netOiFlow,
      totalCallOi: computed.totalCallOi,
      totalPutOi: computed.totalPutOi,
    };
    prevStrikes = strikesFromLegs(chain.legs, prevStrikes).map((s) => ({
      strike: s.strike,
      callOi: s.callOi,
      putOi: s.putOi,
    }));
    count++;
  }

  return {
    date: dateStr || "today",
    expiry: expiryLabel,
    symbol,
    seeded: count,
    skipped,
    totalSlots: slots.length,
    forced: force,
  };
}

/** Backfill strike rows for snapshots missing them */
export async function backfillStrikes(dateStr?: string, expiry?: string, symbolRaw?: string) {
  const { demoChain } = await import("./firstock");
  const symbol = parseOiSymbol(symbolRaw);
  const range = dateStr ? dayRangeUTCForDate(dateStr) : null;
  const where = {
    symbol,
    ...(range ? { timestamp: { gte: range.start, lte: range.end } } : {}),
  };

  const snaps = await prisma.oiSnapshot.findMany({
    where,
    include: { strikes: true },
    orderBy: { timestamp: "asc" },
  });

  let count = 0;
  let prevStrikes: { strike: number; callOi: number; putOi: number }[] | null = null;
  const dOpts = demoOptsFor(symbol);
  for (const snap of snaps) {
    if (expiry && !expiriesMatch(snap.expiry, expiry)) continue;
    if (snap.strikes.length) {
      prevStrikes = snap.strikes.map((s) => ({
        strike: s.strike,
        callOi: s.callOi,
        putOi: s.putOi,
      }));
      continue;
    }
    const chain = demoChain(snap.timestamp.getTime(), snap.expiry || undefined, dOpts);
    await upsertStrikes(snap.id, chain.legs, prevStrikes);
    prevStrikes = strikesFromLegs(chain.legs, prevStrikes).map((s) => ({
      strike: s.strike,
      callOi: s.callOi,
      putOi: s.putOi,
    }));
    count++;
  }
  return count;
}
