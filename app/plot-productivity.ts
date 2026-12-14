import { calculateRefaction } from "./harvest-refaction";
import type { Harvest, Monitoring, Plot } from "./operations-types";

export const DEFAULT_PRODUCTIVITY_RADIUS_KM = 2;
const EARTH_RADIUS_KM = 6371.0088;

export type ProductivityPeriod = {
  id: string;
  date: string;
  netKg: number;
  kgPerHa: number;
  variety?: string | null;
  recordCount: number;
  seasonId?: string | null;
};

export type PlotProductivity = {
  periods: ProductivityPeriod[];
  latest?: ProductivityPeriod;
  previous?: ProductivityPeriod;
  changeKgPerHa: number | null;
  changePct: number | null;
};

export type HarvestProductivity = {
  harvestId: string;
  date: string;
  jam: string;
  netKg: number;
  kgPerHa: number | null;
};

type PeriodGroup = Omit<ProductivityPeriod, "kgPerHa"> & { latestTime: string; startDate: string };
type LocatedPlot = Plot & { latitude: number; longitude: number };
type NearbySample = { plot: Plot; period: ProductivityPeriod; distanceKm: number };

function validDate(date: string): boolean {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = new Date(date + "T00:00:00Z");
  return Number.isFinite(day.valueOf()) && day.toISOString().slice(0, 10) === date;
}

function knownTime(time?: string): string {
  return time && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : "";
}

function usableArea(area: number): boolean {
  return Number.isFinite(area) && area > 0;
}

function perHectare(netKg: number, area: number): number | null {
  if (!usableArea(area)) return null;
  const kgPerHa = netKg / area;
  return Number.isFinite(kgPerHa) ? kgPerHa : null;
}

function weighedNetKg(harvest: Harvest): number | null {
  if (harvest.actualKg == null || !Number.isFinite(harvest.actualKg) || harvest.actualKg < 0 || !validDate(harvest.date)) return null;
  const netKg = calculateRefaction(harvest)?.netKg;
  return netKg !== undefined && Number.isFinite(netKg) ? netKg : null;
}

export function plotProductivity(plot: Plot, monitoring: Monitoring): PlotProductivity {
  const periods: ProductivityPeriod[] = [];
  if (!usableArea(plot.area)) return { periods, changeKgPerHa: null, changePct: null };

  const seasons = new Map(monitoring.seasons.filter((season) => season.plotId === plot.id).map((season) => [season.id, season]));
  const groups = new Map<string, PeriodGroup>();
  for (const harvest of monitoring.harvests) {
    if (harvest.plotId !== plot.id) continue;
    const netKg = weighedNetKg(harvest);
    if (netKg === null) continue;

    const seasonId = harvest.seasonId || null;
    const id = seasonId ? "season:" + seasonId : "date:" + harvest.date;
    const harvestTime = knownTime(harvest.jam);
    const group = groups.get(id);
    if (group) {
      group.netKg += netKg;
      group.recordCount += 1;
      if (harvest.date > group.date || (harvest.date === group.date && harvestTime > group.latestTime)) {
        group.date = harvest.date;
        group.latestTime = harvestTime;
      }
      continue;
    }

    const season = seasonId ? seasons.get(seasonId) : undefined;
    groups.set(id, {
      id, date: harvest.date, netKg, recordCount: 1, seasonId, variety: season?.variety ?? null,
      startDate: season?.startDate ?? "", latestTime: harvestTime,
    });
  }

  const sorted = [...groups.values()].sort((a, b) => a.date.localeCompare(b.date) ||
    a.latestTime.localeCompare(b.latestTime) || a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
  for (const { id, date, netKg, variety, recordCount, seasonId } of sorted) {
    const kgPerHa = perHectare(netKg, plot.area);
    if (kgPerHa !== null) periods.push({ id, date, netKg, kgPerHa, variety, recordCount, seasonId });
  }

  const latest = periods.at(-1);
  const previous = periods.at(-2);
  const changeKgPerHa = latest && previous ? latest.kgPerHa - previous.kgPerHa : null;
  const percent = changeKgPerHa !== null && previous && previous.kgPerHa > 0
    ? (changeKgPerHa / previous.kgPerHa) * 100 : null;
  const changePct = percent !== null && Number.isFinite(percent) ? percent : null;
  return { periods, latest, previous, changeKgPerHa, changePct };
}

export function priorHarvestProductivity(
  plot: Plot, harvests: readonly Harvest[], before: { date: string; id?: string; jam?: string },
): HarvestProductivity | undefined {
  if (!validDate(before.date)) return undefined;
  const beforeTime = knownTime(before.jam);
  let previous: HarvestProductivity | undefined;

  for (const harvest of harvests) {
    if (harvest.plotId !== plot.id || harvest.id === before.id || harvest.date > before.date) continue;
    const jam = knownTime(harvest.jam);
    if (harvest.date === before.date && (!jam || !beforeTime || jam >= beforeTime)) continue;
    const netKg = weighedNetKg(harvest);
    if (netKg === null) continue;
    if (previous && (harvest.date < previous.date || (harvest.date === previous.date && jam < previous.jam))) continue;
    if (previous && harvest.date === previous.date && jam === previous.jam && harvest.id < previous.harvestId) continue;

    previous = { harvestId: harvest.id, date: harvest.date, jam, netKg, kgPerHa: perHectare(netKg, plot.area) };
  }
  return previous;
}

function located(plot: Plot): plot is LocatedPlot {
  const { latitude, longitude } = plot;
  return latitude !== null && longitude !== null && Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

function distanceKm(a: LocatedPlot, b: LocatedPlot): number {
  const radians = Math.PI / 180;
  const aLatitude = a.latitude * radians;
  const bLatitude = b.latitude * radians;
  const deltaLongitude = (a.longitude - b.longitude) * radians;
  const haversine = Math.sin((aLatitude - bLatitude) / 2) ** 2
    + Math.cos(aLatitude) * Math.cos(bLatitude) * Math.sin(deltaLongitude / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export function nearbyProductivity(
  center: Plot, plots: readonly Plot[], productivity: ReadonlyMap<string, PlotProductivity>, radiusKm = DEFAULT_PRODUCTIVITY_RADIUS_KM,
): { averageKgPerHa: number | null; plotCount: number; plots: NearbySample[] } {
  const samples: NearbySample[] = [];
  if (!located(center) || !Number.isFinite(radiusKm) || radiusKm < 0) {
    return { averageKgPerHa: null, plotCount: 0, plots: samples };
  }

  const plotsById = new Map(plots.map((plot) => [plot.id, plot]));
  plotsById.set(center.id, center);
  let netKg = 0;
  let hectares = 0;
  for (const plot of plotsById.values()) {
    const period = productivity.get(plot.id)?.latest;
    if (!period || !usableArea(plot.area) || !located(plot)) continue;
    const distance = distanceKm(center, plot);
    if (distance > radiusKm) continue;

    samples.push({ plot, period, distanceKm: distance });
    netKg += period.netKg;
    hectares += plot.area;
  }
  samples.sort((a, b) => a.distanceKm - b.distanceKm || a.plot.id.localeCompare(b.plot.id));
  return { averageKgPerHa: perHectare(netKg, hectares), plotCount: samples.length, plots: samples };
}
