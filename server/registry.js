import { MonitoringError, prepareInspectionCreation, readDate, readId, readInspectionMultipart, seasonProjection } from "./monitoring.js";

const records = {
  farmers: {
    label: "Petani",
    prefix: "PT",
    columns: "id, code, name, village, district, phone, address, status, notes",
    fields: ["name", "village", "district", "phone", "address", "status", "notes"],
    statuses: new Set(["aktif", "nonaktif"]),
  },
  plots: {
    label: "Lahan",
    prefix: "LH",
    columns: 'id, code, farmer_id AS "farmerId", owner_id AS "ownerId", name, village, district, area, status, latitude, longitude, notes',
    fields: ["farmer_id", "owner_id", "name", "village", "district", "area", "status", "latitude", "longitude", "notes"],
    statuses: new Set(["organik", "konversi", "belum-diverifikasi"]),
  },
};

const labels = { name: "Nama", village: "Desa", district: "Kecamatan", phone: "Nomor HP", address: "Alamat", notes: "Catatan" };
const plotParts = new Set(["plot", "inspection", "photo", "season"]);
const unavailableSeason = "Musim tanam yang dipilih sudah tidak tersedia untuk lahan ini.";
const jakartaDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
});

class RegistryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function respond(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function readText(body, key, max, required = true) {
  const value = body[key] ?? "";
  if (typeof value !== "string" || value.length > max) {
    throw new RegistryError(400, `${labels[key]} harus berupa teks (maks. ${max} karakter).`);
  }
  if (required && !value.trim()) {
    throw new RegistryError(400, `${labels[key]} wajib diisi.`);
  }
  return value.trim();
}

function parseObject(raw) {
  if (typeof raw !== "string") throw new RegistryError(400, "Format data tidak valid.");
  if (raw.length > 16_384) throw new RegistryError(413, "Data terlalu panjang.");
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new RegistryError(400, "Format data tidak valid.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new RegistryError(400, "Format data tidak valid.");
  }
  return body;
}

function readSeason(input) {
  const id = Object.hasOwn(input, "id") ? readId(input.id, "musim tanam") : undefined;
  const startDate = readDate(input.startDate, "Tanggal tanam");
  const expectedHarvestDate = readDate(input.expectedHarvestDate, "Perkiraan panen", { optional: true });
  if (expectedHarvestDate && expectedHarvestDate < startDate) {
    throw new RegistryError(400, "Perkiraan panen harus pada atau setelah tanggal tanam.");
  }
  return { id, startDate, expectedHarvestDate };
}

async function readInput(request, table) {
  const contentType = request.headers.get("Content-Type")?.toLowerCase() ?? "";
  if (table === "plots" && contentType.split(";", 1)[0].trim() === "multipart/form-data") {
    const form = await readInspectionMultipart(request);
    const names = [...form.keys()];
    if (names.some((name) => !plotParts.has(name)) || new Set(names).size !== names.length) {
      throw new RegistryError(400, "Format data tidak valid.");
    }
    const body = parseObject(form.get("plot"));
    let inspection;
    if (form.has("inspection")) {
      const { date, condition, notes, finding } = parseObject(form.get("inspection"));
      inspection = { date, condition, notes, finding, photo: form.get("photo") };
    } else if (form.has("photo")) {
      throw new RegistryError(400, "Isi inspeksi untuk melampirkan foto.");
    }
    const season = form.has("season") ? readSeason(parseObject(form.get("season"))) : undefined;
    return { body, multipart: true, inspection, season };
  }
  if (!contentType.startsWith("application/json")) {
    throw new RegistryError(415, "Format data harus JSON.");
  }
  return { body: parseObject(await request.text()) };
}

async function readFields(body, collection, db, existing = {}) {
  const fields = {
    name: readText(body, "name", 120),
    village: readText(body, "village", 100),
    district: readText(body, "district", 100),
    notes: readText(body, "notes", 1_000, false),
    status: body.status,
  };
  if (!records[collection].statuses.has(fields.status)) {
    throw new RegistryError(400, "Pilih status yang tersedia.");
  }
  if (collection === "farmers") {
    fields.phone = readText(body, "phone", 40, false);
    fields.address = Object.hasOwn(body, "address") ? readText(body, "address", 500, false) : existing.address ?? "";
    return fields;
  }

  if (typeof body.area !== "number" || !Number.isFinite(body.area) || body.area <= 0 || body.area > 100000) {
    throw new RegistryError(400, "Luas lahan harus lebih dari 0 dan maksimal 100.000 ha.");
  }
  if (typeof body.farmerId !== "string" || !body.farmerId || body.farmerId.length > 80) {
    throw new RegistryError(400, "Pilih petani yang mengelola lahan ini.");
  }
  const farmer = await db.prepare("SELECT id FROM farmers WHERE id = ?").bind(body.farmerId).first();
  if (!farmer) throw new RegistryError(409, "Petani yang dipilih sudah tidak tersedia.");

  const ownerId = Object.hasOwn(body, "ownerId") ? body.ownerId || null : existing.ownerId ?? null;
  if (ownerId !== null && (typeof ownerId !== "string" || ownerId.length > 80)) {
    throw new RegistryError(400, "Pilih pemilik lahan dari daftar petani.");
  }
  if (ownerId !== null && ownerId !== body.farmerId) {
    const owner = await db.prepare("SELECT id FROM farmers WHERE id = ?").bind(ownerId).first();
    if (!owner) throw new RegistryError(409, "Pemilik lahan yang dipilih sudah tidak tersedia.");
  }
  const latitude = Object.hasOwn(body, "latitude") ? body.latitude : existing.latitude ?? null;
  const longitude = Object.hasOwn(body, "longitude") ? body.longitude : existing.longitude ?? null;
  if ((latitude !== null || longitude !== null) &&
      (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180)) {
    throw new RegistryError(400, "Isi lintang (-90 hingga 90) dan bujur (-180 hingga 180), atau kosongkan keduanya.");
  }
  return { ...fields, area: body.area, farmer_id: body.farmerId, owner_id: ownerId, latitude, longitude };
}

function writeSeason(db, plotId, { id, startDate, expectedHarvestDate }) {
  if (id) {
    return db.prepare(
      `UPDATE seasons SET start_date = ?, expected_harvest_date = ?
       WHERE id = ? AND plot_id = ? RETURNING ${seasonProjection}`,
    ).bind(startDate, expectedHarvestDate, id, plotId);
  }
  const parts = jakartaDate.formatToParts(new Date());
  const today = ["year", "month", "day"].map((type) => parts.find((part) => part.type === type).value).join("-");
  const stage = startDate <= today ? "tanam" : "persiapan";
  return db.prepare(
    `INSERT INTO seasons (id, plot_id, start_date, expected_harvest_date, stage, created_at)
     SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM plots WHERE id = ?)
     RETURNING ${seasonProjection}`,
  ).bind(crypto.randomUUID(), plotId, startDate, expectedHarvestDate, stage, Date.now(), plotId);
}

async function savePlotIntake(db, bucket, statement, plotId, { inspection: input, season }) {
  const seasonStatement = season ? writeSeason(db, plotId, season) : null;
  const inspection = input ? await prepareInspectionCreation(db, bucket, input, plotId) : null;
  try {
    const statements = [statement];
    if (seasonStatement) statements.push(seasonStatement);
    if (inspection) statements.push(...inspection.statements);
    const [written, ...results] = await db.batch(statements);
    const plot = written.results[0];
    if (!plot) return null;
    const savedSeason = seasonStatement ? results.shift().results[0] : undefined;
    return { plot, season: savedSeason, inspection: inspection?.readResult(results) };
  } catch (error) {
    const detail = String(error);
    if (season?.id && detail.includes("NOT NULL constraint failed: plots.name")) {
      throw new RegistryError(409, unavailableSeason);
    }
    if (detail.includes("NOT NULL constraint failed: inspections.id")) {
      throw new MonitoringError(409, "Foto gagal ditautkan. Coba lagi.");
    }
    throw error;
  } finally {
    await inspection?.finish();
  }
}

export async function handleRegistry(request, db, { development = false, bucket } = {}) {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/$/, "");
  if (!development && !request.headers.get("oai-authenticated-user-id")) {
    return respond({ error: "Masuk dengan akun yang memiliki akses ke aplikasi." }, 401);
  }
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  const callerOrigin = request.headers.get("Origin");
  if (request.method !== "GET" && (
    fetchSite === "cross-site" || fetchSite === "same-site" ||
    (fetchSite !== "same-origin" && callerOrigin && callerOrigin !== url.origin)
  )) {
    return respond({ error: "Permintaan berasal dari situs lain." }, 403);
  }
  if (!db) return respond({ error: "Basis data belum tersedia. Coba lagi nanti." }, 503);

  try {
    if (pathname === "/api/registry" && request.method === "GET") {
      const [farmers, plots] = await db.batch(
        Object.entries(records).map(([table, spec]) =>
          db.prepare(`SELECT ${spec.columns} FROM ${table} ORDER BY created_at DESC, id DESC`),
        ),
      );
      return respond({ farmers: farmers.results, plots: plots.results });
    }

    const match = /^\/api\/(farmers|plots)(?:\/([0-9a-f-]{36}))?$/.exec(pathname);
    if (!match) return respond({ error: "Alamat tidak ditemukan." }, 404);
    const [, table, id] = match;
    const spec = records[table];
    if (request.method === "POST" && !id) {
      const input = await readInput(request, table);
      const { body, multipart, season } = input;
      if (season?.id) throw new RegistryError(409, unavailableSeason);
      const fields = await readFields(body, table, db);
      const recordId = crypto.randomUUID();
      const code = `${spec.prefix}-${recordId.replaceAll("-", "").slice(0, 10).toUpperCase()}`;
      const values = spec.fields.map((key) => fields[key]);
      const placeholders = spec.fields.map(() => "?").join(", ");
      const insert = db.prepare(
        `INSERT INTO ${table} (id, code, ${spec.fields.join(", ")}, created_at)
         VALUES (?, ?, ${placeholders}, ?) RETURNING ${spec.columns}`,
      ).bind(recordId, code, ...values, Date.now());
      const created = multipart
        ? await savePlotIntake(db, bucket, insert, recordId, input)
        : await insert.first();
      return respond(created, 201);
    }
    if (request.method === "PATCH" && id) {
      const existing = await db.prepare(`SELECT ${spec.columns} FROM ${table} WHERE id = ?`).bind(id).first();
      if (!existing) throw new RegistryError(404, `${spec.label} tidak ditemukan.`);
      const input = await readInput(request, table);
      const { body, multipart, season } = input;
      const fields = await readFields(body, table, db, existing);
      const assignments = spec.fields.map((key) => `${key} = ?`);
      const values = spec.fields.map((key) => fields[key]);
      if (season?.id) {
        // A missing or reassigned season must abort the batch before writing an inspection.
        const nameIndex = spec.fields.indexOf("name");
        assignments[nameIndex] = `name = CASE
          WHEN EXISTS (SELECT 1 FROM seasons WHERE id = ? AND plot_id = plots.id) THEN ?
          ELSE NULL END`;
        values.splice(nameIndex, 0, season.id);
      }
      const update = db.prepare(
        `UPDATE ${table} SET ${assignments.join(", ")} WHERE id = ? RETURNING ${spec.columns}`,
      ).bind(...values, id);
      const updated = multipart
        ? await savePlotIntake(db, bucket, update, id, input)
        : await update.first();
      if (!updated) throw new RegistryError(404, `${spec.label} tidak ditemukan.`);
      return respond(updated);
    }
    if (request.method === "DELETE" && id) {
      const condition = table === "farmers"
        ? " AND NOT EXISTS (SELECT 1 FROM plots WHERE farmer_id = farmers.id OR owner_id = farmers.id)"
        : "";
      const deleted = await db.prepare(
        `DELETE FROM ${table} WHERE id = ?${condition} RETURNING id`,
      ).bind(id).first();
      if (deleted) return respond(deleted);

      const exists = await db.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(id).first();
      if (exists) {
        throw new RegistryError(409, "Petani masih tercatat sebagai pemilik atau pengelola lahan.");
      }
      throw new RegistryError(404, `${spec.label} tidak ditemukan.`);
    }
    return respond({ error: "Metode tidak tersedia." }, 405);
  } catch (error) {
    if (error instanceof RegistryError || error instanceof MonitoringError) return respond({ error: error.message }, error.status);
    if (String(error).includes("FOREIGN KEY constraint failed")) {
      const message = request.method === "DELETE"
        ? "Data masih terhubung ke catatan budidaya atau pinjaman."
        : "Pemilik atau pengelola yang dipilih sudah tidak tersedia.";
      return respond({ error: message }, 409);
    }
    console.error("Registry request failed", error);
    return respond({ error: "Data gagal diproses. Coba lagi." }, 500);
  }
}
