export type FarmerStatus = "aktif" | "nonaktif";
export type PlotStatus = "organik" | "konversi" | "belum-diverifikasi";

export type Farmer = {
  createdBy?: string;
  id: string;
  code: string;
  name: string;
  village: string;
  district: string;
  phone: string;
  address: string;
  status: FarmerStatus;
  notes: string;
};

export type Plot = {
  createdBy?: string;
  id: string;
  code: string;
  farmerId: string;
  ownerId: string | null;
  name: string;
  village: string;
  district: string;
  area: number;
  status: PlotStatus;
  latitude: number | null;
  longitude: number | null;
  notes: string;
};

export type Registry = { farmers: Farmer[]; plots: Plot[] };

export const STAGE_LABELS = {
  persiapan: "Persiapan lahan",
  semai: "Persemaian",
  tanam: "Tanam",
  vegetatif: "Vegetatif",
  generatif: "Generatif",
  "siap-panen": "Siap panen",
  selesai: "Selesai panen",
  batal: "Batal",
} as const;

export type Stage = keyof typeof STAGE_LABELS;

export type Season = {
  createdBy?: string;
  id: string;
  plotId: string;
  startDate: string;
  stage: Stage;
  expectedHarvestDate: string;
  variety?: string | null;
  varietyDays?: number | null;
  harvestAdjustmentDays?: number;
  productivityKgHa?: number | null;
  damagePct?: number | null;
  expectedKg?: number | null;
  notes: string;
};

export type InspectionFinding = "umum" | "air" | "gulma" | "opt" | "nutrisi" | "siap-panen";

export type SaprodiRecommendation = {
  id: string;
  item: string;
  quantity: number;
  unit: string;
  detail?: string;
};

export type Inspection = {
  createdBy?: string;
  id: string;
  plotId: string;
  date: string;
  condition: "baik" | "perlu-perhatian" | "kritis";
  finding?: InspectionFinding;
  seasonId?: string | null;
  damagePct?: number | null;
  approved?: string[];
  recommendations?: SaprodiRecommendation[];
  notes: string;
  photoUrl: string;
};

export type Loan = {
  createdBy?: string;
  id: string;
  plotId: string | null;
  farmerId: string;
  inspectionId?: string | null;
  recommendationId?: string | null;
  date: string;
  item: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  payment: "tunai" | "utang";
  paidAmount: number;
  settledFromHarvest?: number;
  notes: string;
};

export type Harvest = {
  createdBy?: string;
  id: string;
  plotId: string;
  seasonId: string;
  date: string;
  jam: string;
  responsible: string;
  pic: string;
  vehicle: string;
  laborCost?: number;
  transportCost?: number;
  otherCosts?: { name: string; amount: number }[];
  expectedKg: number | null;
  actualKg: number | null;
  pricePerKg: number | null;
  hampaPct: number | null;
  waterPct: number | null;
  sackCount: number | null;
  cvlPct: number | null;
  greenPct: number | null;
  receiptNumber?: string;
  receiptUrl?: string;
  refactionVersion?: 1 | 2;
  notes: string;
};

export type HarvestSettlement = {
  harvestId: string;
  payableAmount: number | null;
  remainingAmount: number | null;
};

export type Monitoring = {
  seasons: Season[];
  inspections: Inspection[];
  loans: Loan[];
  harvests: Harvest[];
  settlements?: HarvestSettlement[];
};

export type MonitoringKind = "seasons" | "inspections" | "loans" | "harvests";
export type SaveMonitoring = (kind: MonitoringKind, data: object | FormData, id?: string) => Promise<void>;
export type DeleteMonitoring = (kind: MonitoringKind, id: string) => Promise<void>;

const jakartaDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jakarta",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function jakartaToday(): string {
  const parts = jakartaDate.formatToParts(new Date());
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("-");
}

export function relativeDays(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

export function isActiveSeason(season: Season): boolean {
  return season.stage !== "selesai" && season.stage !== "batal";
}
