/**
 * Sirtanio Divisi Budidaya — backend Google Apps Script.
 *
 * Google Sheets = database, Google Drive = penyimpanan foto.
 * Pasang sebagai script yang terikat ke spreadsheet (Ekstensi > Apps Script),
 * jalankan fungsi `setup` sekali, lalu Deploy > Aplikasi web.
 *
 * Login: tiap orang punya ID + PIN di tab "Pengguna". Ketik PIN biasa di kolom `pin`;
 * saat dipakai login pertama kali, PIN otomatis diubah jadi kode acak (hash) supaya tidak terbaca.
 */

var TZ = "Asia/Jakarta";
var SESSION_DAYS = 30;
var MAX_PHOTO_BYTES = 5 * 1024 * 1024;
var PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var MAX_MONEY = 90071992547409.9;

// ---------------------------------------------------------------------------
// Skema tabel. t = teks, n = angka (boleh kosong)
// ---------------------------------------------------------------------------
var TABLES = {
  users: { sheet: "Pengguna", cols: { id: "t", nama: "t", pin: "t", aktif: "t", role: "t", revision: "t" } },
  farmers: {
    sheet: "Petani",
    cols: { id: "t", code: "t", name: "t", village: "t", district: "t", phone: "t", address: "t", status: "t", notes: "t", created_at: "n" },
  },
  plots: {
    sheet: "Lahan",
    cols: {
      id: "t", code: "t", farmer_id: "t", owner_id: "t", name: "t", village: "t", district: "t", area: "n", status: "t",
      latitude: "n", longitude: "n", notes: "t", created_at: "n",
    },
  },
  seasons: {
    sheet: "Musim Tanam",
    cols: { id: "t", plot_id: "t", start_date: "t", stage: "t", expected_harvest_date: "t", expected_kg: "n", variety: "t", variety_days: "n", harvest_adjustment_days: "n", productivity_kg_ha: "n", notes: "t", created_at: "n" },
  },
  inspections: {
    sheet: "Pengamatan",
    cols: { id: "t", plot_id: "t", date: "t", condition: "t", finding: "t", season_id: "t", damage_pct: "n", recommendations: "t", approved: "t", notes: "t", photo_id: "t", created_at: "n" },
  },
  loans: {
    sheet: "Pinjaman Saprodi",
    cols: {
      id: "t", plot_id: "t", farmer_id: "t", date: "t", item: "t", quantity: "n", unit: "t", unit_price: "n", payment: "t",
      paid_amount: "n", inspection_id: "t", recommendation_id: "t", notes: "t", created_at: "n",
    },
  },
  harvests: {
    sheet: "Panen",
    cols: {
      id: "t", plot_id: "t", season_id: "t", date: "t", jam: "t", responsible: "t", pic: "t", vehicle: "t", labor_cost: "n",
      transport_cost: "n", other_costs: "t", expected_kg: "n", actual_kg: "n", price_per_kg: "n", hampa_pct: "n", water_pct: "n",
      sack_count: "n", cvl_pct: "n", green_pct: "n", receipt_number: "t", receipt_photo_id: "t", refaction_version: "n",
      notes: "t", created_at: "n",
    },
  },
  harvest_payments: {
    sheet: "Pembayaran Panen",
    cols: {
      id: "t", harvest_id: "t", farmer_id: "t", date: "t", cash_amount: "n", deductions: "t", note: "t", created_at: "n",
      voided_at: "n", void_reason: "t",
    },
  },
};

// ---------------------------------------------------------------------------
// Pintu masuk Web App
// ---------------------------------------------------------------------------
var ROLES = ["admin", "field", "finance", "viewer"];
Object.keys(TABLES).forEach(function (key) {
  Object.assign(TABLES[key].cols, {
    created_wib: "t", updated_wib: "t", created_by: "t", created_by_name: "t", created_at: "n", updated_by: "t", updated_by_name: "t", updated_at: "n"
  });
});
TABLES.audit = { sheet: "Log Aktivitas", cols: {
  id: "t", waktu: "t", pengguna: "t", nama: "t", peran: "t", aksi: "t", modul: "t", data_id: "t", keterangan: "t"
} };

function identity(u) {
  return { id: u.id, nama: u.nama || u.id, role: u.role };
}

function deny() { throw new ApiError(403, "Akses tidak diizinkan untuk akun ini."); }

function accountApi(r, db) {
  if (r.user.role !== "admin") deny();
  if (r.path === "/api/activity" && r.method === "GET")
    return { status: 200, data: db.all("audit").slice(-200).reverse() };
  if (r.path !== "/api/accounts") deny();
  if (r.method === "POST") {
    var input = jsonBody(r);
    var id = readText(input.id, "ID", 30, true).toUpperCase();
    if (!/^[A-Z0-9_-]{3,30}$/.test(id)) throw new ApiError(400, "ID harus 3-30 karakter huruf, angka, - atau _.");
    var old = db.all("users").find(function (u) { return u.id.toUpperCase() === id; });
    if (!!old !== (input.edit === true)) throw new ApiError(409, "ID sudah dipakai atau akun tidak ditemukan.");
    var changes = { nama: readText(input.nama, "Nama", 80, true), role: readChoice(input.role, "peran", ROLES),
      aktif: input.active === true ? "ya" : "tidak", revision: Utilities.getUuid() };
    if (changes.nama.startsWith("=")) throw new ApiError(400, "Nama tidak valid.");
    if (old && old.id === r.user.id && (changes.role !== "admin" || changes.aktif !== "ya")) deny();
    if (!old || input.pin || !old.role) {
      if (typeof input.pin !== "string" || !/^[0-9]{8,16}$/.test(input.pin)) throw new ApiError(400, "Gunakan PIN 8-16 digit.");
      changes.pin = hashPin(input.pin);
    }
    if (old) db.update("users", old.id, changes);
    else db.insert("users", Object.assign({ id: id }, changes));
  } else if (r.method !== "GET") deny();
  return { status: 200, data: db.all("users").filter(function (u) { return ROLES.includes(u.role); })
    .map(function (u) { return Object.assign(identity(u), { active: isActive(u) }); }) };
}

function overview(db) {
  var plots = db.all("plots");
  return { status: 200, data: {
    farmers: db.all("farmers").length, plots: plots.length,
    area: plots.reduce(function (n,p) { return n + Number(p.area || 0); }, 0),
    seasons: db.all("seasons").filter(function (s) { return !["selesai","batal"].includes(s.stage); }).length,
    inspections: db.all("inspections").length,
    harvest: db.all("harvests").reduce(function (n,h) { return n + Number(h.actual_kg || 0); }, 0)
  } };
}

function handleApi(r) {
  var role = r.user.role, p = r.path, get = r.method === "GET";
  if (get && (r.form || r.body)) deny();
  if (!ROLES.includes(role)) deny();
  var db = new Db(r.user);
  if (get && p === "/api/overview") return overview(db);
  if (role === "viewer") deny();
  if (p === "/api/accounts" || p === "/api/activity") return accountApi(r, db);
  if (p === "/api/approve") {
    if (role !== "admin" || r.method !== "POST") deny();
    var body = jsonBody(r);
    var row = db.get("inspections", readId(body.inspectionId, "pengamatan"));
    var recId = readId(body.recommendationId, "rekomendasi");
    if (!row || !parseList(row.recommendations).some(function (x) { return x.id === recId; })) deny();
    var ids = parseList(row.approved);
    if (!ids.includes(recId)) db.update("inspections", row.id, { approved: JSON.stringify(ids.concat(recId)) });
    return { status: 200, data: { ok: true } };
  }
  if (role !== "admin") {
    if (r.method === "DELETE") deny();
    if (role === "field") {
      if (get && !["/api/registry","/api/monitoring"].includes(p)) deny();
      if (!get) {
        var match = /^\/api\/(farmers|plots|seasons|inspections|harvests)(?:\/([a-f0-9-]+))?$/.exec(p);
        if (!match || r.method !== (match[2] ? "PATCH" : "POST")) deny();
        if (match[2] && db.get(match[1], match[2])?.created_by !== r.user.id) deny();
        if (match[1] === "plots" && r.form?.season) deny();
        if (match[1] === "harvests" && match[2] && hasActivePayment(db, match[2])) deny();
      }
    }
    if (role === "finance" && !get && !/^\/api\/(loans|harvest-payments)(\/|$)/.test(p)) {
      var price = /^\/api\/harvests\/([a-f0-9-]+)$/.exec(p);
      if (!price || r.method !== "PATCH") deny();
      var payload = jsonBody(r);
      if (Object.keys(payload).join() !== "pricePerKg" || !db.get("harvests", price[1])) deny();
      if (hasActivePayment(db, price[1])) throw new ApiError(409, PAYMENT_ACTIVE);
      return { status: 200, data: publicHarvest(db.update("harvests", price[1], {
        price_per_kg: readNumber(payload.pricePerKg, "Harga kontrak", { positive: true })
      }), db) };
    }
  }
  var result = dispatchApi(r);
  if (role === "field") {
    function redact(h) {
      h.pricePerKg = null;
      delete h.laborCost; delete h.transportCost; delete h.otherCosts;
    }
    if (p === "/api/monitoring") {
      result.data.loans = [];
      result.data.settlements = [];
      result.data.harvests.forEach(redact);
    } else if (p.startsWith("/api/harvests")) redact(result.data);
  }
  return result;
}

