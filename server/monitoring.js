const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_RECORD_BYTES = 32 * 1024;
const PHOTO_STAGING_SECONDS = 3600;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const photoColumns = { inspections: "photo_key", harvests: "receipt_photo_key" };

const plotFields = { plotId: "plot_id", notes: "notes" };
const datedFields = { ...plotFields, date: "date" };
const records = {
  seasons: {
    label: "Musim tanam",
    dateColumn: "start_date",
    fields: {
      ...plotFields,
      startDate: "start_date",
      stage: "stage",
      expectedHarvestDate: "expected_harvest_date",
      expectedKg: "expected_kg",
    },
  },
  inspections: {
    label: "Inspeksi",
    dateColumn: "date",
    fields: { ...datedFields, condition: "condition", finding: "finding" },
  },
  loans: {
    label: "Pinjaman",
    dateColumn: "date",
    fields: {
      ...datedFields,
      farmerId: "farmer_id",
      item: "item",
      quantity: "quantity",
      unit: "unit",
      unitPrice: "unit_price",
      payment: "payment",
      paidAmount: "paid_amount",
    },
  },
  harvests: {
    label: "Panen",
    dateColumn: "date",
    fields: {
      ...datedFields,
      seasonId: "season_id",
      jam: "jam",
      responsible: "responsible",
      pic: "pic",
      vehicle: "vehicle",
      laborCost: "labor_cost",
      transportCost: "transport_cost",
      otherCosts: "other_costs",
      expectedKg: "expected_kg",
      actualKg: "actual_kg",
      pricePerKg: "price_per_kg",
      hampaPct: "hampa_pct",
      waterPct: "water_pct",
      sackCount: "sack_count",
      cvlPct: "cvl_pct",
      greenPct: "green_pct",
      receiptNumber: "receipt_number",
      refactionVersion: "refaction_version",
    },
  },
};

for (const [table, spec] of Object.entries(records)) {
  const fields = Object.entries(spec.fields).map(([key, column]) => `${column} AS "${key}"`);
  if (photoColumns[table]) fields.push(photoColumns[table]);
  if (table === "loans") {
    fields.push('COALESCE((SELECT settled_amount FROM harvest_loan_deductions WHERE loan_id = loans.id), 0) AS "settledFromHarvest"');
  }
  spec.projection = ["id", ...fields].join(", ");
}

export const seasonProjection = records.seasons.projection;

export class MonitoringError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function respond(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function publicRecord(table, record) {
  if (table === "inspections") {
    const { photo_key: photoKey, ...inspection } = record;
    const version = photoKey?.split("/").at(-1);
    return { ...inspection, photoUrl: version ? `/api/inspection-photos/${record.id}?v=${version}` : "" };
  }
  if (table === "harvests") {
    const { receipt_photo_key: receiptKey, ...harvest } = record;
    const version = receiptKey?.split("/").at(-1);
    return {
      ...harvest,
      seasonId: harvest.seasonId ?? "",
      otherCosts: JSON.parse(harvest.otherCosts),
      receiptUrl: version ? `/api/harvest-receipts/${record.id}?v=${version}` : "",
    };
  }
  return record;
}

function readText(value, label, max, { required = false } = {}) {
  const normalized = value ?? "";
  if (typeof normalized !== "string" || normalized.length > max) {
    throw new MonitoringError(400, `${label} harus berupa teks (maks. ${max} karakter).`);
  }
  if (required && !normalized.trim()) throw new MonitoringError(400, `${label} wajib diisi.`);
  return normalized.trim();
}

export function readId(value, label) {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw new MonitoringError(400, `Pilih ${label} yang tersedia.`);
  }
  return value;
}

export function readDate(value, label, { optional = false } = {}) {
  if (optional && (value == null || value === "")) return "";
  if (typeof value === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value) return value;
  }
  throw new MonitoringError(400, `${label} harus berupa tanggal yang valid.`);
}

