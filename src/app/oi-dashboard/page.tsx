import { DashboardClient } from "@/components/DashboardClient";
import { prisma } from "@/lib/db";
import { dayRangeUTC } from "@/lib/market-hours";
import { dayAnalytics, buildProbabilityTables } from "@/lib/statistics";

export const dynamic = "force-dynamic";

async function loadDashboard() {
  try {
    const { start, end } = dayRangeUTC();
    const snapshots = await prisma.oiSnapshot.findMany({
      where: { timestamp: { gte: start, lte: end } },
      orderBy: { timestamp: "asc" },
    });
    const latest = snapshots[snapshots.length - 1] || null;
    return {
      snapshots,
      latest,
      analytics: dayAnalytics(snapshots),
      probabilities: buildProbabilityTables(snapshots),
      count: snapshots.length,
    };
  } catch {
    return null;
  }
}

export default async function OiDashboardPage() {
  const initial = await loadDashboard();
  return <DashboardClient initial={initial} />;
}