function doGet() {
  return json({ ok: true, app: "Sirtanio Budidaya", schemaVersion: 2, accessVersion: 1 });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (err) {
    return json({ status: 400, data: { error: "Format data tidak valid." } });
  }
  return json(route(req));
}

function json(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function ApiError(status, message) {
  this.status = status;
  this.message = message;
}

function route(req) {
  try {
    if (req.action === "login") return { status: 200, data: login(req.id, req.pin) };
    var user = verifyToken(req.token);
    if (req.action === "me") return { status: 200, data: user };
    if (req.action !== "api") throw new ApiError(404, "Alamat tidak ditemukan.");

    var method = String(req.method || "GET").toUpperCase();
    var path = String(req.path || "").replace(/\/$/, "");
    var request = { method: method, path: path, query: req.query || {}, body: req.body, form: req.form, user: user };
    if (method === "GET") return handleApi(request);

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(25000)) throw new ApiError(503, "Server sedang sibuk. Coba lagi sebentar.");
    try {
      request.user = verifyToken(req.token);
      return handleApi(request);
    } finally {
      SpreadsheetApp.flush();
      lock.releaseLock();
    }
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, data: { error: err.message } };
    console.error(err && err.stack ? err.stack : err);
    return { status: 500, data: { error: "Data gagal diproses. Coba lagi." } };
  }
}

function dispatchApi(r) {
  var p = r.path;
  if (/^\/api\/harvest-payments(\/|$)/.test(p)) return handleHarvestPayments(r);
  if (/^\/api\/(monitoring|seasons|inspections|loans|harvests)(\/|$)/.test(p)) return handleMonitoring(r);
  return handleRegistry(r);
}

// ---------------------------------------------------------------------------
// Login & sesi
// ---------------------------------------------------------------------------
function secret() {
  var props = PropertiesService.getScriptProperties();
  var value = props.getProperty("SESSION_SECRET");
  if (!value) {
    value = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty("SESSION_SECRET", value);
  }
  return value;
}

function hashPin(pin) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "sirtanio:" + pin, Utilities.Charset.UTF_8);
  return "h:" + bytes.map(function (b) { return ("0" + (b & 0xff).toString(16)).slice(-2); }).join("");
}

function sign(value) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(value, secret())).replace(/=+$/, "");
}

function isActive(user) {
  var aktif = String(user.aktif || "").trim().toLowerCase();
  return aktif === "" || aktif === "ya" || aktif === "aktif" || aktif === "true" || aktif === "1";
}

function login(id, pin) {
  id = String(id || "").trim().toLowerCase();
  pin = String(pin || "").trim();
  if (!id || !pin) throw new ApiError(400, "Isi ID dan PIN.");
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new ApiError(503, "Server sibuk.");
  try {
    var db = new Db();
    var user = db.all("users").filter(function (u) { return String(u.id).trim().toLowerCase() === id; })[0];
    if (!user || !isActive(user) || !ROLES.includes(user.role)) throw new ApiError(401, "ID atau PIN salah.");
    var stored = String(user.pin || "").trim();
    var hashed = hashPin(pin);
    if (stored.indexOf("h:") !== 0) {
      if (stored !== pin) throw new ApiError(401, "ID atau PIN salah.");
      db.update("users", user.id, { pin: hashed });
    } else if (stored !== hashed) {
      throw new ApiError(401, "ID atau PIN salah.");
    }
    var exp = Date.now() + SESSION_DAYS * 86400000;
    var body = Utilities.base64EncodeWebSafe(JSON.stringify({ id: user.id, revision: user.revision, role: user.role, exp: exp })).replace(/=+$/, "");
    return { token: body + "." + sign(body), user: identity(user) };
  } finally {
    lock.releaseLock();
  }
}

function verifyToken(token) {
  var expired = new ApiError(401, "Sesi berakhir. Silakan masuk lagi.");
  if (typeof token !== "string" || token.indexOf(".") < 0) throw expired;
  var parts = token.split(".");
  if (sign(parts[0]) !== parts[1]) throw expired;
  var payload;
  try {
    payload = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  } catch (err) {
    throw expired;
  }
  if (!payload || !Number.isFinite(payload.exp) || payload.exp < Date.now()) throw expired;
  var user = new Db().all("users").filter(function (u) { return String(u.id) === String(payload.id); })[0];
  if (!user || !isActive(user) || !ROLES.includes(user.role) || payload.role !== user.role || payload.revision !== user.revision) throw expired;
  return identity(user);
}

// ---------------------------------------------------------------------------
// Lapisan database di atas Sheets
// ---------------------------------------------------------------------------
function Db(actor) {
  this.actor = actor;
  this.ss = SpreadsheetApp.getActiveSpreadsheet();
  this.cache = {};
}

Db.prototype.sheet = function (table) {
  var spec = TABLES[table];
  var sheet = this.ss.getSheetByName(spec.sheet);
  var headers = Object.keys(spec.cols);
  if (!sheet) {
    sheet = this.ss.insertSheet(spec.sheet);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
    sheet.setFrozenRows(1);
    return sheet;
  }
  var current = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0] : [];
  var missing = headers.filter(function (h) { return current.indexOf(h) < 0; });
  if (missing.length) {
    var extra = current.length + missing.length - sheet.getMaxColumns();
    if (extra > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), extra);
    sheet.getRange(1, current.length + 1, 1, missing.length).setValues([missing]).setFontWeight("bold");
  }
  return sheet;
};

Db.prototype.load = function (table) {
  if (this.cache[table]) return this.cache[table];
  var spec = TABLES[table];
  var sheet = this.sheet(table);
  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(String);
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var raw = values[i];
    if (raw.join("") === "") continue;
    var record = { _row: i + 1 };
    Object.keys(spec.cols).forEach(function (col) {
      var index = headers.indexOf(col);
      record[col] = readCell(index < 0 ? "" : raw[index], spec.cols[col], col);
    });
    if (record.id === "") continue;
    rows.push(record);
  }
  this.cache[table] = { sheet: sheet, headers: headers, rows: rows };
  return this.cache[table];
};

function readCell(value, type, col) {
  if (type === "n") {
    if (value === "" || value === null) return null;
    var number = Number(value);
    return isFinite(number) ? number : null;
  }
  if (value instanceof Date) {
    if (col === "jam") return Utilities.formatDate(value, TZ, "HH:mm");
    return Utilities.formatDate(value, TZ, "yyyy-MM-dd");
  }
  return value === null ? "" : String(value);
}

Db.prototype.all = function (table) {
  return this.load(table).rows;
};

Db.prototype.get = function (table, id) {
  return this.all(table).filter(function (r) { return r.id === id; })[0] || null;
};

Db.prototype.rowValues = function (table, record) {
  var info = this.load(table);
  var spec = TABLES[table];
  var values = [];
  var formats = [];
  info.headers.forEach(function (h) {
    var type = spec.cols[h];
    var value = record[h];
    if (type === undefined) {
      values.push(record.hasOwnProperty("_extra_" + h) ? record["_extra_" + h] : "");
      formats.push("@");
      return;
    }
    if (value === null || value === undefined) value = "";
    values.push(value);
    formats.push(type === "t" ? "@" : "General");
  });
  return { values: values, formats: formats };
};

Db.prototype.stamp = function (table, record, creating) {
  if (!this.actor || table === "audit") return;
  var u = this.actor, now = Date.now();
  var stamp = Utilities.formatDate(new Date(now), TZ, "yyyy-MM-dd HH:mm:ss");
  if (creating) Object.assign(record, { created_wib: stamp, created_by: u.id, created_by_name: u.nama, created_at: record.created_at || now });
  Object.assign(record, { updated_wib: stamp, updated_by: u.id, updated_by_name: u.nama, updated_at: now });
};

Db.prototype.logChange = function (table, record, action, changes) {
  if (!this.actor || table === "audit") return;
  var u = this.actor;
  this.insert("audit", { id: Utilities.getUuid(), waktu: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH:mm:ss"),
    pengguna: u.id, nama: u.nama, peran: u.role, aksi: action, modul: TABLES[table].sheet, data_id: record.id,
    keterangan: action === "Edit" ? Object.keys(changes).filter(function (k) { return !k.startsWith("updated_") && k !== "revision"; }).join(", ") : TABLES[table].sheet + " " + (record.code || record.id) });
};

Db.prototype.insert = function (table, record) {
  this.stamp(table, record, true);
  var info = this.load(table);
  var spec = TABLES[table];
  var full = {};
  Object.keys(spec.cols).forEach(function (col) {
    full[col] = record.hasOwnProperty(col) ? record[col] : (spec.cols[col] === "n" ? null : "");
  });
  var row = info.sheet.getLastRow() + 1;
  var out = this.rowValues(table, full);
  info.sheet.getRange(row, 1, 1, out.values.length).setNumberFormats([out.formats]).setValues([out.values]);
  full._row = row;
  info.rows.push(full);
  this.logChange(table, full, "Tambah");
  return full;
};