function readChoice(value, label, choices) {
  if (!choices.includes(value)) throw new MonitoringError(400, `Pilih ${label} yang tersedia.`);
  return value;
}

function readNumber(value, label, { positive = false, percentage = false, nullable = false, integer = false } = {}) {
  if (nullable && value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || (positive && value === 0)) {
    throw new MonitoringError(400, `${label} harus berupa angka ${positive ? "lebih dari nol" : "nol atau lebih"}.`);
  }
  if (percentage && value > 100) throw new MonitoringError(400, `${label} harus antara 0 dan 100 persen.`);
  if (integer && !Number.isSafeInteger(value)) throw new MonitoringError(400, `${label} harus berupa bilangan bulat.`);
  return value;
}

function readOtherCosts(value) {
  if (!Array.isArray(value) || value.length > 50) {
    throw new MonitoringError(400, "Masukkan paling banyak 50 biaya lain.");
  }
  return JSON.stringify(value.map((cost) => {
    if (!cost || typeof cost !== "object" || Array.isArray(cost)) {
      throw new MonitoringError(400, "Format biaya lain tidak valid.");
    }
    return {
      name: readText(cost.name, "Nama biaya lain", 120, { required: true }),
      amount: readNumber(cost.amount, "Jumlah biaya lain"),
    };
  }));
}

async function boundedBody(request, limit) {
  const tooLarge = () => new MonitoringError(413, "Ukuran kiriman melebihi batas. Ukuran foto maksimal 5 MB.");
  if (Number(request.headers.get("Content-Length")) > limit) throw tooLarge();
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks = [];
  let byteLength = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > limit) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readInspectionMultipart(request) {
  const bytes = await boundedBody(request, MAX_RECORD_BYTES + MAX_PHOTO_BYTES);
  const headers = { "Content-Type": request.headers.get("Content-Type") ?? "" };
  try {
    return await new Response(bytes, { headers }).formData();
  } catch {
    throw new MonitoringError(400, "Format data tidak valid.");
  }
}

async function readInput(request, table) {
  const contentType = request.headers.get("Content-Type") ?? "";
  const subtype = contentType.split(";", 1)[0].trim().toLowerCase();
  const multipart = Object.hasOwn(photoColumns, table) && subtype === "multipart/form-data";
  if (!multipart && subtype !== "application/json") {
    throw new MonitoringError(415, "Format data tidak didukung.");
  }
  if (multipart) {
    const form = await readInspectionMultipart(request);
    if (table === "inspections") return Object.fromEntries(form);
    const payload = form.get("harvest");
    if (typeof payload !== "string") throw new MonitoringError(400, "Format data tidak valid.");
    if (new TextEncoder().encode(payload).byteLength > MAX_RECORD_BYTES) {
      throw new MonitoringError(413, "Data panen terlalu panjang.");
    }
    return { ...parseJsonRecord(payload), receipt: form.get("receipt") };
  }
  const bytes = await boundedBody(request, MAX_RECORD_BYTES);
  return parseJsonRecord(new TextDecoder().decode(bytes));
}

function parseJsonRecord(payload) {
  try {
    const input = JSON.parse(payload);
    if (input && typeof input === "object" && !Array.isArray(input)) return input;
  } catch {
    throw new MonitoringError(400, "Format data tidak valid.");
  }
  throw new MonitoringError(400, "Format data tidak valid.");
}

function inspectionFields(input, plotId) {
  const fields = {
    plotId,
    notes: readText(input.notes, "Catatan", 2000),
    date: readDate(input.date, "Tanggal"),
    condition: readChoice(input.condition, "kondisi lahan", ["baik", "perlu-perhatian", "kritis"]),
  };
  if (input.finding !== undefined) {
    fields.finding = readChoice(input.finding, "temuan utama", ["umum", "air", "gulma", "opt", "nutrisi", "siap-panen"]);
  }
  return fields;
}

