import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

const api = {};
runInNewContext(readFileSync(new URL("./Code.gs", import.meta.url), "utf8"), api);

function fixture() {
  const plotId = randomUUID(), farmerId = randomUUID();
  const rows = { plots: [{ id: plotId, farmer_id: farmerId, area: 2 }], farmers: [{ id: farmerId }],
    seasons: [], inspections: [], loans: [], harvests: [], harvest_payments: [] };
  const db = { all: table => rows[table], get: (table, id) => rows[table].find(row => row.id === id) };
  const fields = (table, input, old) => api.monitoringFields(db, table,
    { plotId, farmerId, date: "2026-01-01", ...input }, old);
  return { db, rows, fields, farmerId, plotId };
}

test("Forecast, latest damage, weighing snapshot and legacy costs", () => {
  const { db, rows, fields } = fixture();
  const season = { id: randomUUID(), ...fields("seasons", { startDate: "2026-01-01", stage: "tanam",
    varietyDays: 100, harvestAdjustmentDays: -10, productivityKgHa: 5000 }) };
  rows.seasons.push(season);
  assert.equal(season.expected_harvest_date, "2026-04-01");
  const seasonId = season.id;
  for (const [date, damagePct] of [["2026-01-01", "20"], ["2026-01-02", "10"]])
    rows.inspections.push(fields("inspections", { seasonId, date, damagePct, condition: "baik" }));
  assert.equal(api.publicSeason(season, db).expectedKg, 9000);
  assert.equal(api.publicSeason({ expected_kg: 700 }, db).expectedKg, 700);
  const weighed = fields("harvests", { seasonId, actualKg: 8000 }, { labor_cost: 50, actual_kg: null });
  assert.equal(weighed.labor_cost, 50);
  season.productivity_kg_ha = 6000;
  assert.equal(fields("harvests", { seasonId, actualKg: 8100 }, weighed).expected_kg, 9000);
  assert.throws(() => api.checkSeasonLinks(db, seasonId));
});

test("Recommendation can only be verified once and cannot then be removed", () => {
  const { rows, fields } = fixture();
  const rec = { id: randomUUID(), item: "Pupuk organik", quantity: 2 };
  const inspection = { id: randomUUID(), ...fields("inspections", { condition: "baik", recommendations: JSON.stringify([rec]) }) };
  rows.inspections.push(inspection);
  const input = { inspectionId: inspection.id, recommendationId: rec.id, item: rec.item,
    quantity: 2, unitPrice: 5000, paidAmount: 0, payment: "utang" };
  const loan = fields("loans", input);
  assert.equal(loan.unit, "Kg");
  rows.loans.push({ id: randomUUID(), ...loan });
  assert.throws(() => fields("loans", input), { status: 409, message: /sudah diverifikasi/ });
  assert.throws(() => fields("inspections", { condition: "baik", recommendations: "[]" }, inspection), { status: 409, message: /diverifikasi/ });
});

test("Only the selected farmer can repay their debts across plots", () => {
  const { rows, db, fields, farmerId, plotId } = fixture();
  const h = { id: randomUUID(), plot_id: plotId, actual_kg: 50, price_per_kg: 5000,
    hampa_pct: 0, water_pct: 0, green_pct: 0, cvl_pct: 0, sack_count: 0 };
  rows.harvests.push(h);
  const loan = fields("loans", { plotId: null, item: "Nematoda", quantity: 2, unitPrice: 5000, paidAmount: 0, payment: "utang" });
  const foreign = randomUUID();
  rows.loans.push({ ...loan, id: randomUUID() }, { ...loan, id: randomUUID(), plot_id: randomUUID() },
    { ...loan, id: foreign, farmer_id: randomUUID() });
  const details = api.paymentDetails(db, h.id);
  assert.equal(details.loans.length, 2);
  assert.ok(details.loans.every(l => l.farmerId === farmerId));
  assert.throws(() => api.createPayment(db, { id: randomUUID(), harvestId: h.id, farmerId,
    cashAmount: 0, deductions: [{ loanId: foreign, amount: 1 }] }), { status: 409, message: /petani penerima/ });
});