Db.prototype.update = function (table, id, changes) {
  var info = this.load(table);
  var existing = this.get(table, id);
  if (!existing) return null;
  this.stamp(table, changes, false);
  // Baca baris asli supaya kolom tambahan buatan pengguna tidak tertimpa.
  var range = info.sheet.getRange(existing._row, 1, 1, info.headers.length);
  var raw = range.getValues()[0];
  var next = {};
  Object.keys(existing).forEach(function (k) { next[k] = existing[k]; });
  Object.keys(changes).forEach(function (k) { next[k] = changes[k]; });
  info.headers.forEach(function (h, i) {
    if (TABLES[table].cols[h] === undefined) next["_extra_" + h] = raw[i];
  });
  var out = this.rowValues(table, next);
  range.setNumberFormats([out.formats]).setValues([out.values]);
  Object.keys(changes).forEach(function (k) { existing[k] = changes[k]; });
  this.logChange(table, existing, changes.voided_at ? "Pembatalan" : "Edit", changes);
  return existing;
};

Db.prototype.remove = function (table, id) {
  var info = this.load(table);
  var existing = this.get(table, id);
  if (!existing) return null;
  info.sheet.deleteRow(existing._row);
  this.logChange(table, existing, "Hapus");
  delete this.cache[table];
  return existing;
};

