const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_DEDUCTIONS = 50;
const PAYMENT_COLUMNS = `id, harvest_id AS "harvestId", farmer_id AS "farmerId", date,
  cash_amount AS "cashAmount", deductions, note, created_at AS "createdAt",
  voided_at AS "voidedAt", void_reason AS "voidReason"`;

const PAYMENT_CONSTRAINTS = {
  PAYMENT_HARVEST_INCOMPLETE: [409, "Lengkapi hasil timbang, harga kontrak, dan rafaksi sebelum mencatat pembayaran."],
  PAYMENT_INVALID_AMOUNT: [400, "Jumlah pembayaran harus bernilai nol atau lebih dengan maksimal dua angka desimal."],
  PAYMENT_INVALID_DEDUCTIONS: [400, "Isi potongan saprodi yang valid."],
  PAYMENT_DUPLICATE_LOAN: [400, "Setiap pinjaman hanya dapat dipilih sekali per pembayaran."],
  PAYMENT_EMPTY: [400, "Masukkan jumlah tunai atau potongan saprodi."],
  PAYMENT_HARVEST_BALANCE: [409, "Total tunai dan potongan melebihi sisa pembayaran panen. Muat ulang riwayat untuk melihat saldo terbaru."],
  PAYMENT_FARMER_MISMATCH: [409, "Gunakan petani penerima yang tercatat pada pembayaran sebelumnya untuk panen ini."],
  PAYMENT_LOAN_INELIGIBLE: [409, "Pilih pinjaman saprodi milik petani penerima pada lahan ini."],
  PAYMENT_LOAN_BALANCE: [409, "Potongan melebihi sisa salah satu pinjaman saprodi. Muat ulang riwayat untuk melihat saldo terbaru."],
  PAYMENT_IMMUTABLE: [409, "Riwayat pembayaran yang tersimpan hanya dapat dibatalkan."],
  PAYMENT_ALREADY_VOIDED: [409, "Pembayaran ini sudah dibatalkan."],
  PAYMENT_INVALID_VOID: [400, "Isi alasan pembatalan pembayaran."],
};

class PaymentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function respond(payload, status = 200) {
  return Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
}

function readId(value, label) {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new PaymentError(400, `${label} tidak valid.`);
  }
  return value;
}

function readDate(value) {
  if (typeof value === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value) return value;
  }
  throw new PaymentError(400, "Isi tanggal pembayaran yang valid.");
}

function readText(value, label, required = false) {
  const text = value ?? "";
  if (typeof text !== "string" || text.length > 1_000) {
    throw new PaymentError(400, `${label} harus berupa teks dengan panjang maksimal 1.000 karakter.`);
  }
  if (required && !text.trim()) throw new PaymentError(400, `${label} wajib diisi.`);
  return text.trim();
}

function readMoney(value, label, minCents = 0) {
  if (typeof value !== "number" || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) {
    throw new PaymentError(400, `${label} harus bernilai nol atau lebih dengan maksimal dua angka desimal.`);
  }
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || cents < minCents) {
    throw new PaymentError(400, `${label} di luar rentang yang dapat dicatat.`);
  }
  return cents;
}

function readDeductions(value) {
  if (!Array.isArray(value) || value.length > MAX_DEDUCTIONS) {
    throw new PaymentError(400, `Masukkan maksimal ${MAX_DEDUCTIONS} potongan saprodi per pembayaran.`);
  }
  const seen = new Set();
  return value.map((deduction) => {
    if (!deduction || typeof deduction !== "object" || Array.isArray(deduction)) {
      throw new PaymentError(400, "Format potongan saprodi tidak valid.");
    }
    const loanId = readId(deduction.loanId, "Catatan pinjaman");
    if (seen.has(loanId)) throw new PaymentError(400, "Setiap pinjaman hanya dapat dipilih sekali per pembayaran.");
    seen.add(loanId);
    return { loanId, amount: readMoney(deduction.amount, "Jumlah potongan saprodi", 1) / 100 };
  }).sort((first, second) => first.loanId.localeCompare(second.loanId));
}

async function readInput(request) {
  const contentType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new PaymentError(415, "Format data harus JSON.");

  const tooLarge = () => new PaymentError(413, "Data pembayaran terlalu panjang.");
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) throw tooLarge();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) throw tooLarge();
    text += decoder.decode(chunk, { stream: true });
  }
  text += decoder.decode();

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new PaymentError(400, "Format data pembayaran tidak valid.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new PaymentError(400, "Format data pembayaran tidak valid.");
  }
  return payload;
}

