import type { Harvest, Inspection, Monitoring, Plot, Registry, Season } from "./operations-types";

type PlotProgress = {
  status: "on-progress" | "selesai" | "belum-dimulai";
  label: string;
  season: Season | undefined;
  paymentPending?: boolean;
  debtOutstanding?: number;
};

export type ForecastRow = {
  plot: Plot;
  season: Season | null;
  date: string;
  expectedKg: number | null;
};

export function latestInspections(monitoring: Monitoring): Map<string, Inspection> {
  const latest = new Map<string, Inspection>();
  for (const inspection of monitoring.inspections) {
    const previous = latest.get(inspection.plotId);
    if (!previous || inspection.date > previous.date) latest.set(inspection.plotId, inspection);
  }
  return latest;
}

function plansForPlot(plotId: string, harvests: Harvest[]) {
  return harvests.filter((harvest) => harvest.plotId === plotId && harvest.actualKg === null);
}

function belongsToSeason(harvest: Harvest, plotId: string, season?: Season) {
  return harvest.plotId === plotId && (
    !season || harvest.seasonId === season.id || (!harvest.seasonId && harvest.date >= season.startDate)
  );
}

export function plotProgress(plotId: string, monitoring: Monitoring): PlotProgress {
  const season = monitoring.seasons
    .filter((item) => item.plotId === plotId && item.stage !== "batal")
    .reduce<Season | undefined>(
      (previous, item) => !previous || item.startDate > previous.startDate ? item : previous, undefined,
    );
  const harvests = monitoring.harvests.filter((harvest) => belongsToSeason(harvest, plotId, season));
  const actualHarvests = harvests.filter((harvest) => harvest.actualKg !== null);
  const unsettled = actualHarvests.some((harvest) => {
    const settlement = monitoring.settlements?.find((item) => item.harvestId === harvest.id);
    return settlement?.remainingAmount !== 0;
  });
  const debtOutstanding = monitoring.loans
    .filter((loan) => loan.plotId === plotId && loan.payment === "utang")
    .reduce((total, loan) => {
      const remaining = loan.quantity * loan.unitPrice - loan.paidAmount - (loan.settledFromHarvest ?? 0);
      return total + Math.max(0, Math.round(remaining * 100) / 100);
    }, 0);
  if (actualHarvests.some((harvest) => (harvest.actualKg ?? 0) > 0) &&
      !unsettled && debtOutstanding === 0 && harvests.every((harvest) => harvest.actualKg !== null)) {
    return { status: "selesai", label: "Selesai", season };
  }
  if (season || harvests.length > 0 || debtOutstanding > 0 ||
      monitoring.inspections.some((entry) => entry.plotId === plotId)) {
    return { status: "on-progress", label: "On progress", season, paymentPending: unsettled, debtOutstanding };
  }
  return { status: "belum-dimulai", label: "Belum dimulai", season };
}

export function harvestForecast(registry: Registry, monitoring: Monitoring, today: string): ForecastRow[] {
  const rows: ForecastRow[] = [];
  for (const plot of registry.plots) {
    const { season, status } = plotProgress(plot.id, monitoring);
    if (status === "selesai" || season?.stage === "selesai") continue;
    const plans = plansForPlot(plot.id, monitoring.harvests)
      .filter((plan) => belongsToSeason(plan, plot.id, season))
      .sort((a, b) => Number(a.date < today) - Number(b.date < today) || a.date.localeCompare(b.date));
    if (!season && !plans.length) continue;

    const plan = plans[0];
    const realizedKg = season ? monitoring.harvests
      .filter((harvest) => belongsToSeason(harvest, plot.id, season))
      .reduce((sum, harvest) => sum + (harvest.actualKg ?? 0), 0) : 0;
    const expectedKg = season?.expectedKg != null
      ? Math.max(0, season.expectedKg - realizedKg)
      : plan?.expectedKg ?? null;
    if (!plan && realizedKg > 0 && (expectedKg === null || expectedKg === 0)) continue;
    rows.push({
      plot,
      season: season ?? null,
      date: plan?.date ?? season?.expectedHarvestDate ?? "",
      expectedKg,
    });
  }
  return rows.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.plot.name.localeCompare(b.plot.name, "id"));
}