// ---------------------------------------------------------------------------
// Foto di Google Drive
// ---------------------------------------------------------------------------
function photoFolder(kind, date) {
  var props = PropertiesService.getScriptProperties();
  var rootId = props.getProperty("PHOTO_FOLDER_ID");
  var root;
  if (rootId) {
    try { root = DriveApp.getFolderById(rootId); } catch (err) { root = null; }
  }
  if (!root) {
    root = DriveApp.createFolder("Sirtanio Budidaya - Foto");
    props.setProperty("PHOTO_FOLDER_ID", root.getId());
  }
  var sub = childFolder(root, kind === "harvests" ? "Nota Timbang" : "Pengamatan Lahan");
  return childFolder(sub, date || Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd"));
}

function childFolder(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function readPhoto(file, removePhoto) {
  if (file === null || file === undefined || file === "" || (typeof file === "object" && !file.data && !file.name)) return null;
  if (removePhoto) throw new ApiError(400, "Pilih apakah foto diganti atau dihapus.");
  if (typeof file !== "object" || !file.data || PHOTO_TYPES.indexOf(file.type) < 0) {
    throw new ApiError(415, "Foto harus berformat JPEG, PNG, atau WebP.");
  }
  var bytes = Utilities.base64Decode(file.data);
  if (!bytes.length) throw new ApiError(415, "Foto harus berformat JPEG, PNG, atau WebP.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new ApiError(413, "Ukuran foto maksimal 5 MB.");
  var b = function (i) { return bytes[i] & 0xff; };
  var match = function (sig, offset) {
    offset = offset || 0;
    return sig.every(function (v, i) { return b(offset + i) === v; });
  };
  var valid = {
    "image/jpeg": match([0xff, 0xd8, 0xff]),
    "image/png": match([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    "image/webp": match([0x52, 0x49, 0x46, 0x46]) && match([0x57, 0x45, 0x42, 0x50], 8),
  }[file.type];
  if (!valid) throw new ApiError(415, "Isi foto tidak sesuai dengan formatnya.");
  return { bytes: bytes, type: file.type };
}

function savePhoto(photo, kind, label, date) {
  var ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[photo.type];
  var blob = Utilities.newBlob(photo.bytes, photo.type, label + "_" + Date.now() + "." + ext);
  var file = photoFolder(kind, date).createFile(blob);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    console.warn("Gagal membuka akses link foto: " + err);
  }
  return file.getId();
}

function trashPhoto(id) {
  if (!id) return;
  try { DriveApp.getFileById(id).setTrashed(true); } catch (err) { console.warn("Foto lama tidak bisa dihapus: " + err); }
}

function photoUrl(id) {
  return id ? "https://drive.google.com/thumbnail?id=" + encodeURIComponent(id) + "&sz=w1600" : "";
}

// ---------------------------------------------------------------------------
// Pembaca input
// ---------------------------------------------------------------------------
function hasOwn(obj, key) {
  return obj !== null && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, key);
}

function readText(value, label, max, required) {
  var v = value === null || value === undefined ? "" : value;
  if (typeof v !== "string" || v.length > max) throw new ApiError(400, label + " harus berupa teks (maks. " + max + " karakter).");
  if (required && !v.trim()) throw new ApiError(400, label + " wajib diisi.");
  return v.trim();
}

function readId(value, label) {
  if (typeof value !== "string" || !UUID.test(value)) throw new ApiError(400, "Pilih " + label + " yang tersedia.");
  return value;
}

function readDate(value, label, optional) {
  if (optional && (value === null || value === undefined || value === "")) return "";
  if (typeof value === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
    var parsed = new Date(value + "T00:00:00Z");
    if (isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value) return value;
  }
  throw new ApiError(400, label + " harus berupa tanggal yang valid.");
}

function readChoice(value, label, choices) {
  if (choices.indexOf(value) < 0) throw new ApiError(400, "Pilih " + label + " yang tersedia.");
  return value;
}

function readNumber(value, label, opts) {
  opts = opts || {};
  if (opts.nullable && (value === null || value === undefined)) return null;
  if (typeof value !== "number" || !isFinite(value) || value < 0 || (opts.positive && value === 0)) {
    throw new ApiError(400, label + " harus berupa angka " + (opts.positive ? "lebih dari nol" : "nol atau lebih") + ".");
  }
  if (opts.percentage && value > 100) throw new ApiError(400, label + " harus antara 0 dan 100 persen.");
  if (opts.integer && (Math.floor(value) !== value || Math.abs(value) > 9007199254740991)) {
    throw new ApiError(400, label + " harus berupa bilangan bulat.");
  }
  return value;
}

function parseObject(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw !== "string") throw new ApiError(400, "Format data tidak valid.");
  if (raw.length > 32768) throw new ApiError(413, "Data terlalu panjang.");
  var body;
  try { body = JSON.parse(raw); } catch (err) { throw new ApiError(400, "Format data tidak valid."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Format data tidak valid.");
  return body;
}

function jsonBody(r) {
  if (r.form) throw new ApiError(415, "Format data harus JSON.");
  return parseObject(r.body === undefined ? null : r.body);
}

function today() {
  return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
}

function round2(value) {
  return Math.round(value * 100 + (value >= 0 ? 1e-9 : -1e-9)) / 100;
}

function byDesc() {
  var keys = Array.prototype.slice.call(arguments);
  return function (a, b) {
    for (var i = 0; i < keys.length; i++) {
      var x = a[keys[i]], y = b[keys[i]];
      if (x === y) continue;
      return x < y ? 1 : -1;
    }
    return 0;
  };
}

// ---------------------------------------------------------------------------
// Bentuk data yang dikirim ke tampilan
// ---------------------------------------------------------------------------
function publicFarmer(f) {
  return { createdBy: f.created_by, id: f.id, code: f.code, name: f.name, village: f.village, district: f.district, phone: f.phone, address: f.address, status: f.status, notes: f.notes };
}

function publicPlot(p) {
  return {
    createdBy: p.created_by, id: p.id, code: p.code, farmerId: p.farmer_id, ownerId: p.owner_id || null, name: p.name, village: p.village, district: p.district,
    area: p.area, status: p.status, latitude: p.latitude, longitude: p.longitude, notes: p.notes,
  };
}

function publicSeason(s, db) {
  var damage = null, estimate = s.expected_kg;
  if (db) {
    if (!db.latestDamage) {
      db.latestDamage = {};
      db.all("inspections").slice().sort(byDesc("date", "created_at", "id")).forEach(function (i) {
        if (i.season_id && i.damage_pct != null && !hasOwn(db.latestDamage, i.season_id)) db.latestDamage[i.season_id] = i.damage_pct;
      });
    }
    damage = db.latestDamage[s.id] ?? null;
    if (s.productivity_kg_ha != null) estimate = db.get("plots", s.plot_id).area * s.productivity_kg_ha * (1 - (damage || 0) / 100);
  }
  return {
    createdBy: s.created_by, id: s.id, plotId: s.plot_id, notes: s.notes, startDate: s.start_date, stage: s.stage,
    expectedHarvestDate: s.expected_harvest_date, expectedKg: estimate, damagePct: damage,
    variety: s.variety || null, varietyDays: s.variety_days, harvestAdjustmentDays: s.harvest_adjustment_days || 0,
    productivityKgHa: s.productivity_kg_ha,
  };
}

function publicInspection(i) {
  return {
    createdBy: i.created_by, id: i.id, plotId: i.plot_id, notes: i.notes, date: i.date, condition: i.condition, finding: i.finding || "umum",
    seasonId: i.season_id || null, damagePct: i.damage_pct, approved: parseList(i.approved), recommendations: parseList(i.recommendations),
    photoUrl: photoUrl(i.photo_id),
  };
}

function publicLoan(l, settled) {
  return {
    id: l.id, plotId: l.plot_id || null, inspectionId: l.inspection_id || null, recommendationId: l.recommendation_id || null, notes: l.notes, date: l.date, farmerId: l.farmer_id, item: l.item, quantity: l.quantity,
    unit: l.unit, unitPrice: l.unit_price, payment: l.payment, paidAmount: l.paid_amount, settledFromHarvest: settled || 0,
  };
}

function parseList(text) {
  try {
    var v = JSON.parse(text || "[]");
    return Array.isArray(v) ? v : [];
  } catch (err) {
    return [];
  }
}

function publicHarvest(h, db) {
  if (db && h.actual_kg == null && h.season_id) {
    var season = db.get("seasons", h.season_id);
    if (season) h = Object.assign({}, h, { expected_kg: publicSeason(season, db).expectedKg ?? h.expected_kg });
  }
  return {
    createdBy: h.created_by, id: h.id, plotId: h.plot_id, notes: h.notes, date: h.date, seasonId: h.season_id || "", jam: h.jam, responsible: h.responsible,
    pic: h.pic, vehicle: h.vehicle, laborCost: h.labor_cost, transportCost: h.transport_cost, otherCosts: parseList(h.other_costs),
    expectedKg: h.expected_kg, actualKg: h.actual_kg, pricePerKg: h.price_per_kg, hampaPct: h.hampa_pct, waterPct: h.water_pct,
    sackCount: h.sack_count, cvlPct: h.cvl_pct, greenPct: h.green_pct, receiptNumber: h.receipt_number,
    refactionVersion: h.refaction_version || 1, receiptUrl: photoUrl(h.receipt_photo_id),
  };
}

function publicPayment(p, extra) {
  var out = {
    id: p.id, harvestId: p.harvest_id, farmerId: p.farmer_id, date: p.date, cashAmount: p.cash_amount,
    deductions: parseList(p.deductions), note: p.note, createdAt: p.created_at, voidedAt: p.voided_at, voidReason: p.void_reason || "",
  };
  if (extra) Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
  return out;
}

// ---------------------------------------------------------------------------
// Hitungan panen (refaksi) & saldo
// ---------------------------------------------------------------------------
function payableAmount(h) {
  var needed = ["actual_kg", "hampa_pct", "water_pct", "cvl_pct", "green_pct", "sack_count", "price_per_kg"];
  for (var i = 0; i < needed.length; i++) if (h[needed[i]] === null) return null;
  var sackKg = h.sack_count * 1.5;
  var quality = Math.max(0, h.hampa_pct - 6) + Math.max(0, h.water_pct - 26) + h.cvl_pct + h.green_pct;
  var net;
  if ((h.refaction_version || 1) === 1) {
    net = h.actual_kg - h.actual_kg * quality / 100 - sackKg;
  } else {
    net = h.actual_kg - sackKg - Math.trunc(Number((Math.max(0, h.actual_kg - sackKg) * quality / 100).toFixed(9)));
  }
  var amount = round2(h.price_per_kg * Math.max(0, net));
  return amount >= 0 && amount <= MAX_MONEY ? amount : null;
}

function deductionTotal(p) {
  return parseList(p.deductions).reduce(function (s, d) { return s + Number(d.amount || 0); }, 0);
}

function appliedFor(db, harvestId) {
  var active = db.all("harvest_payments").filter(function (p) { return p.harvest_id === harvestId && p.voided_at === null; });
  if (!active.length) return { cash: 0, debt: 0, applied: 0 };
  var cash = Math.round(round2(active.reduce(function (s, p) { return s + p.cash_amount; }, 0)) * 100);
  var debt = Math.round(round2(active.reduce(function (s, p) { return s + deductionTotal(p); }, 0)) * 100);
  return { cash: cash, debt: debt, applied: cash + debt };
}

function settledByLoan(db) {
  var map = {};
  db.all("harvest_payments").forEach(function (p) {
    if (p.voided_at !== null) return;
    parseList(p.deductions).forEach(function (d) { map[d.loanId] = (map[d.loanId] || 0) + Number(d.amount || 0); });
  });
  Object.keys(map).forEach(function (k) { map[k] = round2(map[k]); });
  return map;
}

function loanHasHistory(db, loanId) {
  return db.all("harvest_payments").some(function (p) {
    return parseList(p.deductions).some(function (d) { return d.loanId === loanId; });
  });
}

function settlementFor(db, h) {
  var payable = payableAmount(h);
  var remaining = payable === null ? null : Math.max(0, Math.round(payable * 100) - appliedFor(db, h.id).applied) / 100;
  return { harvestId: h.id, payableAmount: payable, remainingAmount: remaining };
}

// ---------------------------------------------------------------------------
// Registry: petani & lahan
// ---------------------------------------------------------------------------
var REG = {
  farmers: { label: "Petani", prefix: "PT", statuses: ["aktif", "nonaktif"] },
  plots: { label: "Lahan", prefix: "LH", statuses: ["organik", "konversi", "belum-diverifikasi"] },
};
var UNAVAILABLE_SEASON = "Musim tanam yang dipilih sudah tidak tersedia untuk lahan ini.";

function registryFields(db, body, table, existing) {
  existing = existing || {};
  var f = {
    name: readText(body.name, "Nama", 120, true),
    village: readText(body.village, "Desa", 100, true),
    district: readText(body.district, "Kecamatan", 100, true),
    notes: readText(body.notes, "Catatan", 1000, false),
    status: body.status,
  };
  if (REG[table].statuses.indexOf(f.status) < 0) throw new ApiError(400, "Pilih status yang tersedia.");
  if (table === "farmers") {
    f.phone = readText(body.phone, "Nomor HP", 40, false);
    f.address = hasOwn(body, "address") ? readText(body.address, "Alamat", 500, false) : existing.address || "";
    return f;
  }
  if (typeof body.area !== "number" || !isFinite(body.area) || body.area <= 0 || body.area > 100000) {
    throw new ApiError(400, "Luas lahan harus lebih dari 0 dan maksimal 100.000 ha.");
  }
  if (typeof body.farmerId !== "string" || !body.farmerId || body.farmerId.length > 80) {
    throw new ApiError(400, "Pilih petani yang mengelola lahan ini.");
  }
  if (!db.get("farmers", body.farmerId)) throw new ApiError(409, "Petani yang dipilih sudah tidak tersedia.");
  var ownerId = hasOwn(body, "ownerId") ? body.ownerId || null : existing.owner_id || null;
  if (ownerId !== null && (typeof ownerId !== "string" || ownerId.length > 80)) {
    throw new ApiError(400, "Pilih pemilik lahan dari daftar petani.");
  }
  if (ownerId !== null && ownerId !== body.farmerId && !db.get("farmers", ownerId)) {
    throw new ApiError(409, "Pemilik lahan yang dipilih sudah tidak tersedia.");
  }
  var lat = hasOwn(body, "latitude") ? body.latitude : existing.latitude === undefined ? null : existing.latitude;
  var lng = hasOwn(body, "longitude") ? body.longitude : existing.longitude === undefined ? null : existing.longitude;
  if ((lat !== null || lng !== null) &&
      (typeof lat !== "number" || typeof lng !== "number" || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)) {
    throw new ApiError(400, "Isi lintang (-90 hingga 90) dan bujur (-180 hingga 180), atau kosongkan keduanya.");
  }
  f.area = body.area;
  f.farmer_id = body.farmerId;
  f.owner_id = ownerId || "";
  f.latitude = lat;
  f.longitude = lng;
  return f;
}

function readRegistryInput(r, table) {
  if (table === "plots" && r.form) {
    var form = r.form;
    var allowed = ["plot", "inspection", "photo", "season"];
    if (Object.keys(form).some(function (k) { return allowed.indexOf(k) < 0; })) throw new ApiError(400, "Format data tidak valid.");
    var body = parseObject(form.plot);
    var inspection;
    if (hasOwn(form, "inspection")) {
      var i = parseObject(form.inspection);
      inspection = { date: i.date, condition: i.condition, notes: i.notes, finding: i.finding, photo: form.photo };
    } else if (hasOwn(form, "photo")) {
      throw new ApiError(400, "Isi inspeksi untuk melampirkan foto.");
    }
    var season;
    if (hasOwn(form, "season")) {
      var s = parseObject(form.season);
      var startDate = readDate(s.startDate, "Tanggal tanam");
      var expected = readDate(s.expectedHarvestDate, "Perkiraan panen", true);
      if (expected && expected < startDate) throw new ApiError(400, "Perkiraan panen harus pada atau setelah tanggal tanam.");
      season = { id: hasOwn(s, "id") && s.id !== undefined ? readId(s.id, "musim tanam") : undefined, startDate: startDate, expectedHarvestDate: expected };
    }
    return { body: body, multipart: true, inspection: inspection, season: season };
  }
  return { body: jsonBody(r) };
}

function inspectionFields(input, plotId) {
  var f = {
    plot_id: plotId,
    notes: readText(input.notes, "Catatan", 2000, false),
    date: readDate(input.date, "Tanggal"),
    condition: readChoice(input.condition, "kondisi lahan", ["baik", "perlu-perhatian", "kritis"]),
  };
  if (input.finding !== undefined) {
    f.finding = readChoice(input.finding, "temuan utama", ["umum", "air", "gulma", "opt", "nutrisi", "siap-panen"]);
  }
  return f;
}

function savePlotIntake(db, plotId, input) {
  var result = {};
  var season = input.season;
  var photo = null;
  var inspectionData = null;
  if (input.inspection) {
    inspectionData = inspectionFields(input.inspection, plotId);
    photo = readPhoto(input.inspection.photo, false);
  }
  if (season) {
    if (season.id) {
      var s = db.get("seasons", season.id);
      if (!s || s.plot_id !== plotId) throw new ApiError(409, UNAVAILABLE_SEASON);
      result.season = publicSeason(db.update("seasons", season.id, { start_date: season.startDate, expected_harvest_date: season.expectedHarvestDate }));
    } else {
      result.season = publicSeason(db.insert("seasons", {
        id: Utilities.getUuid(), plot_id: plotId, start_date: season.startDate, expected_harvest_date: season.expectedHarvestDate,
        stage: season.startDate <= today() ? "tanam" : "persiapan", expected_kg: null, notes: "", created_at: Date.now(),
      }));
    }
  }
  if (inspectionData) {
    var id = Utilities.getUuid();
    inspectionData.id = id;
    inspectionData.created_at = Date.now();
    if (!inspectionData.finding) inspectionData.finding = "umum";
    inspectionData.photo_id = photo ? savePhoto(photo, "inspections", "pengamatan_" + id.slice(0, 8), inspectionData.date) : "";
    result.inspection = publicInspection(db.insert("inspections", inspectionData));
  }
  return result;
}

function handleRegistry(r) {
  var db = new Db(r.user);
  if (r.path === "/api/registry" && r.method === "GET") {
    var sort = byDesc("created_at", "id");
    return {
      status: 200,
      data: {
        farmers: db.all("farmers").slice().sort(sort).map(publicFarmer),
        plots: db.all("plots").slice().sort(sort).map(publicPlot),
      },
    };
  }
  var match = /^\/api\/(farmers|plots)(?:\/([0-9a-f-]{36}))?$/.exec(r.path);
  if (!match) throw new ApiError(404, "Alamat tidak ditemukan.");
  var table = match[1], id = match[2];
  var spec = REG[table];
  var toPublic = table === "farmers" ? publicFarmer : publicPlot;

  if (r.method === "POST" && !id) {
    var input = readRegistryInput(r, table);
    if (input.season && input.season.id) throw new ApiError(409, UNAVAILABLE_SEASON);
    var fields = registryFields(db, input.body, table);
    if (input.inspection) { inspectionFields(input.inspection, "x"); readPhoto(input.inspection.photo, false); }
    var recordId = Utilities.getUuid();
    fields.id = recordId;
    fields.code = spec.prefix + "-" + recordId.replace(/-/g, "").slice(0, 10).toUpperCase();
    fields.created_at = Date.now();
    var created = toPublic(db.insert(table, fields));
    if (!input.multipart) return { status: 201, data: created };
    var intake = savePlotIntake(db, recordId, input);
    return { status: 201, data: { plot: created, season: intake.season, inspection: intake.inspection } };
  }

  if (r.method === "PATCH" && id) {
    var existing = db.get(table, id);
    if (!existing) throw new ApiError(404, spec.label + " tidak ditemukan.");
    var patchInput = readRegistryInput(r, table);
    var patchFields = registryFields(db, patchInput.body, table, existing);
    if (patchInput.season && patchInput.season.id) {
      var season = db.get("seasons", patchInput.season.id);
      if (!season || season.plot_id !== id) throw new ApiError(409, UNAVAILABLE_SEASON);
    }
    if (patchInput.inspection) { inspectionFields(patchInput.inspection, id); readPhoto(patchInput.inspection.photo, false); }
    var updated = toPublic(db.update(table, id, patchFields));
    if (!patchInput.multipart) return { status: 200, data: updated };
    var patchIntake = savePlotIntake(db, id, patchInput);
    return { status: 200, data: { plot: updated, season: patchIntake.season, inspection: patchIntake.inspection } };
  }

  if (r.method === "DELETE" && id) {
    if (!db.get(table, id)) throw new ApiError(404, spec.label + " tidak ditemukan.");
    if (table === "farmers") {
      if (db.all("plots").some(function (p) { return p.farmer_id === id || p.owner_id === id; })) {
        throw new ApiError(409, "Petani masih tercatat sebagai pemilik atau pengelola lahan.");
      }
      var linked = db.all("loans").some(function (l) { return l.farmer_id === id; }) ||
        db.all("harvest_payments").some(function (p) { return p.farmer_id === id; });
      if (linked) throw new ApiError(409, "Data masih terhubung ke catatan budidaya atau pinjaman.");
    } else {
      var used = ["seasons", "inspections", "loans", "harvests"].some(function (t) {
        return db.all(t).some(function (x) { return x.plot_id === id; });
      });
      if (used) throw new ApiError(409, "Data masih terhubung ke catatan budidaya atau pinjaman.");
    }
    db.remove(table, id);
    return { status: 200, data: { id: id } };
  }
  throw new ApiError(405, "Metode tidak tersedia.");
}

// ---------------------------------------------------------------------------
// Monitoring: musim tanam, pengamatan, pinjaman, panen
// ---------------------------------------------------------------------------
var MON = {
  seasons: { label: "Musim tanam", dateCol: "start_date", toPublic: publicSeason },
  inspections: { label: "Inspeksi", dateCol: "date", toPublic: publicInspection },
  loans: { label: "Pinjaman", dateCol: "date" },
  harvests: { label: "Panen", dateCol: "date", toPublic: publicHarvest },
};

function monitoringPublic(db, table, record) {
  if (table === "loans") return publicLoan(record, settledByLoan(db)[record.id]);
  return MON[table].toPublic(record, db);
}

function readOtherCosts(value) {
  if (!Array.isArray(value) || value.length > 50) throw new ApiError(400, "Masukkan paling banyak 50 biaya lain.");
  return JSON.stringify(value.map(function (cost) {
    if (!cost || typeof cost !== "object" || Array.isArray(cost)) throw new ApiError(400, "Format biaya lain tidak valid.");
    return { name: readText(cost.name, "Nama biaya lain", 120, true), amount: readNumber(cost.amount, "Jumlah biaya lain") };
  }));
}

function monitoringInput(r, table) {
  if (r.form && (table === "inspections" || table === "harvests")) {
    if (table === "inspections") return r.form;
    var payload = r.form.harvest;
    if (typeof payload !== "string") throw new ApiError(400, "Format data tidak valid.");
    var input = parseObject(payload);
    input.receipt = r.form.receipt;
    return input;
  }
  return jsonBody(r);
}

const SEED_VARIETIES = [
  "Benih A3 Merah",
  "Benih A2 Merah",
  "Benih Berlian putih",
  "Benih hitam pekat",
  "Benih hitam melik",
  "Benih Unggul nasional",
];

const LITER_PRODUCTS = [
  "Coryne",
  "Pseudonomas fluorescence",
  "Vertylisium",
  "Metarizium",
  "Beuveria",
  "Pasmapan",
];

const SAPRODI_ITEMS = [
  ...SEED_VARIETIES,
  "Pupuk organik",
  ...LITER_PRODUCTS,
  "Nematoda",
  "Lainnya",
];

const saprodiUnits = new Map([
  ...SEED_VARIETIES.map((item) => [item, "Kg"]),
  ["Pupuk organik", "Kg"],
  ...LITER_PRODUCTS.map((item) => [item, "Liter"]),
  ["Nematoda", "Sachet"],
]);

function saprodiUnit(item) {
  return saprodiUnits.get(item.trim());
}

function readRecommendations(value, previous = []) {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new ApiError(400, "Format rekomendasi saprodi tidak valid.");
    }
  }
  if (!Array.isArray(value) || value.length > SAPRODI_ITEMS.length) {
    throw new ApiError(400, "Pilih rekomendasi dari daftar saprodi yang tersedia.");
  }
  const ids = new Set();
  const items = new Set();
  const previousById = new Map(previous.map((entry) => [entry.id, entry]));
  return JSON.stringify(value.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new ApiError(400, "Format rekomendasi saprodi tidak valid.");
    }
    const id = readId(entry.id, "rekomendasi saprodi");
    const item = readChoice(entry.item, "saprodi", SAPRODI_ITEMS);
    if (ids.has(id) || items.has(item)) throw new ApiError(400, "Saprodi yang sama hanya dapat direkomendasikan sekali per pengamatan.");
    ids.add(id);
    items.add(item);
    const quantity = readNumber(entry.quantity, "Jumlah rekomendasi", { positive: true });
    if (quantity > 1000000) throw new ApiError(400, "Jumlah rekomendasi maksimal 1.000.000.");
    const prior = previousById.get(id);
    const automaticUnit = saprodiUnit(item);
    const unit = automaticUnit
      ? (prior?.item === item ? prior.unit ?? automaticUnit : automaticUnit)
      : readText(entry.unit, "Satuan rekomendasi", 40, true);
    const recommendation = { id, item, quantity, unit };
    if (item === "Lainnya") recommendation.detail = readText(entry.detail, "Nama saprodi lainnya", 120, true);
    return recommendation;
  }));
}

