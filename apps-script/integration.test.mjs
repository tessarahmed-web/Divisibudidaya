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

function accessFixture() {
  const data = {};
  const sheet = name => {
    const rows = data[name] ??= [];
    const range = (r,c,h,w) => ({
      setValues(values) {
        values.forEach((row,i) => row.forEach((item,j) => (rows[r+i-1] ??= [])[c+j-1] = item));
        return this;
      },
      getValues: () => rows.slice(r-1,r-1+h).map(row => row.slice(c-1,c-1+w)),
      setNumberFormats() { return this; }, setFontWeight() { return this; }
    });
    return { getLastColumn: () => rows[0]?.length || 0, getMaxColumns: () => 50,
      getLastRow: () => rows.length, getRange: range, setFrozenRows() {},
      getDataRange: () => ({ getValues: () => rows.map(row => [...row]) }),
      deleteRow: i => rows.splice(i-1,1) };
  };
  const context = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: name => data[name] && sheet(name), insertSheet: sheet }) },
    Utilities: { getUuid: randomUUID, formatDate: d => d.toISOString() }
  };
  runInNewContext(readFileSync(new URL("./Code.gs", import.meta.url), "utf8"), context);
  const call = (role, method, path, body, id = "LAP01") => context.handleApi({ user: { role, id, nama: id }, method, path: "/api/" + path, body });
  return { context, call };
}

test("Viewer, field and finance permissions are enforced at API level", () => {
  const {call} = accessFixture();
  assert.equal(call("viewer","GET","overview").data.plots,0);
  for (const role of ["viewer","field","finance","unknown"]) {
    for (const path of ["activity","accounts"]) assert.throws(() => call(role,"GET",path), { status:403 });
    assert.throws(() => call(role,"DELETE","farmers/" + randomUUID()), { status:403 });
  }
  assert.throws(() => call("viewer","GET","registry"), { status:403 });
  assert.throws(() => call("viewer","POST","farmers",{}), { status:403 });
  assert.throws(() => call("finance","POST","plots",{}), { status:403 });
  assert.throws(() => call("field","POST","loans",{}), { status:403 });
  assert.throws(() => call("field","GET","harvest-payments"), { status:403 });
  assert.throws(() => call("field","POST","harvests",{pricePerKg:1}), { status:403 });
  assert.equal(call("field","GET","monitoring").data.loans.length,0);
});

test("Server records the actual creator, editor and deleting admin", () => {
  const {context,call} = accessFixture();
  const farmer = {name:"Uji", village:"Test", district:"Test", status:"aktif", created_by:"ADMIN01"};
  const id = call("field","POST","farmers",farmer).data.id;
  assert.throws(() => call("field","PATCH","farmers/"+id,farmer,"LAP02"),{status:403});
  call("field","PATCH","farmers/"+id,farmer);
  call("admin","PATCH","farmers/"+id,farmer,"ADMIN01");
  const row = new context.Db().get("farmers",id);
  assert.equal(row.created_by,"LAP01");
  assert.equal(row.updated_by,"ADMIN01");
  call("admin","DELETE","farmers/"+id,undefined,"ADMIN02");
  const log = call("admin","GET","activity").data;
  assert.equal(log.length,4);
  assert.equal(log[0].pengguna,"ADMIN02");
  assert.equal(log[0].aksi,"Hapus");
});

test("Account updates revoke sessions and never return PINs", () => {
  const {context,call} = accessFixture();
  context.hashPin = () => "h:test";
  const body = {id:"LAP02",nama:"Test",role:"field",active:true,pin:"12345678"};
  const result = call("admin","POST","accounts",body,"ADMIN01");
  assert.equal("pin" in result.data[0],false);
  const row = new context.Db().get("users",body.id);
  const session = {id:row.id,role:row.role,revision:row.revision,exp:Date.now()+10000};
  context.sign = () => "test";
  context.Utilities.base64DecodeWebSafe = s => s;
  context.Utilities.newBlob = () => ({getDataAsString:()=>JSON.stringify(session)});
  assert.equal(context.verifyToken("body.test").role,"field");
  call("admin","POST","accounts",{...body,edit:true},"ADMIN01");
  assert.throws(() => context.verifyToken("body.test"),{status:401});
  session.revision = new context.Db().get("users",body.id).revision;
  call("admin","POST","accounts",{...body,edit:true,active:false},"ADMIN01");
  assert.throws(() => context.verifyToken("body.test"),{status:401});
});
