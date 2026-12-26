import test from "node:test";
import assert from "node:assert/strict";
import { simulationSource } from "./simulation-build.js";

const {simulate} = await import("data:text/javascript;base64," + Buffer.from(simulationSource()).toString("base64"));
function tab() {
  const values = new Map([["production-token","unchanged"]]);
  const storage = {getItem:k=>values.get(k), setItem:(k,v)=>values.set(k,v)};
  function api(role, path, body, method=body?"POST":"GET", query={}) {
    return simulate({path:"/api/"+path,method,body,query},
      {id:"SIM-"+role.toUpperCase(), role, nama:"Latihan"}, storage, "practice");
  }
  return {api,values,storage};
}

test("Practice data survives role changes, stays in one tab and resets independently", () => {
  const {api,values}=tab();
  assert.equal(api("viewer","overview").data.farmers,3);
  assert.equal(api("viewer","registry").status,403);
  assert.equal(api("admin","accounts").status,403);
  const body={name:"Latihan",village:"Contoh",district:"Contoh",status:"aktif"};
  const created=api("field","farmers",body);
  assert.equal(created.status,201);
  assert.equal(created.data.createdBy,"SIM-FIELD");
  assert.equal(api("finance","registry").data.farmers.length,4);
  assert.equal(tab().api("viewer","overview").data.farmers,3);
  assert.equal(api("finance","farmers/"+created.data.id,body,"DELETE").status,403);
  values.delete("practice");
  assert.equal(api("viewer","overview").data.farmers,3);
  assert.equal(values.get("production-token"),"unchanged");
});

test("Simulated transactions use the same permissions and settlement rules", () => {
  const {api}=tab();
  const field=api("field","monitoring").data;
  assert.equal(field.loans.length,0);
  assert.ok(field.harvests.every(x=>x.pricePerKg===null));
  const m=api("finance","monitoring").data;
  const h=m.harvests.find(h=>h.actualKg);
  const loan=m.loans[0];
  const detail=api("finance","harvest-payments",undefined,"GET",{harvestId:h.id}).data;
  assert.equal(detail.loanFarmerId,loan.farmerId);
  const payment={id:crypto.randomUUID(),harvestId:h.id,farmerId:loan.farmerId,date:h.date,cashAmount:500000,deductions:[{loanId:loan.id,amount:300000}]};
  const paid=api("finance","harvest-payments",payment);
  assert.equal(paid.data.debtDeducted,300000);
  assert.equal(paid.data.loanFarmerId,loan.farmerId);
  assert.equal(api("admin","monitoring").data.loans[0].settledFromHarvest,300000);
  assert.equal(api("admin","activity").data[0].pengguna,"SIM-FINANCE");
});

test("Storage failure does not commit changes", () => {
  const {api,storage}=tab();
  api("viewer","overview");
  storage.setItem=()=>{throw new DOMException("Full","QuotaExceededError")};
  assert.equal(api("field","farmers",{name:"Test",village:"Test",district:"Test",status:"aktif"}).status,503);
  assert.equal(api("viewer","overview").data.farmers,3);
});