function monitoringFields(db, table, input, old) {
  var plotId = table === "loans" && !input.plotId ? "" : readId(input.plotId, "lahan");
  var plot = plotId && db.get("plots", plotId);
  if (plotId && !plot) throw new ApiError(409, "Lahan yang dipilih sudah tidak tersedia.");
  if (table === "inspections") {
    var observation = inspectionFields(input, plotId);
    var linked = hasOwn(input, "seasonId") ? input.seasonId : old?.season_id;
    observation.season_id = linked ? readId(linked, "musim tanam") : "";
    if (linked && db.get("seasons", linked)?.plot_id !== plotId) throw new ApiError(409, "Musim tanam tidak sesuai lahan.");
    if (hasOwn(input, "damagePct")) {
      var damage = input.damagePct;
      observation.damage_pct = readNumber(damage == null || damage === "" ? null : Number(damage), "Kerusakan", { percentage: true, nullable: true });
    }
    var previous = parseList(old?.recommendations);
    observation.recommendations = readRecommendations(input.recommendations ?? previous, previous);
    var next = parseList(observation.recommendations);
    observation.approved = JSON.stringify(parseList(old?.approved).filter(function (id) {
      return old.plot_id === plotId && next.some(function (n) {
        return n.id === id && JSON.stringify(n) === JSON.stringify(previous.find(function (x) { return x.id === id; }));
      });
    }));
    db.all("loans").forEach(function (loan) {
      if (!old || loan.inspection_id !== old.id) return;
      var match = function (entry) { return entry.id === loan.recommendation_id; };
      if (old.plot_id !== plotId || JSON.stringify(previous.find(match)) !== JSON.stringify(next.find(match)))
        throw new ApiError(409, "Rekomendasi yang sudah diverifikasi tidak bisa diubah atau dihapus.");
    });
    return observation;
  }
  var f = { plot_id: plotId, notes: readText(input.notes, "Catatan", 2000, false) };

  if (table === "seasons") {
    f.start_date = readDate(input.startDate, "Tanggal mulai");
    f.expected_harvest_date = readDate(input.expectedHarvestDate, "Perkiraan tanggal panen", true);
    var age = hasOwn(input, "varietyDays") ? input.varietyDays : old?.variety_days ?? null;
    var shift = input.harvestAdjustmentDays ?? old?.harvest_adjustment_days ?? 0;
    if (!Number.isInteger(shift) || Math.abs(shift) > 999 || (age === null && shift !== 0))
      throw new ApiError(400, "Penyesuaian panen tidak valid.");
    if (age !== null) {
      if (!Number.isInteger(age) || age < 1 || age > 1000 || age + shift < 1 || age + shift > 1000)
        throw new ApiError(400, "Umur panen harus antara 1 dan 1.000 hari.");
      f.expected_harvest_date = readDate(new Date(Date.parse(f.start_date + "T00:00:00Z") + (age + shift) * 86400000).toISOString().slice(0, 10), "Tanggal panen");
    }
    f.variety_days = age;
    f.harvest_adjustment_days = shift;
    if (hasOwn(input, "variety")) f.variety = input.variety ? readChoice(input.variety, "varietas", SEED_VARIETIES) : "";
    if (hasOwn(input, "productivityKgHa")) {
      f.productivity_kg_ha = readNumber(input.productivityKgHa, "Produktivitas", { nullable: true });
      if (f.productivity_kg_ha > 1000000) throw new ApiError(400, "Produktivitas maksimal 1.000.000 kg/ha.");
    }
    if (old && old.plot_id !== plotId) checkSeasonLinks(db, old.id);
    if (f.expected_harvest_date && f.expected_harvest_date < f.start_date) {
      throw new ApiError(400, "Perkiraan panen harus pada atau setelah tanggal mulai musim tanam.");
    }
    f.stage = readChoice(input.stage, "tahap", ["persiapan", "semai", "tanam", "vegetatif", "generatif", "siap-panen", "selesai", "batal"]);
    if (hasOwn(input, "expectedKg")) f.expected_kg = readNumber(input.expectedKg, "Potensi hasil musim tanam", { nullable: true });
    return f;
  }

  f.date = readDate(input.date, "Tanggal");

  if (table === "loans") {
    var farmerId = readId(input.farmerId, "petani");
    if (!db.get("farmers", farmerId)) throw new ApiError(409, "Petani yang dipilih sudah tidak tersedia.");
    var quantity = readNumber(input.quantity, "Jumlah barang", { positive: true });
    var unitPrice = readNumber(input.unitPrice, "Harga satuan");
    var paid = readNumber(input.paidAmount, "Jumlah yang telah dibayar");
    var total = quantity * unitPrice;
    var tolerance = Math.max(0.005, Number.EPSILON * Math.max(total, paid) * 4);
    if (!isFinite(total)) throw new ApiError(400, "Total pinjaman terlalu besar.");
    if (paid - total > tolerance) throw new ApiError(400, "Jumlah yang telah dibayar tidak boleh melebihi total pinjaman.");
    f.farmer_id = farmerId;
    f.item = readText(input.item, "Nama barang", 120, true);
    f.quantity = quantity;
    f.inspection_id = input.inspectionId ? readId(input.inspectionId, "pengamatan") : "";
    f.recommendation_id = input.recommendationId ? readId(input.recommendationId, "rekomendasi") : "";
    if (!!f.inspection_id !== !!f.recommendation_id || (old?.recommendation_id &&
        (old.recommendation_id !== f.recommendation_id || old.inspection_id !== f.inspection_id)))
      throw new ApiError(409, "Tautan rekomendasi tidak sesuai.");
    if (f.inspection_id) {
      var inspection = db.get("inspections", f.inspection_id);
      var rec = parseList(inspection?.recommendations).find(function (item) { return item.id === f.recommendation_id; });
      if (!plot || inspection?.plot_id !== plotId || !rec || ![plot.farmer_id, plot.owner_id, old?.farmer_id].includes(farmerId) ||
          (rec.item === "Lainnya" ? rec.detail : rec.item) !== f.item)
        throw new ApiError(409, "Petani, lahan, atau barang tidak cocok dengan rekomendasi.");
      if (db.all("loans").some(function (loan) { return loan.id !== old?.id && loan.recommendation_id === rec.id; }))
        throw new ApiError(409, "Rekomendasi sudah diverifikasi.");
      if (db.actor?.role === "finance" && !old?.recommendation_id && !parseList(inspection.approved).includes(rec.id))
        throw new ApiError(409, "Rekomendasi belum disetujui Super Admin.");
      f.unit = rec.unit;
    } else {
      f.unit = (old?.item === f.item && old.unit && saprodiUnit(f.item) ? old.unit : saprodiUnit(f.item)) || readText(input.unit, "Satuan", 40, true);
    }
    f.unit_price = unitPrice;
    f.payment = readChoice(input.payment, "metode pembayaran", ["tunai", "utang"]);
    f.paid_amount = paid;
    return f;
  }

  var seasonId = input.seasonId === null || input.seasonId === undefined || input.seasonId === "" ? "" : readId(input.seasonId, "musim tanam");
  if (seasonId) {
    var season = db.get("seasons", seasonId);
    if (!season || season.plot_id !== plotId) throw new ApiError(409, "Musim tanam yang dipilih harus berasal dari lahan ini.");
  }
  var jam = input.jam === undefined || input.jam === null ? "" : input.jam;
  if (typeof jam !== "string" || (jam !== "" && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(jam))) {
    throw new ApiError(400, "Jam panen harus memakai format JJ:MM.");
  }
  f.season_id = seasonId;
  f.jam = jam;
  f.responsible = readText(input.responsible, "Penanggung jawab", 120, false);
  f.pic = readText(input.pic, "Petugas", 120, false);
  f.vehicle = readText(input.vehicle, "Kendaraan", 120, false);
  f.labor_cost = readNumber(input.laborCost ?? old?.labor_cost ?? 0, "Biaya tenaga kerja");
  f.transport_cost = readNumber(input.transportCost ?? old?.transport_cost ?? 0, "Biaya angkut");
  f.other_costs = readOtherCosts(input.otherCosts ?? parseList(old?.other_costs));
  f.expected_kg = readNumber(input.expectedKg, "Perkiraan berat", { nullable: true });
  f.actual_kg = readNumber(input.actualKg, "Berat aktual", { nullable: true });
  if (seasonId && f.actual_kg != null) {
    f.expected_kg = old?.actual_kg != null && old.season_id === seasonId
      ? old.expected_kg : publicSeason(db.get("seasons", seasonId), db).expectedKg ?? f.expected_kg;
  }
  f.price_per_kg = readNumber(input.pricePerKg, "Harga per kilogram", { nullable: true });
  f.hampa_pct = readNumber(input.hampaPct, "Persentase hampa", { percentage: true, nullable: true });
  f.water_pct = readNumber(input.waterPct, "Kadar air", { percentage: true, nullable: true });
  f.sack_count = readNumber(input.sackCount, "Jumlah karung", { integer: true, nullable: true });
  f.cvl_pct = readNumber(input.cvlPct, "Persentase CVL", { percentage: true, nullable: true });
  f.green_pct = readNumber(input.greenPct, "Persentase hijau", { percentage: true, nullable: true });
  if (hasOwn(input, "receiptNumber")) f.receipt_number = readText(input.receiptNumber, "Nomor nota timbang", 120, false);
  return f;
}