function normalizedPayment(input) {
  const cashCents = readMoney(input.cashAmount, "Jumlah dibayar tunai");
  const deductions = readDeductions(input.deductions);
  const totalCents = deductions.reduce((sum, deduction) => sum + Math.round(deduction.amount * 100), cashCents);
  if (totalCents <= 0 || !Number.isSafeInteger(totalCents)) {
    throw new PaymentError(400, "Masukkan jumlah tunai atau potongan saprodi yang dapat dicatat.");
  }

  return {
    id: readId(input.id, "ID pembayaran"),
    harvestId: readId(input.harvestId, "Catatan panen"),
    farmerId: readId(input.farmerId, "Petani penerima"),
    date: readDate(input.date),
    cashAmount: cashCents / 100,
    deductions,
    note: readText(input.note, "Catatan pembayaran"),
  };
}

function publicPayment(row) {
  return { ...row, deductions: JSON.parse(row.deductions), voidReason: row.voidReason ?? "" };
}

function matchPayment(previous, next) {
  if (previous.harvestId !== next.harvestId || previous.farmerId !== next.farmerId
    || previous.date !== next.date || previous.cashAmount !== next.cashAmount || previous.note !== next.note
    || previous.deductions.length !== next.deductions.length) return false;
  const amounts = new Map(previous.deductions.map(({ loanId, amount }) => [loanId, amount]));
  return next.deductions.every(({ loanId, amount }) => amounts.get(loanId) === amount);
}

async function findPayment(db, id) {
  const row = await db.prepare(`SELECT ${PAYMENT_COLUMNS} FROM harvest_payments WHERE id = ?`).bind(id).first();
  return row ? publicPayment(row) : null;
}

async function farmerPayments(db, farmerId) {
  const existing = await db.prepare("SELECT id FROM farmers WHERE id = ?").bind(farmerId).first();
  if (!existing) throw new PaymentError(404, "Petani tidak ditemukan.");
  const { results } = await db.prepare(`
    SELECT ${PAYMENT_COLUMNS},
      (SELECT plot_id FROM harvests WHERE harvests.id = harvest_payments.harvest_id) AS "plotId"
    FROM harvest_payments WHERE farmer_id = ?
    ORDER BY date DESC, created_at DESC, id DESC
  `).bind(farmerId).all();
  return { payments: results.map(publicPayment) };
}

async function reportPayments(db, month) {
  if (typeof month !== "string" || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new PaymentError(400, "Pilih bulan laporan yang valid.");
  }
  const { results } = await db.prepare(`
    SELECT ${PAYMENT_COLUMNS},
      (SELECT plot_id FROM harvests WHERE harvests.id = harvest_payments.harvest_id) AS "plotId"
    FROM harvest_payments
    WHERE substr(date, 1, 7) = ?
      OR EXISTS (SELECT 1 FROM harvests WHERE harvests.id = harvest_payments.harvest_id AND substr(harvests.date, 1, 7) = ?)
    ORDER BY date DESC, created_at DESC, id DESC
  `).bind(month, month).all();
  return { payments: results.map(publicPayment) };
}

async function paymentDetails(db, harvestId) {
  const [summary, ledger, loans] = await db.batch([
    db.prepare(`
      SELECT harvest.id AS "harvestId", harvest.plot_id AS "plotId",
        COALESCE(plot.owner_id, plot.farmer_id) AS "defaultFarmerId",
        payable.payable_amount AS "payableAmount",
        (SELECT payment.farmer_id FROM harvest_payments AS payment
          WHERE payment.harvest_id = harvest.id AND payment.voided_at IS NULL
          ORDER BY payment.created_at, payment.id LIMIT 1) AS "payeeId",
        coalesce(applied.cash_cents, 0) / 100.0 AS "cashPaid",
        coalesce(applied.debt_cents, 0) / 100.0 AS "debtDeducted",
        max(0, CAST(round(payable.payable_amount * 100) AS INTEGER)
          - coalesce(applied.applied_cents, 0)) / 100.0 AS "remainingAmount"
      FROM harvests AS harvest
      JOIN plots AS plot ON plot.id = harvest.plot_id
      LEFT JOIN harvest_payable AS payable ON payable.harvest_id = harvest.id
      LEFT JOIN harvest_payment_applied AS applied ON applied.harvest_id = harvest.id
      WHERE harvest.id = ?
    `).bind(harvestId),
    db.prepare(`
      SELECT ${PAYMENT_COLUMNS} FROM harvest_payments
      WHERE harvest_id = ? ORDER BY date DESC, created_at DESC, id DESC
    `).bind(harvestId),
    db.prepare(`
      SELECT id, "farmerId", item, date, balance FROM (
        SELECT loan.id, loan.farmer_id AS "farmerId", loan.item, loan.date,
          ROUND(loan.quantity * loan.unit_price - loan.paid_amount - COALESCE(deductions.settled_amount, 0), 2) AS balance
        FROM loans AS loan
        LEFT JOIN harvest_loan_deductions AS deductions ON deductions.loan_id = loan.id
        WHERE loan.payment = 'utang' AND loan.plot_id = (SELECT plot_id FROM harvests WHERE id = ?)
      ) WHERE balance > 0 ORDER BY date, id
    `).bind(harvestId),
  ]);
  const detail = summary.results[0];
  if (!detail) throw new PaymentError(404, "Catatan panen tidak ditemukan.");
  return {
    ...detail,
    payments: ledger.results.map(publicPayment),
    loans: loans.results,
  };
}

