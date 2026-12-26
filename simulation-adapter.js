// This file is appended to the shared business rules by simulation-build.js.
const Utilities = {
  getUuid: () => crypto.randomUUID(),
  base64Decode: data => Uint8Array.from(atob(data), c => c.charCodeAt(0)),
  formatDate(date, zone, pattern) {
    const wib = new Date(date.getTime() + 7 * 3600000).toISOString();
    return pattern === "yyyy-MM-dd" ? wib.slice(0,10) : wib.slice(0,19).replace("T"," ");
  },
};

let state;
function Db(actor) { this.actor = actor; }
Db.prototype.all = function(table) { return state.tables[table]; };
Db.prototype.get = function(table, id) { return this.all(table).find(row => row.id === id) || null; };
Db.prototype.insert = function(table, fields) {
  const row = {};
  this.stamp(table, fields, true);
  for (const [key, type] of Object.entries(TABLES[table].cols)) {
    row[key] = fields[key] ?? (type === "n" ? null : "");
  }
  this.all(table).push(row);
  this.logChange(table, row, "Tambah");
  return row;
};
Db.prototype.update = function(table, id, changes) {
  const row = this.get(table, id);
  if (!row) return null;
  this.stamp(table, changes, false);
  Object.assign(row, changes);
  this.logChange(table, row, changes.voided_at ? "Pembatalan" : "Edit", changes);
  return row;
};
Db.prototype.remove = function(table, id) {
  const row = this.get(table, id);
  if (!row) return null;
  this.all(table).splice(this.all(table).indexOf(row), 1);
  this.logChange(table, row, "Hapus");
  return row;
};

function savePhoto(photo) {
  const id = crypto.randomUUID();
  let raw = "";
  for (let i = 0; i < photo.bytes.length; i += 8192)
    raw += String.fromCharCode(...photo.bytes.subarray(i, i + 8192));
  state.photos[id] = "data:" + photo.type + ";base64," + btoa(raw);
  return id;
}
function photoUrl(id) { return state.photos[id] || ""; }
function trashPhoto(id) { delete state.photos[id]; }
// Never retain PINs in the practice environment.
function hashPin() { return ""; }

function seed() {
  state = { photos: {}, tables: Object.fromEntries(Object.keys(TABLES).map(k => [k, []])) };
  const db = new Db();
  const date = offset => Utilities.formatDate(new Date(Date.now() + offset * 86400000), TZ, "yyyy-MM-dd");
  const id = () => crypto.randomUUID();
  const common = { created_by: "SIM-FIELD", created_by_name: "Lapangan Simulasi", created_at: Date.now() };
  const examples = [
    ["Budi Contoh", "Sawah Utara", 1.2, 38, "vegetatif", 5, "baik"],
    ["Sari Contoh", "Sawah Timur", 0.8, 96, "siap-panen", 12, "perlu-perhatian"],
    ["Agus Contoh", "Sawah Selatan", 1.5, 108, "selesai", 0, "baik"],
  ];
  examples.forEach(([name, plotName, area, age, stage, damage, condition], i) => {
    const farmer = db.insert("farmers", { ...common, id:id(), code:"PT-SIM0"+(i+1), name, village:"Desa Contoh", district:"Kecamatan Latihan", status:"aktif" });
    const plot = db.insert("plots", { ...common, id:id(), code:"LH-SIM0"+(i+1), name:plotName, farmer_id:farmer.id, area,
      village:farmer.village, district:farmer.district, status:i===1?"konversi":"organik", latitude:-8.36-i*.02, longitude:114.29+i*.014 });
    const season = db.insert("seasons", { ...common, id:id(), plot_id:plot.id, start_date:date(-age), stage, variety:"Benih A3 Merah",
      variety_days:105, harvest_adjustment_days:0, expected_harvest_date:date(105-age), productivity_kg_ha:5500 });
    db.insert("inspections", { ...common, id:id(), plot_id:plot.id, season_id:season.id, date:date(-5), condition, damage_pct:damage,
      finding:i===1?"opt":"umum", notes:i===1?"Periksa kembali kondisi daun.":"Pertumbuhan merata.",
      recommendations:JSON.stringify(i===0?[{id:id(),item:"Pupuk organik",unit:"Kg",quantity:50}]:[]) });
    if (i===2) db.insert("loans", { ...common, created_by:"SIM-FINANCE", created_by_name:"Keuangan Simulasi", id:id(),
      plot_id:plot.id, farmer_id:farmer.id, date:date(-30), item:"Pupuk organik", unit:"Kg", quantity:100, unit_price:3000, payment:"utang", paid_amount:0 });
    if (i>0) db.insert("harvests", { ...common, id:id(), plot_id:plot.id, season_id:season.id, date:date(105-age), jam:"08:00",
      expected_kg:area*5500*(1-damage/100), price_per_kg:6500, refaction_version:2, ...(i===2 && {
        actual_kg:8100, sack_count:100, water_pct:24, hampa_pct:4, cvl_pct:0, green_pct:0, receipt_number:"SIM-001"
      }) });
  });
}

export function simulate(request, actor, storage, key) {
  try {
    const saved = storage.getItem(key);
    if (saved) state = JSON.parse(saved);
    else seed();
    if (request.path === "/api/accounts")
      throw new ApiError(403, "Pengelolaan akun tidak tersedia di simulasi.");
    const result = handleApi({ ...request, user:actor });
    if (!saved || request.method !== "GET") storage.setItem(key, JSON.stringify(state));
    return result;
  } catch (e) {
    if (e instanceof ApiError) return { status:e.status, data:{error:e.message} };
    return { status:503, data:{error:e.name === "QuotaExceededError" ? "Ruang simulasi penuh. Gunakan foto lebih kecil atau reset simulasi." : "Simulasi gagal. Periksa penyimpanan browser atau reset simulasi."} };
  } finally { state = undefined; }
}