var RECEIPT_REQUIRED = "Nomor dan foto nota timbang wajib diisi saat mencatat hasil timbang.";
var PAYMENT_ACTIVE = "Batalkan pembayaran aktif sebelum mengubah petak atau data yang menentukan nilai panen.";
var LOAN_HISTORY = "Pinjaman ini memiliki riwayat potongan panen. Petak, petani, dan jenis transaksi tidak bisa diubah, dan catatannya tidak bisa dihapus.";

function hasActivePayment(db, harvestId) {
  return db.all("harvest_payments").some(function (p) { return p.harvest_id === harvestId && p.voided_at === null; });
}

function checkLoanUpdate(db, old, f) {
  var changedKey = f.plot_id !== old.plot_id || f.farmer_id !== old.farmer_id || f.payment !== old.payment;
  if (changedKey && loanHasHistory(db, old.id)) throw new ApiError(409, LOAN_HISTORY);
  var settled = settledByLoan(db)[old.id];
  if (settled !== undefined && round2(f.quantity * f.unit_price - f.paid_amount - settled) < 0) {
    throw new ApiError(409, "Jumlah pembayaran langsung dan potongan panen melebihi nilai pinjaman.");
  }
}

function checkHarvest(db, old, f, newPhotoId) {
  var receipt = f.receipt_number !== undefined ? f.receipt_number : old ? old.receipt_number : "";
  var receiptBlank = String(receipt || "").trim() === "";
  if (!old) {
    if ((!newPhotoId && (!receiptBlank || f.actual_kg !== null)) || (newPhotoId && receiptBlank)) throw new ApiError(400, RECEIPT_REQUIRED);
    return;
  }
  if ((!newPhotoId && (!receiptBlank || (old.actual_kg === null && f.actual_kg !== null))) || (newPhotoId && receiptBlank)) {
    throw new ApiError(400, RECEIPT_REQUIRED);
  }
  var nextVersion = f.actual_kg !== null && old.actual_kg === null ? 2 : old.refaction_version;
  var changed = ["plot_id", "actual_kg", "price_per_kg", "hampa_pct", "water_pct", "cvl_pct", "green_pct", "sack_count"].some(function (k) {
    return f[k] !== old[k];
  }) || nextVersion !== old.refaction_version;
  if (changed && hasActivePayment(db, old.id)) throw new ApiError(409, PAYMENT_ACTIVE);
}