async function readFields(table, input, db) {
  const plotId = readId(input.plotId, "lahan");
  const plot = await db.prepare("SELECT id FROM plots WHERE id = ?").bind(plotId).first();
  if (!plot) throw new MonitoringError(409, "Lahan yang dipilih sudah tidak tersedia.");
  if (table === "inspections") return inspectionFields(input, plotId);
  const fields = { plotId, notes: readText(input.notes, "Catatan", 2000) };

  if (table === "seasons") {
    const startDate = readDate(input.startDate, "Tanggal mulai");
    const expectedHarvestDate = readDate(input.expectedHarvestDate, "Perkiraan tanggal panen", { optional: true });
    if (expectedHarvestDate && expectedHarvestDate < startDate) {
      throw new MonitoringError(400, "Perkiraan panen harus pada atau setelah tanggal mulai musim tanam.");
    }
    const season = {
      ...fields,
      startDate,
      stage: readChoice(input.stage, "tahap", ["persiapan", "semai", "tanam", "vegetatif", "generatif", "siap-panen", "selesai", "batal"]),
      expectedHarvestDate,
    };
    if (Object.hasOwn(input, "expectedKg")) {
      season.expectedKg = readNumber(input.expectedKg, "Potensi hasil musim tanam", { nullable: true });
    }
    return season;
  }

  fields.date = readDate(input.date, "Tanggal");

  if (table === "loans") {
    const farmerId = readId(input.farmerId, "petani");
    const farmer = await db.prepare("SELECT id FROM farmers WHERE id = ?").bind(farmerId).first();
    if (!farmer) throw new MonitoringError(409, "Petani yang dipilih sudah tidak tersedia.");
    const quantity = readNumber(input.quantity, "Jumlah barang", { positive: true });
    const unitPrice = readNumber(input.unitPrice, "Harga satuan");
    const paidAmount = readNumber(input.paidAmount, "Jumlah yang telah dibayar");
    const total = quantity * unitPrice;
    const tolerance = Math.max(0.005, Number.EPSILON * Math.max(total, paidAmount) * 4);
    if (!Number.isFinite(total)) throw new MonitoringError(400, "Total pinjaman terlalu besar.");
    if (paidAmount - total > tolerance) throw new MonitoringError(400, "Jumlah yang telah dibayar tidak boleh melebihi total pinjaman.");
    return {
      ...fields,
      farmerId,
      item: readText(input.item, "Nama barang", 120, { required: true }),
      quantity,
      unit: readText(input.unit, "Satuan", 40, { required: true }),
      unitPrice,
      payment: readChoice(input.payment, "metode pembayaran", ["tunai", "utang"]),
      paidAmount,
    };
  }

  const seasonId = input.seasonId == null || input.seasonId === "" ? null : readId(input.seasonId, "musim tanam");
  if (seasonId) {
    const season = await db.prepare("SELECT id FROM seasons WHERE id = ? AND plot_id = ?").bind(seasonId, plotId).first();
    if (!season) throw new MonitoringError(409, "Musim tanam yang dipilih harus berasal dari lahan ini.");
  }
  const jam = input.jam ?? "";
  if (typeof jam !== "string" || (jam !== "" && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(jam))) {
    throw new MonitoringError(400, "Jam panen harus memakai format JJ:MM.");
  }
  const harvest = {
    ...fields,
    seasonId,
    jam,
    responsible: readText(input.responsible, "Penanggung jawab", 120),
    pic: readText(input.pic, "Petugas", 120),
    vehicle: readText(input.vehicle, "Kendaraan", 120),
    laborCost: readNumber(input.laborCost, "Biaya tenaga kerja"),
    transportCost: readNumber(input.transportCost, "Biaya angkut"),
    otherCosts: readOtherCosts(input.otherCosts),
    expectedKg: readNumber(input.expectedKg, "Perkiraan berat", { nullable: true }),
    actualKg: readNumber(input.actualKg, "Berat aktual", { nullable: true }),
    pricePerKg: readNumber(input.pricePerKg, "Harga per kilogram", { nullable: true }),
    hampaPct: readNumber(input.hampaPct, "Persentase hampa", { percentage: true, nullable: true }),
    waterPct: readNumber(input.waterPct, "Kadar air", { percentage: true, nullable: true }),
    sackCount: readNumber(input.sackCount, "Jumlah karung", { integer: true, nullable: true }),
    cvlPct: readNumber(input.cvlPct, "Persentase CVL", { percentage: true, nullable: true }),
    greenPct: readNumber(input.greenPct, "Persentase hijau", { percentage: true, nullable: true }),
  };
  if (Object.hasOwn(input, "receiptNumber")) {
    harvest.receiptNumber = readText(input.receiptNumber, "Nomor nota timbang", 120);
  }
  return harvest;
}

