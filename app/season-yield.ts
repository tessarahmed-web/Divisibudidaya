export function seasonYieldPotential(areaHa: number, productivityKgHa: number, damagePct?: number | null): number {
  return areaHa * productivityKgHa * (100 - (damagePct ?? 0)) / 100;
}