function writeMonitoring(db, table, r, id) {
  var input = monitoringInput(r, table);
  var old = id ? db.get(table, id) : null;
  if (table === "harvests" && r.user.role === "field") {
    if (input.pricePerKg != null || ["laborCost","transportCost","otherCosts"].some(function (key) { return hasOwn(input,key); })) deny();
    input.pricePerKg = old?.price_per_kg ?? null;
  }
  var f = monitoringFields(db, table, input, old);
  if (id && !old) throw new ApiError(404, MON[table].label + " tidak ditemukan.");
  var creating = !id;
  var recordId = id || Utilities.getUuid();

  if (table === "loans" && old) checkLoanUpdate(db, old, f);

  var photo = null, removePhoto = false, photoCol = null;
  if (table === "inspections") {
    photoCol = "photo_id";
    removePhoto = input.removePhoto === true || input.removePhoto === "true";
    photo = readPhoto(input.photo, removePhoto);
  } else if (table === "harvests") {
    photoCol = "receipt_photo_id";
    photo = readPhoto(input.receipt, false);
  }

  if (table === "harvests") {
    var predicted = photo ? "pending" : old ? old.receipt_photo_id : "";
    checkHarvest(db, old, f, predicted);
    if (creating) f.refaction_version = 2;
    else if (f.actual_kg !== null && old.actual_kg === null) f.refaction_version = 2;
  }

  var previousPhoto = old && photoCol ? old[photoCol] : "";
  if (photoCol && (photo || removePhoto)) {
    f[photoCol] = photo ? savePhoto(photo, table, (table === "harvests" ? "nota_" : "pengamatan_") + recordId.slice(0, 8), f.date) : "";
  }

  var saved;
  if (creating) {
    f.id = recordId;
    f.created_at = Date.now();
    if (table === "inspections" && !f.finding) f.finding = "umum";
    saved = db.insert(table, f);
  } else {
    saved = db.update(table, recordId, f);
  }
  if (photoCol && (photo || removePhoto) && previousPhoto && previousPhoto !== saved[photoCol]) trashPhoto(previousPhoto);
  return { status: creating ? 201 : 200, data: monitoringPublic(db, table, saved) };
}

function checkSeasonLinks(db, id) {
  if (["harvests", "inspections"].some(function (table) {
    return db.all(table).some(function (row) { return row.season_id === id; });
  })) throw new ApiError(409, "Musim tanam masih terhubung ke panen atau pengamatan.");
}

function deleteMonitoring(db, table, id) {
  var record = db.get(table, id);
  if (!record) throw new ApiError(404, MON[table].label + " tidak ditemukan.");
  if (table === "seasons") checkSeasonLinks(db, id);
  if (table === "inspections" && db.all("loans").some(function (loan) { return loan.inspection_id === id; }))
    throw new ApiError(409, "Pengamatan sudah memiliki realisasi saprodi.");
  if (table === "loans" && loanHasHistory(db, id)) throw new ApiError(409, LOAN_HISTORY);
  if (table === "harvests" && db.all("harvest_payments").some(function (p) { return p.harvest_id === id; })) {
    throw new ApiError(409, "Panen ini memiliki riwayat pembayaran dan tidak bisa dihapus.");
  }
  db.remove(table, id);
  if (table === "inspections") trashPhoto(record.photo_id);
  if (table === "harvests") trashPhoto(record.receipt_photo_id);
  return { status: 200, data: { id: id } };
}

function handleMonitoring(r) {
  var db = new Db(r.user);
  if (r.path === "/api/monitoring" && r.method === "GET") {
    var settled = settledByLoan(db);
    var data = { schemaVersion: 2 };
    Object.keys(MON).forEach(function (table) {
      var rows = db.all(table).slice().sort(byDesc(MON[table].dateCol, "created_at", "id"));
      data[table] = rows.map(function (row) { return table === "loans" ? publicLoan(row, settled[row.id]) : MON[table].toPublic(row, db); });
    });
    data.settlements = db.all("harvests").map(function (h) { return settlementFor(db, h); });
    return { status: 200, data: data };
  }
  var match = /^\/api\/(seasons|inspections|loans|harvests)(?:\/([^/]+))?$/.exec(r.path);
  if (!match || (match[2] && !UUID.test(match[2]))) throw new ApiError(404, "Alamat tidak ditemukan.");
  var table = match[1], id = match[2];
  if ((r.method === "POST" && !id) || (r.method === "PATCH" && id)) return writeMonitoring(db, table, r, id);
  if (r.method === "DELETE" && id) return deleteMonitoring(db, table, id);
  throw new ApiError(405, "Metode tidak tersedia.");
}

// ---------------------------------------------------------------------------
// Pembayaran panen
// ---------------------------------------------------------------------------
function readMoney(value, label, minCents) {
  if (typeof value !== "number" || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) {
    throw new ApiError(400, label + " harus bernilai nol atau lebih dengan maksimal dua angka desimal.");
  }
  var cents = Math.round(value * 100);
  if (cents > 9007199254740991 || cents < (minCents || 0)) throw new ApiError(400, label + " di luar rentang yang dapat dicatat.");
  return cents;
}

function normalizedPayment(input) {
  var cashCents = readMoney(input.cashAmount, "Jumlah dibayar tunai");
  if (!Array.isArray(input.deductions) || input.deductions.length > 50) {
    throw new ApiError(400, "Masukkan maksimal 50 potongan saprodi per pembayaran.");
  }
  var seen = {};
  var deductions = input.deductions.map(function (d) {
    if (!d || typeof d !== "object" || Array.isArray(d)) throw new ApiError(400, "Format potongan saprodi tidak valid.");
    if (typeof d.loanId !== "string" || !UUID.test(d.loanId)) throw new ApiError(400, "Catatan pinjaman tidak valid.");
    if (seen[d.loanId]) throw new ApiError(400, "Setiap pinjaman hanya dapat dipilih sekali per pembayaran.");
    seen[d.loanId] = true;
    return { loanId: d.loanId, amount: readMoney(d.amount, "Jumlah potongan saprodi", 1) / 100 };
  }).sort(function (a, b) { return a.loanId < b.loanId ? -1 : a.loanId > b.loanId ? 1 : 0; });
  var total = deductions.reduce(function (s, d) { return s + Math.round(d.amount * 100); }, cashCents);
  if (total <= 0) throw new ApiError(400, "Masukkan jumlah tunai atau potongan saprodi yang dapat dicatat.");
  var idOf = function (v, label) {
    if (typeof v !== "string" || !UUID.test(v)) throw new ApiError(400, label + " tidak valid.");
    return v;
  };
  var note = input.note === undefined || input.note === null ? "" : input.note;
  if (typeof note !== "string" || note.length > 1000) throw new ApiError(400, "Catatan pembayaran harus berupa teks dengan panjang maksimal 1.000 karakter.");
  var date = input.date;
  if (!(typeof date === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date) && new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date)) {
    throw new ApiError(400, "Isi tanggal pembayaran yang valid.");
  }
  return {
    id: idOf(input.id, "ID pembayaran"), harvestId: idOf(input.harvestId, "Catatan panen"), farmerId: idOf(input.farmerId, "Petani penerima"),
    date: date, cashAmount: cashCents / 100, deductions: deductions, note: note.trim(),
  };
}