async function readPhoto(file, removePhoto = false) {
  if (file == null || file === "" || (file instanceof File && file.size === 0 && file.name === "")) {
    return null;
  }
  if (removePhoto) throw new MonitoringError(400, "Pilih apakah foto diganti atau dihapus.");
  if (!(file instanceof File) || file.size === 0 || !PHOTO_TYPES.has(file.type)) {
    throw new MonitoringError(415, "Foto harus berformat JPEG, PNG, atau WebP.");
  }
  if (file.size > MAX_PHOTO_BYTES) throw new MonitoringError(413, "Ukuran foto maksimal 5 MB.");

  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const matches = (signature, offset = 0) => signature.every((value, index) => bytes[offset + index] === value);
  const valid = {
    "image/jpeg": matches([0xff, 0xd8, 0xff]),
    "image/png": matches([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    "image/webp": matches([0x52, 0x49, 0x46, 0x46]) && matches([0x57, 0x45, 0x42, 0x50], 8),
  };
  if (!valid[file.type]) throw new MonitoringError(415, "Isi foto tidak sesuai dengan formatnya.");
  return file;
}

async function drainPhotoCleanup(db, bucket) {
  if (!bucket) return;
  try {
    const { results } = await db.prepare(
      `SELECT cleanup.photo_key, cleanup.available_at FROM inspection_photo_cleanup AS cleanup
       WHERE cleanup.available_at <= unixepoch()
         AND NOT EXISTS (SELECT 1 FROM inspections WHERE photo_key = cleanup.photo_key)
         AND NOT EXISTS (SELECT 1 FROM harvests WHERE receipt_photo_key = cleanup.photo_key)
       ORDER BY cleanup.available_at LIMIT 12`,
    ).all();
    if (!results.length) return;
    await bucket.delete(results.map((row) => row.photo_key));
    const placeholders = results.map(() => "(?, ?)").join(", ");
    await db.prepare(
      `DELETE FROM inspection_photo_cleanup WHERE (photo_key, available_at) IN (${placeholders})`,
    ).bind(...results.flatMap((row) => [row.photo_key, row.available_at])).run();
  } catch (error) {
    console.warn("Deferred monitoring photo cleanup", error);
  }
}

async function releaseStagedPhoto(db, table, key) {
  if (!key) return;
  try {
    // A slow upload can finish after its staging lease has already been cleaned up.
    await db.prepare(
      `INSERT INTO inspection_photo_cleanup (photo_key, available_at)
       SELECT ?, 0 WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE ${photoColumns[table]} = ?)
       ON CONFLICT(photo_key) DO UPDATE SET available_at = 0`,
    ).bind(key, key).run();
  } catch (error) {
    console.warn("Deferred staged photo release", error);
  }
}

function enqueuePreviousPhoto(db, table, id, candidateKey) {
  const column = photoColumns[table];
  const stagingCheck = candidateKey ? `
    AND EXISTS (SELECT 1 FROM inspection_photo_cleanup WHERE photo_key = ? AND available_at > unixepoch())` : "";
  return db.prepare(
    `INSERT OR IGNORE INTO inspection_photo_cleanup (photo_key, available_at)
     SELECT ${column}, 0 FROM ${table} WHERE id = ? AND ${column} IS NOT NULL${stagingCheck}`,
  ).bind(id, ...(candidateKey ? [candidateKey] : []));
}

function writeStatement(db, table, fields, id, creating, candidateKey, atomicWithPlot = false) {
  const spec = records[table];
  const entries = Object.entries(fields);
  if (table === "harvests" && creating) entries.push(["refactionVersion", 2]);
  const columns = entries.map(([key]) => spec.fields[key] ?? key);
  const values = entries.map(([, value]) => value);
  const eligible = candidateKey
    ? "EXISTS (SELECT 1 FROM inspection_photo_cleanup WHERE photo_key = ? AND available_at > unixepoch())"
    : "1";
  const proof = candidateKey ? [candidateKey] : [];
  if (creating) {
    const placeholders = columns.map(() => "?").join(", ");
    if (atomicWithPlot) {
      // A lost staging lease must roll back the plot change as well as the inspection.
      return db.prepare(
        `INSERT INTO ${table} (id, created_at, ${columns.join(", ")})
         SELECT CASE WHEN ${eligible} THEN ? ELSE NULL END, ?, ${placeholders}
         WHERE EXISTS (SELECT 1 FROM plots WHERE id = ?) RETURNING ${spec.projection}`,
      ).bind(...proof, id, Date.now(), ...values, fields.plotId);
    }
    return db.prepare(
      `INSERT INTO ${table} (id, created_at, ${columns.join(", ")})
       SELECT ?, ?, ${placeholders} WHERE ${eligible} RETURNING ${spec.projection}`,
    ).bind(id, Date.now(), ...values, ...proof);
  }
  const assignments = columns.map((column) => `${column} = ?`);
  if (table === "harvests" && fields.actualKg !== null) {
    assignments.push("refaction_version = CASE WHEN actual_kg IS NULL THEN 2 ELSE refaction_version END");
  }
  return db.prepare(
    `UPDATE ${table} SET ${assignments.join(", ")} WHERE id = ? AND ${eligible} RETURNING ${spec.projection}`,
  ).bind(...values, id, ...proof);
}

async function preparePhotoWrite(db, bucket, table, fields, id, creating, { file, removePhoto, atomicWithPlot } = {}) {
  if (file && !bucket) throw new MonitoringError(503, "Penyimpanan foto belum tersedia. Coba lagi nanti.");

  const key = file ? `${table}/${id}/${crypto.randomUUID()}` : null;
  const finish = async () => {
    await releaseStagedPhoto(db, table, key);
    await drainPhotoCleanup(db, bucket);
  };
  try {
    if (key) {
      // Keep interrupted uploads eligible for later cleanup until D1 links the photo.
      await db.prepare(
        "INSERT INTO inspection_photo_cleanup (photo_key, available_at) VALUES (?, unixepoch() + ?)",
      ).bind(key, PHOTO_STAGING_SECONDS).run();
      await bucket.put(key, file, { httpMetadata: { contentType: file.type } });
    }

    const statements = [];
    const column = photoColumns[table];
    if (file || removePhoto) {
      if (!creating) statements.push(enqueuePreviousPhoto(db, table, id, key));
      fields = { ...fields, [column]: key };
    }
    const writeIndex = statements.length;
    statements.push(writeStatement(db, table, fields, id, creating, key, atomicWithPlot));
    if (key) {
      statements.push(db.prepare(
        `DELETE FROM inspection_photo_cleanup WHERE photo_key = ?
         AND EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND ${column} = ?)`,
      ).bind(key, id, key));
    }
    return { statements, writeIndex, key, finish };
  } catch (error) {
    await finish();
    throw error;
  }
}

export async function prepareInspectionCreation(db, bucket, input, plotId) {
  const fields = inspectionFields(input, plotId);
  const file = await readPhoto(input.photo);
  const write = await preparePhotoWrite(db, bucket, "inspections", fields, crypto.randomUUID(), true, {
    file,
    atomicWithPlot: true,
  });
  return {
    statements: write.statements,
    readResult(results) {
      const inspection = results[write.writeIndex].results[0];
      if (!inspection) throw new MonitoringError(409, "Inspeksi gagal ditautkan. Coba lagi.");
      return publicRecord("inspections", inspection);
    },
    finish: write.finish,
  };
}

async function writeRecord(request, db, bucket, table, existingId) {
  const input = await readInput(request, table);
  const fields = await readFields(table, input, db);
  const creating = !existingId;
  const id = existingId ?? crypto.randomUUID();
  if (!Object.hasOwn(photoColumns, table)) return writeStatement(db, table, fields, id, creating).first();

  const removePhoto = table === "inspections" && (input.removePhoto === true || input.removePhoto === "true");
  const file = await readPhoto(table === "inspections" ? input.photo : input.receipt, removePhoto);
  const write = await preparePhotoWrite(db, bucket, table, fields, id, creating, { file, removePhoto });
  try {
    const results = await db.batch(write.statements);
    const record = results[write.writeIndex].results[0];
    if (!record && write.key) {
      const exists = creating || await db.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(id).first();
      if (exists) throw new MonitoringError(409, "Foto gagal ditautkan. Coba lagi.");
    }
    return record;
  } finally {
    await write.finish();
  }
}

async function deleteRecord(db, bucket, table, id) {
  const deletion = db.prepare(`DELETE FROM ${table} WHERE id = ? RETURNING id`).bind(id);
  if (!Object.hasOwn(photoColumns, table)) return deletion.first();

  const [, deleted] = await db.batch([enqueuePreviousPhoto(db, table, id), deletion]);
  await drainPhotoCleanup(db, bucket);
  return deleted.results[0];
}

async function readPhotoResponse(db, bucket, table, id) {
  if (!bucket) throw new MonitoringError(503, "Penyimpanan foto belum tersedia. Coba lagi nanti.");
  const query = db.prepare(`SELECT ${photoColumns[table]} AS photo_key FROM ${table} WHERE id = ?`).bind(id);
  const current = await query.first();
  let photo = current?.photo_key ? await bucket.get(current.photo_key) : null;
  if (current?.photo_key && !photo) {
    const updated = await query.first();
    if (updated?.photo_key && updated.photo_key !== current.photo_key) photo = await bucket.get(updated.photo_key);
  }
  const contentType = photo?.httpMetadata?.contentType;
  if (!photo || !PHOTO_TYPES.has(contentType)) throw new MonitoringError(404, "Foto tidak ditemukan.");
  return new Response(photo.body, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function handleMonitoring(request, db, bucket, { development = false } = {}) {
  const { pathname, origin } = new URL(request.url);
  const path = pathname.replace(/\/$/, "");
  if (!development && !request.headers.get("oai-authenticated-user-id")) {
    return respond({ error: "Masuk dengan akun yang memiliki akses ke aplikasi." }, 401);
  }
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  const callerOrigin = request.headers.get("Origin");
  if (request.method !== "GET" && (
    fetchSite === "cross-site" || fetchSite === "same-site" ||
    (fetchSite !== "same-origin" && callerOrigin && callerOrigin !== origin)
  )) {
    return respond({ error: "Permintaan berasal dari situs lain." }, 403);
  }
  if (!db) return respond({ error: "Basis data belum tersedia. Coba lagi nanti." }, 503);

  try {
    if (path === "/api/monitoring" && request.method === "GET") {
      const tables = Object.entries(records);
      const queries = tables.map(([table, spec]) => db.prepare(
        `SELECT ${spec.projection} FROM ${table} ORDER BY ${spec.dateColumn} DESC, created_at DESC, id DESC`,
      ));
      queries.push(db.prepare(
        `SELECT harvests.id AS "harvestId", payable.payable_amount AS "payableAmount",
          max(0, CAST(round(payable.payable_amount * 100) AS INTEGER)
            - coalesce(applied.applied_cents, 0)) / 100.0 AS "remainingAmount"
         FROM harvests
         LEFT JOIN harvest_payable AS payable ON payable.harvest_id = harvests.id
         LEFT JOIN harvest_payment_applied AS applied ON applied.harvest_id = harvests.id`,
      ));
      const results = await db.batch(queries);
      const data = Object.fromEntries(tables.map(([table], index) => [
        table, results[index].results.map((record) => publicRecord(table, record)),
      ]));
      return respond({ ...data, settlements: results[tables.length].results });
    }

    const match = /^\/api\/(seasons|inspections|loans|harvests|inspection-photos|harvest-receipts)(?:\/([^/]+))?$/.exec(path);
    if (!match || (match[2] && !ID_PATTERN.test(match[2]))) {
      return respond({ error: "Alamat tidak ditemukan." }, 404);
    }
    const [, table, id] = match;
    if (id && request.method === "GET") {
      if (table === "inspection-photos") return await readPhotoResponse(db, bucket, "inspections", id);
      if (table === "harvest-receipts") return await readPhotoResponse(db, bucket, "harvests", id);
    }
    if (Object.hasOwn(records, table)) {
      const creating = request.method === "POST" && !id;
      if (creating || (request.method === "PATCH" && id)) {
        const record = await writeRecord(request, db, bucket, table, id);
        if (!record) throw new MonitoringError(creating ? 409 : 404, creating ? "Foto gagal ditautkan. Coba lagi." : `${records[table].label} tidak ditemukan.`);
        return respond(publicRecord(table, record), creating ? 201 : 200);
      }
      if (request.method === "DELETE" && id) {
        const deleted = await deleteRecord(db, bucket, table, id);
        if (!deleted) throw new MonitoringError(404, `${records[table].label} tidak ditemukan.`);
        return respond(deleted);
      }
    }
    return respond({ error: "Metode tidak tersedia." }, 405);
  } catch (error) {
    if (error instanceof MonitoringError) return respond({ error: error.message }, error.status);
    const detail = String(error);
    if (detail.includes("HARVEST_RECEIPT_REQUIRED")) {
      return respond({ error: "Nomor dan foto nota timbang wajib diisi saat mencatat hasil timbang." }, 400);
    }
    const paymentConflicts = {
      LOAN_PAYMENT_HISTORY: "Pinjaman ini memiliki riwayat potongan panen. Petak, petani, dan jenis transaksi tidak bisa diubah, dan catatannya tidak bisa dihapus.",
      LOAN_BALANCE_AFTER_UPDATE: "Jumlah pembayaran langsung dan potongan panen melebihi nilai pinjaman.",
      HARVEST_PAYMENT_HISTORY: "Panen ini memiliki riwayat pembayaran dan tidak bisa dihapus.",
      HARVEST_PAYMENT_ACTIVE: "Batalkan pembayaran aktif sebelum mengubah petak atau data yang menentukan nilai panen.",
    };
    const conflict = Object.keys(paymentConflicts).find((code) => detail.includes(code));
    if (conflict) return respond({ error: paymentConflicts[conflict] }, 409);
    if (detail.includes("FOREIGN KEY constraint failed")) {
      const message = path.startsWith("/api/seasons/")
        ? "Musim tanam masih terhubung ke catatan panen atau lahan tidak tersedia."
        : "Data yang dirujuk sudah tidak tersedia atau masih terhubung ke catatan lain.";
      return respond({ error: message }, 409);
    }
    console.error("Monitoring request failed", error);
    return respond({ error: "Data gagal diproses. Coba lagi." }, 500);
  }
}
