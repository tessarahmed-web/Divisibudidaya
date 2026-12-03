import { relativeDays } from "./operations-types";
import type { Season } from "./operations-types";

export function daysAfterPlanting(startDate: string, date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const days = relativeDays(startDate, date);
  return Number.isFinite(days) ? days : null;
}

export function plantingAge(season: Season | undefined, date: string): string {
  if (!season) return "Belum ada tanggal tanam";
  if (season.stage === "batal") return "—";
  if (season.stage === "selesai") return "Sudah panen";
  const days = daysAfterPlanting(season.startDate, date);
  if (days === null) return "Belum ada tanggal tanam";
  if (days < 0) return `Tanam ${-days} hari lagi`;
  if (season.stage === "persiapan" || season.stage === "semai") return "Belum ditanam";
  return `${days} HST`;
}

export function seasonForObservation(seasons: Season[], plotId: string, date: string): Season | undefined {
  if (!plotId || !date) return undefined;
  const plotSeasons = seasons.filter((season) => season.plotId === plotId && season.stage !== "batal");
  const previous = plotSeasons.reduce<Season | undefined>((latest, season) => {
    if (season.startDate > date) return latest;
    return !latest || season.startDate > latest.startDate ? season : latest;
  }, undefined);
  if (previous && (previous.stage !== "selesai" || !previous.expectedHarvestDate || date <= previous.expectedHarvestDate)) return previous;

  const upcoming = plotSeasons.reduce<Season | undefined>((earliest, season) => {
    if (season.startDate <= date) return earliest;
    return !earliest || season.startDate < earliest.startDate ? season : earliest;
  }, undefined);
  return upcoming ?? previous;
}
