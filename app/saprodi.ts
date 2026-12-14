export const SEED_VARIETIES = [
  "Benih A3 Merah",
  "Benih A2 Merah",
  "Benih Berlian putih",
  "Benih hitam pekat",
  "Benih hitam melik",
  "Benih Unggul nasional",
] as const;

const LITER_PRODUCTS = [
  "Coryne",
  "Pseudonomas fluorescence",
  "Vertylisium",
  "Metarizium",
  "Beuveria",
  "Pasmapan",
] as const;

export const SAPRODI_ITEMS = [
  ...SEED_VARIETIES,
  "Pupuk organik",
  ...LITER_PRODUCTS,
  "Nematoda",
  "Lainnya",
] as const;

const saprodiUnits = new Map<string, string>([
  ...SEED_VARIETIES.map((item) => [item, "Kg"] as const),
  ["Pupuk organik", "Kg"],
  ...LITER_PRODUCTS.map((item) => [item, "Liter"] as const),
  ["Nematoda", "Sachet"],
]);

export function saprodiUnit(item: string): string | undefined {
  return saprodiUnits.get(item.trim());
}
