import type { Harvest } from "./operations-types";

export const REFACTION_STANDARD = {
  hampaPct: 6,
  waterPct: 26,
  cvlPct: 0,
  greenPct: 0,
  sackKgPerUnit: 1.5,
} as const;

export type RefactionResult = {
  hampaKg: number;
  waterKg: number;
  cvlKg: number;
  greenKg: number;
  totalQualityPct: number;
  qualityKg: number;
  sackKg: number;
  netKg: number;
  valueRupiah: number | null;
};

type RefactionInput = Pick<Harvest, "actualKg" | "hampaPct" | "waterPct" | "cvlPct" | "greenPct" | "sackCount" | "pricePerKg" | "refactionVersion">;

export function calculateRefaction(harvest: RefactionInput): RefactionResult | null {
  const { actualKg, hampaPct, waterPct, cvlPct, greenPct, sackCount, pricePerKg } = harvest;
  if (actualKg === null || hampaPct === null || waterPct === null ||
      cvlPct === null || greenPct === null || sackCount === null) {
    return null;
  }

  const excessHampaPct = Math.max(0, hampaPct - REFACTION_STANDARD.hampaPct);
  const excessWaterPct = Math.max(0, waterPct - REFACTION_STANDARD.waterPct);
  const excessCvlPct = Math.max(0, cvlPct - REFACTION_STANDARD.cvlPct);
  const excessGreenPct = Math.max(0, greenPct - REFACTION_STANDARD.greenPct);
  const totalQualityPct = excessHampaPct + excessWaterPct + excessCvlPct + excessGreenPct;
  const sackKg = sackCount * REFACTION_STANDARD.sackKgPerUnit;
  const priorRule = harvest.refactionVersion === 1;
  const qualityBaseKg = priorRule ? actualKg : Math.max(0, actualKg - sackKg);
  const uncappedQualityKg = qualityBaseKg * totalQualityPct / 100;
  const qualityKg = priorRule ? uncappedQualityKg : Math.floor(Math.round(uncappedQualityKg * 1e9) / 1e9);
  const netKg = Math.max(0, priorRule ? actualKg - qualityKg - sackKg : qualityBaseKg - qualityKg);

  return {
    hampaKg: qualityBaseKg * excessHampaPct / 100,
    waterKg: qualityBaseKg * excessWaterPct / 100,
    cvlKg: qualityBaseKg * excessCvlPct / 100,
    greenKg: qualityBaseKg * excessGreenPct / 100,
    totalQualityPct,
    qualityKg,
    sackKg,
    netKg,
    valueRupiah: pricePerKg === null ? null : netKg * pricePerKg,
  };
}