function requireMatchingPayment(previous, next) {
  if (!matchPayment(previous, next)) {
    throw new PaymentError(409, "ID pembayaran ini sudah digunakan untuk data lain. Muat ulang riwayat pembayaran.");
  }
}

async function createPayment(db, payment) {
  const existing = await findPayment(db, payment.id);
  if (existing) {
    requireMatchingPayment(existing, payment);
    return respond(await paymentDetails(db, payment.harvestId));
  }

  const references = await db.prepare(`
    SELECT EXISTS(SELECT 1 FROM harvests WHERE id = ?) AS hasHarvest,
      EXISTS(SELECT 1 FROM farmers WHERE id = ?) AS hasFarmer
  `).bind(payment.harvestId, payment.farmerId).first();
  if (!references?.hasHarvest) throw new PaymentError(404, "Catatan panen tidak ditemukan.");
  if (!references.hasFarmer) throw new PaymentError(409, "Petani penerima tidak tersedia.");

  try {
    await db.prepare(`
      INSERT INTO harvest_payments (id, harvest_id, farmer_id, date, cash_amount, deductions, note, created_at)
      VALUES (?, ?, ?, ?, ?, (
        SELECT json_group_array(json_object('loanId', json_extract(deduction.value, '$.loanId'),
          'amount', json_extract(deduction.value, '$.amount'), 'item', COALESCE(loan.item, 'Pinjaman tidak tersedia')))
        FROM json_each(?) AS deduction
        LEFT JOIN loans AS loan ON loan.id = json_extract(deduction.value, '$.loanId')
      ), ?, ?)
      RETURNING id
    `).bind(payment.id, payment.harvestId, payment.farmerId, payment.date, payment.cashAmount,
      JSON.stringify(payment.deductions), payment.note, Date.now()).first();
  } catch (error) {
    // A concurrent retry can hit the balance trigger or the primary key constraint.
    const saved = await findPayment(db, payment.id);
    if (!saved) throw error;
    requireMatchingPayment(saved, payment);
    return respond(await paymentDetails(db, payment.harvestId));
  }

  return respond(await paymentDetails(db, payment.harvestId), 201);
}

async function voidPayment(db, id, reason) {
  const changed = await db.prepare(`
    UPDATE harvest_payments SET voided_at = MAX(?, created_at), void_reason = ?
    WHERE id = ? AND voided_at IS NULL RETURNING harvest_id AS "harvestId"
  `).bind(Date.now(), reason, id).first();
  if (changed) return respond(await paymentDetails(db, changed.harvestId));

  const existing = await findPayment(db, id);
  if (!existing) throw new PaymentError(404, "Pembayaran tidak ditemukan.");
  if (existing.voidReason !== reason) throw new PaymentError(409, "Pembayaran ini sudah dibatalkan.");
  return respond(await paymentDetails(db, existing.harvestId));
}

export async function handleHarvestPayments(request, db, { development = false } = {}) {
  const url = new URL(request.url);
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
    const path = url.pathname.replace(/\/$/, "");
    if (path === "/api/harvest-payments") {
      if (request.method === "GET") {
        if (url.searchParams.has("reportMonth")) {
          return respond(await reportPayments(db, url.searchParams.get("reportMonth")));
        }
        if (!url.searchParams.has("harvestId") && url.searchParams.has("farmerId")) {
          return respond(await farmerPayments(db, readId(url.searchParams.get("farmerId"), "Catatan petani")));
        }
        return respond(await paymentDetails(db, readId(url.searchParams.get("harvestId"), "Catatan panen")));
      }
      if (request.method === "POST") return await createPayment(db, normalizedPayment(await readInput(request)));
      return respond({ error: "Metode tidak tersedia." }, 405);
    }

    const match = /^\/api\/harvest-payments\/([^/]+)\/void$/.exec(path);
    if (!match) return respond({ error: "Alamat tidak ditemukan." }, 404);
    if (request.method !== "POST") return respond({ error: "Metode tidak tersedia." }, 405);
    const id = readId(match[1], "ID pembayaran");
    const { reason } = await readInput(request);
    return await voidPayment(db, id, readText(reason, "Alasan pembatalan", true));
  } catch (error) {
    if (error instanceof PaymentError) return respond({ error: error.message }, error.status);
    const errorText = String(error);
    for (const [code, [status, message]] of Object.entries(PAYMENT_CONSTRAINTS)) {
      if (errorText.includes(code)) return respond({ error: message }, status);
    }
    if (errorText.includes("FOREIGN KEY constraint failed")) {
      return respond({ error: "Catatan panen atau petani penerima tidak tersedia." }, 409);
    }
    console.error("Harvest payment request failed", error);
    return respond({ error: "Pembayaran belum dapat diproses. Coba lagi." }, 500);
  }
}