function samePayment(saved, next) {
  var prev = publicPayment(saved);
  if (prev.harvestId !== next.harvestId || prev.farmerId !== next.farmerId || prev.date !== next.date ||
      prev.cashAmount !== next.cashAmount || prev.note !== next.note || prev.deductions.length !== next.deductions.length) return false;
  var amounts = {};
  prev.deductions.forEach(function (d) { amounts[d.loanId] = d.amount; });
  return next.deductions.every(function (d) { return amounts[d.loanId] === d.amount; });
}

function paymentDetails(db, harvestId, farmerId) {
  var harvest = db.get("harvests", harvestId);
  if (!harvest) throw new ApiError(404, "Catatan panen tidak ditemukan.");
  var plot = db.get("plots", harvest.plot_id) || {};
  var payments = db.all("harvest_payments").filter(function (p) { return p.harvest_id === harvestId; });
  var active = payments.filter(function (p) { return p.voided_at === null; })
    .sort(function (a, b) { return a.created_at - b.created_at || (a.id < b.id ? -1 : 1); });
  var applied = appliedFor(db, harvestId);
  var payable = payableAmount(harvest);
  var settled = settledByLoan(db);
  var payee = active.length ? active[0].farmer_id : farmerId || plot.owner_id || plot.farmer_id;
  var loans = db.all("loans").filter(function (l) { return l.payment === "utang" && l.farmer_id === payee; })
    .map(function (l) {
      return { id: l.id, plotId: l.plot_id || null, farmerId: l.farmer_id, item: l.item, date: l.date, balance: round2(l.quantity * l.unit_price - l.paid_amount - (settled[l.id] || 0)) };
    })
    .filter(function (l) { return l.balance > 0; })
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1; });
  return {
    harvestId: harvest.id,
    plotId: harvest.plot_id,
    defaultFarmerId: plot.owner_id || plot.farmer_id || null,
    payableAmount: payable,
    payeeId: active.length ? active[0].farmer_id : null,
    loanFarmerId: payee,
    cashPaid: applied.cash / 100,
    debtDeducted: applied.debt / 100,
    remainingAmount: payable === null ? null : Math.max(0, Math.round(payable * 100) - applied.applied) / 100,
    payments: payments.slice().sort(byDesc("date", "created_at", "id")).map(function (p) { return publicPayment(p); }),
    loans: loans,
  };
}

function createPayment(db, payment) {
  var existing = db.get("harvest_payments", payment.id);
  if (existing) {
    if (!samePayment(existing, payment)) throw new ApiError(409, "ID pembayaran ini sudah digunakan untuk data lain. Muat ulang riwayat pembayaran.");
    return { status: 200, data: paymentDetails(db, payment.harvestId) };
  }
  var harvest = db.get("harvests", payment.harvestId);
  if (!harvest) throw new ApiError(404, "Catatan panen tidak ditemukan.");
  if (!db.get("farmers", payment.farmerId)) throw new ApiError(409, "Petani penerima tidak tersedia.");

  var payable = payableAmount(harvest);
  if (payable === null) throw new ApiError(409, "Lengkapi hasil timbang, harga kontrak, dan rafaksi sebelum mencatat pembayaran.");
  var active = db.all("harvest_payments").filter(function (p) { return p.harvest_id === harvest.id && p.voided_at === null; });
  if (active.some(function (p) { return p.farmer_id !== payment.farmerId; })) {
    throw new ApiError(409, "Gunakan petani penerima yang tercatat pada pembayaran sebelumnya untuk panen ini.");
  }
  var paidSoFar = active.reduce(function (s, p) { return s + p.cash_amount + deductionTotal(p); }, 0);
  var thisTotal = payment.cashAmount + payment.deductions.reduce(function (s, d) { return s + d.amount; }, 0);
  if (round2(thisTotal) > round2(payable - paidSoFar)) {
    throw new ApiError(409, "Total tunai dan potongan melebihi sisa pembayaran panen. Muat ulang riwayat untuk melihat saldo terbaru.");
  }
  var settled = settledByLoan(db);
  var stored = payment.deductions.map(function (d) {
    var loan = db.get("loans", d.loanId);
    if (!loan || loan.farmer_id !== payment.farmerId || loan.payment !== "utang") {
      throw new ApiError(409, "Pilih pinjaman saprodi milik petani penerima.");
    }
    if (d.amount > round2(loan.quantity * loan.unit_price - loan.paid_amount - (settled[loan.id] || 0))) {
      throw new ApiError(409, "Potongan melebihi sisa salah satu pinjaman saprodi. Muat ulang riwayat untuk melihat saldo terbaru.");
    }
    return { loanId: d.loanId, amount: d.amount, item: loan.item || "Pinjaman tidak tersedia" };
  });
  db.insert("harvest_payments", {
    id: payment.id, harvest_id: payment.harvestId, farmer_id: payment.farmerId, date: payment.date, cash_amount: payment.cashAmount,
    deductions: JSON.stringify(stored), note: payment.note, created_at: Date.now(), voided_at: null, void_reason: "",
  });
  return { status: 201, data: paymentDetails(db, payment.harvestId) };
}

function voidPayment(db, id, reason) {
  var p = db.get("harvest_payments", id);
  if (!p) throw new ApiError(404, "Pembayaran tidak ditemukan.");
  if (p.voided_at !== null) {
    if ((p.void_reason || "") !== reason) throw new ApiError(409, "Pembayaran ini sudah dibatalkan.");
    return { status: 200, data: paymentDetails(db, p.harvest_id) };
  }
  db.update("harvest_payments", id, { voided_at: Math.max(Date.now(), p.created_at), void_reason: reason });
  return { status: 200, data: paymentDetails(db, p.harvest_id) };
}

function handleHarvestPayments(r) {
  var db = new Db(r.user);
  var q = r.query || {};
  var withPlot = function (p) {
    var h = db.get("harvests", p.harvest_id);
    return publicPayment(p, { plotId: h ? h.plot_id : null });
  };
  if (r.path === "/api/harvest-payments") {
    if (r.method === "GET") {
      if (hasOwn(q, "reportMonth")) {
        var month = q.reportMonth;
        if (typeof month !== "string" || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError(400, "Pilih bulan laporan yang valid.");
        var rows = db.all("harvest_payments").filter(function (p) {
          if (String(p.date).slice(0, 7) === month) return true;
          var h = db.get("harvests", p.harvest_id);
          return h && String(h.date).slice(0, 7) === month;
        });
        return { status: 200, data: { payments: rows.sort(byDesc("date", "created_at", "id")).map(withPlot) } };
      }
      if (!hasOwn(q, "harvestId") && hasOwn(q, "farmerId")) {
        var farmerId = q.farmerId;
        if (typeof farmerId !== "string" || !UUID.test(farmerId)) throw new ApiError(400, "Catatan petani tidak valid.");
        if (!db.get("farmers", farmerId)) throw new ApiError(404, "Petani tidak ditemukan.");
        var list = db.all("harvest_payments").filter(function (p) { return p.farmer_id === farmerId; });
        return { status: 200, data: { payments: list.sort(byDesc("date", "created_at", "id")).map(withPlot) } };
      }
      var harvestId = q.harvestId;
      if (typeof harvestId !== "string" || !UUID.test(harvestId)) throw new ApiError(400, "Catatan panen tidak valid.");
      return { status: 200, data: paymentDetails(db, harvestId, q.farmerId) };
    }
    if (r.method === "POST") return createPayment(db, normalizedPayment(jsonBody(r)));
    throw new ApiError(405, "Metode tidak tersedia.");
  }
  var match = /^\/api\/harvest-payments\/([^/]+)\/void$/.exec(r.path);
  if (!match) throw new ApiError(404, "Alamat tidak ditemukan.");
  if (r.method !== "POST") throw new ApiError(405, "Metode tidak tersedia.");
  if (!UUID.test(match[1])) throw new ApiError(400, "ID pembayaran tidak valid.");
  var reason = readText(jsonBody(r).reason, "Alasan pembatalan", 1000, true);
  return voidPayment(db, match[1], reason);
}

// ---------------------------------------------------------------------------
// Jalankan sekali dari editor: bikin semua tab + pengguna contoh
// ---------------------------------------------------------------------------
function setup() {
  var db = new Db();
  Object.keys(TABLES).forEach(function (t) { db.sheet(t); });
  secret();
  photoFolder("inspections");
  var sheet1 = db.ss.getSheetByName("Sheet1") || db.ss.getSheetByName("Lembar1");
  if (sheet1 && db.ss.getSheets().length > 1 && sheet1.getLastRow() === 0) db.ss.deleteSheet(sheet1);
  console.log("Setup selesai. Daftarkan administrator di tab Pengguna.");
}
