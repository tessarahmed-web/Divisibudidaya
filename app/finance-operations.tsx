import { useEffect, useRef, useState } from "react";
import type { FormEvent, InputHTMLAttributes } from "react";
import { HarvestPayments } from "./harvest-payments";
import { calculateRefaction, REFACTION_STANDARD } from "./harvest-refaction";
import type { DeleteMonitoring, Harvest, Loan, Monitoring, Registry, SaveMonitoring } from "./operations-types";

type FinanceView = "saprodi" | "panen";
type FinanceProps = {
  view: FinanceView;
  registry: Registry;
  monitoring: Monitoring;
  onSave: SaveMonitoring;
  onDelete: DeleteMonitoring;
  onOpenPlots?: () => void;
  onPaymentsChanged?: () => void | Promise<void>;
};

type FinanceRecord = Loan | Harvest;
type Editor = { mode: "form" | "delete"; record?: FinanceRecord } | { mode: "payments"; record: Harvest };

const NUMBER = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
const CURRENCY = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const DATES = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const PAGE_SIZE = 10;
const QUALITY_FIELDS = [
  { name: "hampaPct", label: "Hampa (%)" },
  { name: "waterPct", label: "Kadar air (%)" },
  { name: "cvlPct", label: "Bulir varietas lain / CVL (%)" },
  { name: "greenPct", label: "Bulir hijau (%)" },
] as const;
type QualityName = typeof QUALITY_FIELDS[number]["name"];

const ICONS = {
  plus: "M12 5v14M5 12h14",
  search: "M16 11a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-1 4 5 5",
  pencil: "m5 15 9.5-9.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Zm8-8 3 3",
  close: "m6 6 12 12M18 6 6 18",
  trash: "M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5",
  box: "m3 7 9-4 9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4m-9 4v10m-4-16 9 4",
  calendar: "M3 6h18v15H3zm5-3v6m8-6v6M3 11h18m-12 5h6",
  money: "M3 6h18v12H3zm0 4a4 4 0 0 0 4-4m10 0a4 4 0 0 0 4 4M3 14a4 4 0 0 1 4 4m10 0a4 4 0 0 1 4-4m-7-2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  chevron: "m6 9 6 6 6-6",
} as const;

function FinanceIcon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      className="icon" width="24" height="24" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

function localToday() {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts();
  return ["year", "month", "day"].map((part) => date.find(({ type }) => type === part)?.value).join("-");
}

function dateLabel(date: string) {
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isNaN(parsed.valueOf()) ? date : DATES.format(parsed);
}

function localNumber(value?: number | null) {
  return value == null ? "" : String(value).replace(".", ",");
}

function parseLocalNumber(input: string) {
  const value = input.trim().replace(/\s/g, "");
  if (!value) return null;
  if (/^\d+(?:,\d+)?$/.test(value)) return Number(value.replace(",", "."));
  if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(value)) {
    return Number(value.replaceAll(".", "").replace(",", "."));
  }
  return /^\d+\.\d+$/.test(value) ? Number(value) : null;
}

function valueOf(data: FormData, field: string) {
  return String(data.get(field) ?? "").trim();
}

function requiredNumber(data: FormData, field: string, label: string, options: {
  min?: number; max?: number; fallback?: number;
} = {}) {
  const value = valueOf(data, field);
  if (!value && options.fallback !== undefined) return options.fallback;
  const number = parseLocalNumber(value);
  const { min = 0, max } = options;
  if (number === null || !Number.isFinite(number) || number < min || (max !== undefined && number > max)) {
    const limits = max === undefined ? "minimal " + NUMBER.format(min) : NUMBER.format(min) + "–" + NUMBER.format(max);
    throw new Error(label + " harus berupa angka " + limits + ".");
  }
  return number;
}

function optionalNumber(data: FormData, field: string, label: string, max?: number) {
  return valueOf(data, field) ? requiredNumber(data, field, label, { max }) : null;
}

function moneyTotal(quantity: number, price: number) {
  const total = quantity * price;
  return Math.round((total + Number.EPSILON) * 100) / 100;
}

function loanBalance(record: Loan) {
  if (record.payment === "tunai") return 0;
  return outstandingBalance(moneyTotal(record.quantity, record.unitPrice), record.paidAmount, record.settledFromHarvest ?? 0);
}

function outstandingBalance(total: number, direct: number, settled: number) {
  return Math.max(0, moneyTotal(total - direct - settled, 1));
}

function harvestCost(record: Harvest) {
  return record.laborCost + record.transportCost + record.otherCosts.reduce((sum, line) => sum + line.amount, 0);
}

function readLoan(data: FormData, settled: number): Omit<Loan, "id" | "settledFromHarvest"> {
  const quantity = requiredNumber(data, "quantity", "Jumlah saprodi");
  if (quantity === 0) throw new Error("Jumlah saprodi harus lebih dari 0.");
  const unitPrice = requiredNumber(data, "unitPrice", "Harga satuan");
  const total = moneyTotal(quantity, unitPrice);
  if (!Number.isFinite(total)) throw new Error("Nilai transaksi terlalu besar.");
  const payment = valueOf(data, "payment") === "utang" ? "utang" : "tunai";
  if (settled > 0 && payment === "tunai") throw new Error("Transaksi ini sudah menerima potongan panen. Cara bayarnya tetap utang.");
  if (total < settled) throw new Error("Nilai transaksi minimal " + CURRENCY.format(settled) + " sesuai potongan panen yang sudah tercatat.");
  const paidAmount = payment === "tunai"
    ? total
    : requiredNumber(data, "paidAmount", "Jumlah yang dibayar langsung", { max: outstandingBalance(total, 0, settled), fallback: 0 });
  return {
    plotId: valueOf(data, "plotId"), farmerId: valueOf(data, "farmerId"),
    date: valueOf(data, "date"), item: valueOf(data, "item"), quantity,
    unit: valueOf(data, "unit"), unitPrice, payment, paidAmount, notes: valueOf(data, "notes"),
  };
}

function readHarvest(data: FormData): Omit<Harvest, "id"> {
  const otherCosts: Harvest["otherCosts"] = [];
  const costNames = data.getAll("costName");
  const costAmounts = data.getAll("costAmount");
  costNames.forEach((entry, index) => {
    const name = String(entry).trim();
    const raw = String(costAmounts[index] ?? "").trim();
    if (!name && !raw) return;
    const amount = parseLocalNumber(raw);
    if (!name || amount === null || !Number.isFinite(amount) || amount < 0) {
      throw new Error("Isi nama dan jumlah biaya lain-lain pada baris " + (index + 1) + ".");
    }
    otherCosts.push({ name, amount });
  });
  const quality = Object.fromEntries(QUALITY_FIELDS.map(({ name, label }) => [
    name, optionalNumber(data, name, label, 100),
  ])) as Pick<Harvest, QualityName>;
  const sackCount = optionalNumber(data, "sackCount", "Jumlah karung");
  if (sackCount !== null && !Number.isInteger(sackCount)) {
    throw new Error("Jumlah karung harus berupa bilangan bulat.");
  }
  return {
    plotId: valueOf(data, "plotId"), seasonId: valueOf(data, "seasonId"), date: valueOf(data, "date"),
    jam: valueOf(data, "jam"), responsible: valueOf(data, "responsible"), pic: valueOf(data, "pic"),
    vehicle: valueOf(data, "vehicle"),
    laborCost: requiredNumber(data, "laborCost", "Biaya kuli angkut", { fallback: 0 }),
    transportCost: requiredNumber(data, "transportCost", "Biaya transportasi", { fallback: 0 }),
    otherCosts,
    expectedKg: optionalNumber(data, "expectedKg", "Perkiraan hasil"),
    actualKg: optionalNumber(data, "actualKg", "Hasil timbang"),
    pricePerKg: optionalNumber(data, "pricePerKg", "Harga kontrak"),
    sackCount,
    ...quality,
    receiptNumber: valueOf(data, "receiptNumber"),
    notes: valueOf(data, "notes"),
  };
}

function InputField({ label, wide, help, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; wide?: boolean; help?: string }) {
  return (
    <label className={wide ? "field field-wide" : "field"}>
      {label}
      <input {...input} />
      {help && <small>{help}</small>}
    </label>
  );
}

function PlotOptions({ plots }: { plots: Registry["plots"] }) {
  return (
    <>
      <option value="">Pilih petak</option>
      {plots.map((plot) => <option key={plot.id} value={plot.id}>{plot.name} · {plot.code}</option>)}
    </>
  );
}

function LoanFields({ record, registry, selectedPlot }: {
  record?: Loan; registry: Registry; selectedPlot: string;
}) {
  const [plotId, setPlotId] = useState(record?.plotId ?? selectedPlot);
  const defaultFarmer = registry.plots.find((plot) => plot.id === plotId);
  const [farmerId, setFarmerId] = useState(record?.farmerId ?? defaultFarmer?.ownerId ?? defaultFarmer?.farmerId ?? "");
  const [quantity, setQuantity] = useState(localNumber(record?.quantity));
  const [unitPrice, setUnitPrice] = useState(localNumber(record?.unitPrice));
  const [payment, setPayment] = useState<Loan["payment"]>(record?.payment ?? "tunai");
  const [paid, setPaid] = useState(record?.payment === "utang" ? localNumber(record.paidAmount) : "");
  const subtotal = moneyTotal(parseLocalNumber(quantity) ?? 0, parseLocalNumber(unitPrice) ?? 0);
  const settled = record?.settledFromHarvest ?? 0;
  const direct = parseLocalNumber(paid) ?? 0;
  const directLimit = outstandingBalance(subtotal, 0, settled);

  return (
    <>
      <div className="form-grid">
        <label className="field">
          Petak lahan
          <select
            autoFocus name="plotId" required value={plotId}
            onChange={(event) => {
              const id = event.target.value;
              setPlotId(id);
              const plot = registry.plots.find((item) => item.id === id);
              setFarmerId(plot?.ownerId ?? plot?.farmerId ?? "");
            }}
          >
            <PlotOptions plots={registry.plots} />
          </select>
        </label>
        <label className="field">
          Petani mitra
          <select required name="farmerId" value={farmerId} onChange={(event) => setFarmerId(event.target.value)}>
            <option value="">Pilih petani</option>
            {registry.farmers.map((farmer) => <option key={farmer.id} value={farmer.id}>{farmer.name} · {farmer.code}</option>)}
          </select>
        </label>
        <InputField label="Tanggal transaksi" name="date" type="date" defaultValue={record?.date ?? localToday()} required />
        <label className="field">
          Cara bayar
          <select name="payment" value={payment} onChange={(event) => setPayment(event.target.value === "utang" ? "utang" : "tunai")}>
            <option value="tunai" disabled={settled > 0}>Tunai</option>
            <option value="utang">Utang</option>
          </select>
        </label>
        <InputField wide label="Nama saprodi" name="item" placeholder="Contoh Benih padi merah" defaultValue={record?.item} maxLength={120} required />
        <InputField label="Jumlah" name="quantity" inputMode="decimal" placeholder="Contoh 2,5" value={quantity} onChange={(event) => setQuantity(event.target.value)} required />
        <InputField label="Satuan" name="unit" placeholder="Contoh kg, liter, atau sak" defaultValue={record?.unit} maxLength={40} required />
        <InputField label="Harga satuan (Rp)" name="unitPrice" inputMode="decimal" value={unitPrice} onChange={(event) => setUnitPrice(event.target.value)} required />
        {payment === "utang" && (
          <InputField
            label="Dibayar langsung (Rp)" name="paidAmount" inputMode="decimal" placeholder="0"
            value={paid} onChange={(event) => setPaid(event.target.value)}
            aria-invalid={direct > directLimit}
            help={settled > 0 ? "Maksimal " + CURRENCY.format(directLimit) + " setelah potongan panen." : undefined}
          />
        )}
        <label className="field field-wide">
          Catatan (opsional)
          <textarea name="notes" defaultValue={record?.notes} maxLength={2000} rows={2} />
        </label>
      </div>
      <div className="operation-total" aria-live="polite">
        <span>Nilai transaksi</span>
        <strong>{CURRENCY.format(subtotal)}</strong>
        {payment === "utang" && (
          <>
            <span>Dibayar langsung</span>
            <strong>{CURRENCY.format(direct)}</strong>
            <span>Dipotong dari panen</span>
            <strong>{CURRENCY.format(settled)}</strong>
            <span>Sisa utang</span>
            <strong>{CURRENCY.format(outstandingBalance(subtotal, direct, settled))}</strong>
          </>
        )}
      </div>
    </>
  );
}

function HarvestFields({ record, registry, monitoring, selectedPlot }: {
  record?: Harvest; registry: Registry; monitoring: Monitoring; selectedPlot: string;
}) {
  const [plotId, setPlotId] = useState(record?.plotId ?? selectedPlot);
  const [seasonId, setSeasonId] = useState(record?.seasonId ?? "");
  const [estimated, setEstimated] = useState(localNumber(record?.expectedKg));
  const [actual, setActual] = useState(localNumber(record?.actualKg));
  const [price, setPrice] = useState(localNumber(record?.pricePerKg));
  const [quality, setQuality] = useState<Record<QualityName, string>>(() => ({
    hampaPct: localNumber(record?.hampaPct),
    waterPct: localNumber(record?.waterPct),
    cvlPct: localNumber(record?.cvlPct),
    greenPct: localNumber(record?.greenPct),
  }));
  const [sacks, setSacks] = useState(localNumber(record?.sackCount));
  const [otherCosts, setOtherCosts] = useState(() => (record?.otherCosts ?? []).map((line, key) => ({ ...line, key })));
  const nextCostKey = useRef(otherCosts.length);
  const plotSeasons = monitoring.seasons.filter((season) => season.plotId === plotId);
  const expectedKg = parseLocalNumber(estimated);
  const actualKg = parseLocalNumber(actual);
  const priorRule = record?.actualKg != null && record.refactionVersion === 1;
  const requireReceipt = actualKg !== null && record?.actualKg == null && !record?.receiptUrl;
  const pricePerKg = parseLocalNumber(price);
  const expectedValue = expectedKg === null || pricePerKg === null ? null : moneyTotal(expectedKg, pricePerKg);
  const actualValue = actualKg === null || pricePerKg === null ? null : moneyTotal(actualKg, pricePerKg);
  const qualityValues = Object.fromEntries(QUALITY_FIELDS.map(({ name }) => {
    const measured = parseLocalNumber(quality[name]);
    return [name, measured !== null && measured <= 100 ? measured : null];
  })) as Pick<Harvest, QualityName>;
  const sackCount = parseLocalNumber(sacks);
  const refaction = calculateRefaction({
    ...qualityValues,
    actualKg,
    pricePerKg,
    refactionVersion: priorRule ? 1 : 2,
    sackCount: sackCount !== null && Number.isInteger(sackCount) ? sackCount : null,
  });

  function addCost() {
    const key = nextCostKey.current++;
    setOtherCosts((previous) => [...previous, { name: "", amount: 0, key }]);
  }

  return (
    <>
      <section className="operation-section" aria-labelledby="harvest-logistics">
        <h3 id="harvest-logistics">Jadwal dan pelaksana</h3>
        <div className="form-grid">
          <label className="field">
            Petak lahan
            <select
              autoFocus name="plotId" required value={plotId}
              onChange={(event) => { setPlotId(event.target.value); setSeasonId(""); }}
            >
              <PlotOptions plots={registry.plots} />
            </select>
          </label>
          <label className="field">
            Musim tanam (opsional)
            <select name="seasonId" value={seasonId} onChange={(event) => setSeasonId(event.target.value)}>
              <option value="">Pilih musim tanam</option>
              {plotSeasons.map((season) => <option value={season.id} key={season.id}>Mulai {dateLabel(season.startDate)}</option>)}
            </select>
          </label>
          <InputField label="Tanggal panen" type="date" name="date" defaultValue={record?.date ?? localToday()} required />
          <InputField label="Jam panen (WIB)" type="time" name="jam" defaultValue={record?.jam} />
          <InputField label="Penanggung jawab panen" name="responsible" defaultValue={record?.responsible} maxLength={120} />
          <InputField label="PIC panen" name="pic" defaultValue={record?.pic} maxLength={120} />
          <InputField wide label="Kendaraan" name="vehicle" defaultValue={record?.vehicle} placeholder="Contoh pikap dan nomor polisi" maxLength={120} />
        </div>
      </section>

      <section className="operation-section" aria-labelledby="harvest-costs">
        <h3 id="harvest-costs">Biaya operasional</h3>
        <div className="form-grid">
          <InputField label="Kuli angkut (Rp)" name="laborCost" inputMode="decimal" defaultValue={localNumber(record?.laborCost)} placeholder="0" />
          <InputField label="Transportasi (Rp)" name="transportCost" inputMode="decimal" defaultValue={localNumber(record?.transportCost)} placeholder="0" />
        </div>
        {otherCosts.length > 0 && (
          <div className="operation-cost-list">
            {otherCosts.map((line, index) => (
              <div className="operation-cost-row" key={line.key}>
                <InputField label={"Biaya lain " + (index + 1)} name="costName" defaultValue={line.name} placeholder="Nama biaya" maxLength={120} />
                <InputField label="Jumlah (Rp)" name="costAmount" inputMode="decimal" defaultValue={line.name ? localNumber(line.amount) : ""} placeholder="0" />
                <button className="action-button" type="button" aria-label={"Hapus baris biaya " + (index + 1)} onClick={() => setOtherCosts((previous) => previous.filter((item) => item.key !== line.key))}>
                  <FinanceIcon name="trash" />
                </button>
              </div>
            ))}
          </div>
        )}
        <button className="button button-secondary" type="button" onClick={addCost} disabled={otherCosts.length >= 20}>
          <FinanceIcon name="plus" /> Tambah biaya lain
        </button>
      </section>

      <section className="operation-section" aria-labelledby="harvest-yield">
        <h3 id="harvest-yield">Hasil panen dan harga kontrak</h3>
        <div className="form-grid">
          <InputField label="Perkiraan hasil (kg)" name="expectedKg" inputMode="decimal" value={estimated} onChange={(event) => setEstimated(event.target.value)} />
          <InputField label="Hasil timbang (kg)" name="actualKg" inputMode="decimal" value={actual} onChange={(event) => setActual(event.target.value)} />
          <InputField label="Harga kontrak (Rp/kg)" name="pricePerKg" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
        </div>
        {(expectedValue !== null || actualValue !== null) && (
          <div className="operation-total" aria-live="polite">
            {expectedValue !== null && <><span>Perkiraan nilai bruto</span><strong>{CURRENCY.format(expectedValue)}</strong></>}
            {actualValue !== null && <><span>Nilai bruto dari hasil timbang</span><strong>{CURRENCY.format(actualValue)}</strong></>}
          </div>
        )}
      </section>

      <section className="operation-section" aria-labelledby="harvest-receipt">
        <h3 id="harvest-receipt">Nota timbang panen</h3>
        <p className="operation-section-help">Lampirkan foto dan nomor nota saat mencatat hasil timbang.</p>
        <div className="form-grid">
          <InputField label="Nomor nota" name="receiptNumber" maxLength={120} defaultValue={record?.receiptNumber ?? ""} required={requireReceipt} />
          <label className="field">
            {record?.receiptUrl ? "Ganti foto nota" : "Foto nota timbang"}
            <input type="file" name="receipt" accept="image/jpeg,image/png,image/webp" required={requireReceipt} />
            <small>JPG, PNG, atau WebP · maks. 5 MB</small>
          </label>
          {record?.receiptUrl && (
            <a className="button button-secondary" href={record.receiptUrl} target="_blank" rel="noopener noreferrer">Buka nota tersimpan</a>
          )}
        </div>
      </section>

      <section className="operation-section" aria-labelledby="harvest-adjustments">
        <h3 id="harvest-adjustments">Hasil ukur dan rafaksi</h3>
        <p className="operation-section-help">
          Isi 0 jika hasil ukur nol. {priorRule ? "Catatan ini menggunakan rumus saat panen dicatat." :
            "Berat karung dikurangi dahulu, lalu total potongan rafaksi dibulatkan ke bawah dalam kg."}
        </p>
        <div className="form-grid">
          {QUALITY_FIELDS.map((field) => (
            <InputField
              key={field.name} label={field.label} name={field.name} inputMode="decimal"
              value={quality[field.name]} onChange={(event) => setQuality((current) => ({ ...current, [field.name]: event.target.value }))}
              help={"Standar maksimum " + NUMBER.format(REFACTION_STANDARD[field.name]) + "%"}
            />
          ))}
          <InputField
            label="Jumlah karung" name="sackCount" inputMode="numeric"
            value={sacks} onChange={(event) => setSacks(event.target.value)}
            help={"Potongan " + NUMBER.format(REFACTION_STANDARD.sackKgPerUnit) + " kg per karung"}
          />
        </div>
        {refaction && (
          <div className="operation-total" aria-live="polite">
            <span>Potongan karung</span><strong>{NUMBER.format(refaction.sackKg)} kg</strong>
            {!priorRule && <><span>Berat setelah potongan karung</span><strong>{NUMBER.format(Math.max(0, (actualKg ?? 0) - refaction.sackKg))} kg</strong></>}
            <span>Potongan rafaksi ({NUMBER.format(refaction.totalQualityPct)}%)</span><strong>{NUMBER.format(refaction.qualityKg)} kg</strong>
            <span>Berat bersih</span><strong>{NUMBER.format(refaction.netKg)} kg</strong>
            <span>Nilai panen sesuai kontrak</span>
            <strong>{refaction.valueRupiah === null ? "Isi harga kontrak" : CURRENCY.format(refaction.valueRupiah)}</strong>
          </div>
        )}
        <div className="form-grid">
          <label className="field field-wide">
            Catatan (opsional)
            <textarea name="notes" defaultValue={record?.notes} maxLength={2000} rows={2} />
          </label>
        </div>
      </section>
    </>
  );
}

function isLoan(record: FinanceRecord): record is Loan {
  return "item" in record;
}

export function FinanceOperations({ view, registry, monitoring, onSave, onDelete, onOpenPlots, onPaymentsChanged }: FinanceProps) {
  const loansView = view === "saprodi";
  const kind = loansView ? "loans" : "harvests";
  const label = loansView ? "transaksi saprodi" : "panen";
  const createLabel = loansView ? "Catat saprodi" : "Catat panen";
  const [query, setQuery] = useState("");
  const [plotFilter, setPlotFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogCard = useRef<HTMLDivElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const saving = useRef(false);
  const plots = new Map(registry.plots.map((plot) => [plot.id, plot]));
  const farmers = new Map(registry.farmers.map((farmer) => [farmer.id, farmer]));
  const keyword = query.trim().toLocaleLowerCase("id-ID");
  const hasFilter = Boolean(keyword || plotFilter || statusFilter);

  useEffect(() => {
    setQuery("");
    setPlotFilter("");
    setStatusFilter("");
    setPage(1);
    setEditor(null);
    setError("");
  }, [view]);

  useEffect(() => {
    if (editor && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!editor && dialog.current?.open) dialog.current.close();
  }, [editor]);

  const editorMode = editor?.mode;
  useEffect(() => {
    if (dialogCard.current) dialogCard.current.scrollTop = 0;
    if (editorMode === "payments") dialogHeading.current?.focus();
  }, [editorMode]);

  const allRecords: FinanceRecord[] = loansView ? monitoring.loans : monitoring.harvests;
  const records = allRecords.filter((record) => {
    if (plotFilter && record.plotId !== plotFilter) return false;
    const plot = plots.get(record.plotId);
    const values = [record.date, plot?.name, plot?.code];
    if (isLoan(record)) {
      if (statusFilter && statusFilter !== record.payment) return false;
      values.push(record.item, farmers.get(record.farmerId)?.name);
    } else {
      const state = record.actualKg === null ? "jadwal" : "realisasi";
      if (statusFilter && statusFilter !== state) return false;
      values.push(record.responsible, record.pic, record.vehicle);
    }
    return values.join(" ").toLocaleLowerCase("id-ID").includes(keyword);
  }).sort((a, b) => b.date.localeCompare(a.date));
  const pages = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const shown = records.slice(pageStart, pageStart + PAGE_SIZE);
  const loanRecords = records.filter(isLoan);
  const creditRecords = loanRecords.filter((record) => record.payment === "utang");
  const directLoanTotal = creditRecords.reduce((sum, record) => sum + record.paidAmount, 0);
  const harvestDeductionTotal = creditRecords.reduce((sum, record) => sum + (record.settledFromHarvest ?? 0), 0);
  const harvestRecords = records.filter((record): record is Harvest => !isLoan(record));
  const stats = loansView
    ? [
      { label: "Transaksi", value: NUMBER.format(loanRecords.length), icon: "box", tone: "green" },
      { label: "Nilai saprodi", value: CURRENCY.format(loanRecords.reduce((sum, item) => sum + moneyTotal(item.quantity, item.unitPrice), 0)), icon: "money", tone: "lime" },
      { label: "Sisa utang", value: CURRENCY.format(loanRecords.reduce((sum, item) => sum + loanBalance(item), 0)), icon: "money", tone: "amber" },
    ] as const
    : [
      { label: "Jadwal tanpa hasil timbang", value: NUMBER.format(harvestRecords.filter((item) => item.actualKg === null).length), icon: "calendar", tone: "green" },
      { label: "Hasil timbang", value: NUMBER.format(harvestRecords.reduce((sum, item) => sum + (item.actualKg ?? 0), 0)) + " kg", icon: "box", tone: "lime" },
      { label: "Biaya operasional", value: CURRENCY.format(harvestRecords.reduce((sum, item) => sum + harvestCost(item), 0)), icon: "money", tone: "amber" },
    ] as const;

  function resetFilters() {
    setQuery("");
    setPlotFilter("");
    setStatusFilter("");
    setPage(1);
  }

  function openEditor(mode: "form" | "delete", record?: FinanceRecord) {
    setError("");
    setEditor({ mode, record });
  }

  function openPayments(record: Harvest) {
    setError("");
    setEditor({ mode: "payments", record });
  }

  function closeEditor() {
    if (!saving.current && !paymentBusy) setEditor(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || editor.mode === "payments" || saving.current) return;
    setError("");
    saving.current = true;
    setBusy(true);
    try {
      const id = editor.record?.id;
      if (editor.mode === "delete" && id) {
        await onDelete(kind, id);
      } else {
        const data = new FormData(event.currentTarget);
        if (loansView) {
          await onSave(kind, readLoan(data, editedLoan?.settledFromHarvest ?? 0), id);
        } else {
          const harvest = readHarvest(data);
          const receipt = data.get("receipt");
          if (receipt instanceof File && receipt.name) {
            if (receipt.size === 0 || receipt.size > 5 * 1024 * 1024 ||
                !["image/jpeg", "image/png", "image/webp"].includes(receipt.type)) {
              throw new Error("Gunakan foto JPG, PNG, atau WebP dengan ukuran maksimal 5 MB.");
            }
            const upload = new FormData();
            upload.set("harvest", JSON.stringify(harvest));
            upload.set("receipt", receipt);
            await onSave(kind, upload, id);
          } else {
            await onSave(kind, harvest, id);
          }
        }
      }
      setEditor(null);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Perubahan belum bisa disimpan. Coba lagi.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function tableRow(record: FinanceRecord) {
    const plot = plots.get(record.plotId);
    const editLabel = isLoan(record) ? record.item : plot?.name ?? label;
    const refaction = isLoan(record) ? null : calculateRefaction(record);
    return (
      <tr key={record.id}>
        <td>
          <button className="record-link" type="button" onClick={() => openEditor("form", record)}>
            {isLoan(record) ? record.item : dateLabel(record.date)}
          </button>
          <small className="cell-subtext">
            {isLoan(record) ? dateLabel(record.date) : record.jam ? record.jam + " WIB" : "Jam belum dicatat"}
          </small>
        </td>
        <td>
          {plot?.name ?? "—"}
          <small className="cell-subtext">{isLoan(record) ? farmers.get(record.farmerId)?.name ?? "—" : record.pic || "—"}</small>
        </td>
        {isLoan(record) ? (
          <>
            <td>{NUMBER.format(record.quantity)} {record.unit}</td>
            <td>{CURRENCY.format(moneyTotal(record.quantity, record.unitPrice))}</td>
            <td><span className={"status-badge " + (record.payment === "tunai" ? "status-ok" : "status-pending")}>{record.payment === "tunai" ? "Tunai" : "Utang"}</span></td>
            <td>
              {CURRENCY.format(loanBalance(record))}
              {record.payment === "utang" && (
                <>
                  <small className="cell-subtext">Bayar langsung {CURRENCY.format(record.paidAmount)}</small>
                  <small className="cell-subtext">Potongan panen {CURRENCY.format(record.settledFromHarvest ?? 0)}</small>
                </>
              )}
            </td>
          </>
        ) : (
          <>
            <td>
              {record.expectedKg === null ? "—" : NUMBER.format(record.expectedKg) + " kg"}
              <small className="cell-subtext">Perkiraan</small>
            </td>
            <td>
              {record.actualKg === null ? "—" : NUMBER.format(record.actualKg) + " kg"}
              {refaction && <small className="cell-subtext">Bersih {NUMBER.format(refaction.netKg)} kg</small>}
              {record.receiptUrl && <small className="cell-subtext"><a href={record.receiptUrl} target="_blank" rel="noopener noreferrer">Nota {record.receiptNumber}</a></small>}
            </td>
            <td>
              {record.pricePerKg === null ? "—" : CURRENCY.format(record.pricePerKg) + "/kg"}
              {refaction?.valueRupiah != null && <small className="cell-subtext">{CURRENCY.format(refaction.valueRupiah)}</small>}
            </td>
            <td>{CURRENCY.format(harvestCost(record))}</td>
          </>
        )}
        <td>
          <div className="operation-record-actions">
            <button className="action-button" type="button" aria-label={"Edit " + editLabel} title="Edit" onClick={() => openEditor("form", record)}>
              <FinanceIcon name="pencil" />
            </button>
            {!isLoan(record) && (
              <button className="button button-secondary" type="button" onClick={() => openPayments(record)}>Pembayaran</button>
            )}
          </div>
        </td>
      </tr>
    );
  }

  const editedRecord = editor?.record ? allRecords.find((record) => record.id === editor.record?.id) ?? editor.record : undefined;
  const editedLoan = editedRecord && isLoan(editedRecord) ? editedRecord : undefined;
  const editedHarvest = editedRecord && !isLoan(editedRecord) ? editedRecord : undefined;
  const titles = loansView
    ? ["Saprodi", "Petak / petani", "Jumlah", "Nilai", "Bayar", "Sisa utang", "Aksi"]
    : ["Jadwal panen", "Petak / PIC", "Perkiraan", "Realisasi", "Harga kontrak", "Biaya", "Aksi"];

  return (
    <div className="operations">
      <div className="page-heading">
        <div>
          <h1>{loansView ? "Saprodi & pinjaman" : "Operasional panen"}</h1>
          <p>{loansView ? "Catat pembelian tunai dan utang saprodi per petani dan petak." : "Kelola jadwal, biaya, hasil timbang, dan harga kontrak tiap petak."}</p>
        </div>
        <button className="button button-primary" type="button" disabled={!registry.plots.length} onClick={() => openEditor("form")}>
          <FinanceIcon name="plus" /> {createLabel}
        </button>
      </div>

      <section className="stat-grid operation-stat-grid" aria-label={loansView ? "Ringkasan transaksi saprodi" : "Ringkasan operasional panen"}>
        {stats.map((stat) => (
          <article className="stat-card" key={stat.label}>
            <div className={"stat-icon tone-" + stat.tone}><FinanceIcon name={stat.icon} /></div>
            <div className="stat-label">{stat.label}</div>
            <div className="stat-value">{stat.value}</div>
            {stat.label === "Sisa utang" && (
              <div className="stat-detail">
                <span className="cell-subtext">Bayar langsung {CURRENCY.format(directLoanTotal)}</span>
                <span className="cell-subtext">Potongan panen {CURRENCY.format(harvestDeductionTotal)}</span>
              </div>
            )}
          </article>
        ))}
      </section>

      <section className="data-panel" aria-label={loansView ? "Daftar transaksi saprodi" : "Daftar panen"}>
        <div className="filters">
          <label className="search-input">
            <FinanceIcon name="search" />
            <input
              type="search" aria-label={loansView ? "Cari transaksi saprodi" : "Cari panen"}
              placeholder={loansView ? "Cari saprodi, petani, atau petak" : "Cari petak, PIC, atau kendaraan"}
              value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }}
            />
          </label>
          <label className="filter-select">
            <select aria-label="Filter petak" value={plotFilter} onChange={(event) => { setPlotFilter(event.target.value); setPage(1); }}>
              <option value="">Semua petak</option>
              {registry.plots.map((plot) => <option key={plot.id} value={plot.id}>{plot.name} · {plot.code}</option>)}
            </select>
            <FinanceIcon name="chevron" />
          </label>
          <label className="filter-select">
            <select aria-label={loansView ? "Filter cara bayar" : "Filter status panen"} value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}>
              {loansView ? (
                <><option value="">Semua pembayaran</option><option value="tunai">Tunai</option><option value="utang">Utang</option></>
              ) : (
                <><option value="">Semua status</option><option value="jadwal">Tanpa hasil timbang</option><option value="realisasi">Hasil timbang tercatat</option></>
              )}
            </select>
            <FinanceIcon name="chevron" />
          </label>
        </div>
        {shown.length ? (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr>{titles.map((title) => <th key={title} scope="col">{title}</th>)}</tr></thead>
                <tbody>{shown.map(tableRow)}</tbody>
              </table>
            </div>
            <div className="table-footer">
              <span>{NUMBER.format(pageStart + 1)}–{NUMBER.format(pageStart + shown.length)} dari {NUMBER.format(records.length)} data</span>
              {pages > 1 && (
                <div className="pagination">
                  <button className="button button-secondary" type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Sebelumnya</button>
                  <button className="button button-secondary" type="button" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Berikutnya</button>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="empty-state">
            <span className="empty-icon"><FinanceIcon name={loansView ? "box" : "calendar"} /></span>
            <h3>{hasFilter ? "Tidak ada hasil" : registry.plots.length ? "Belum ada catatan " + label : "Belum ada petak lahan"}</h3>
            <p>{hasFilter ? "Ganti kata kunci atau filter." : registry.plots.length ? "Pilih satu petak untuk mulai mencatat." : "Daftarkan petak sebelum membuat catatan " + label + "."}</p>
            {hasFilter ? (
              <button className="button button-secondary" type="button" onClick={resetFilters}>Hapus filter</button>
            ) : registry.plots.length ? (
              <button className="button button-secondary" type="button" onClick={() => openEditor("form")}>{createLabel}</button>
            ) : onOpenPlots && (
              <button className="button button-secondary" type="button" onClick={onOpenPlots}>Buka data lahan</button>
            )}
          </div>
        )}
      </section>

      <dialog
        className={"dialog-backdrop operations-dialog" + (view === "panen" ? " operation-dialog-wide" : "") + (editorMode === "payments" ? " operation-dialog-payments" : "")}
        ref={dialog} aria-labelledby="finance-dialog-title"
        onCancel={(event) => { event.preventDefault(); closeEditor(); }}
        onClick={(event) => { if (event.currentTarget === event.target) closeEditor(); }}
      >
        {editor && (
          <div className="dialog-card" ref={dialogCard}>
            <div className="dialog-heading">
              <div>
                <h2 id="finance-dialog-title" ref={dialogHeading} tabIndex={-1}>
                  {editor.mode === "payments" ? "Pembayaran panen" : editor.mode === "delete" ? "Hapus " + label + "?" : editor.record ? "Edit " + label : createLabel}
                </h2>
                {editor.record && <p>{editedLoan?.item ?? plots.get(editor.record.plotId)?.name} · {dateLabel(editor.record.date)}</p>}
              </div>
              <button type="button" className="action-button" aria-label="Tutup" onClick={closeEditor} disabled={busy || paymentBusy}><FinanceIcon name="close" /></button>
            </div>
            <div hidden={editor.mode === "payments"}>
              <form
                className="operation-form" onSubmit={submit}
                key={(editor.mode === "delete" ? "delete" : "form") + "-" + (editor.record?.id ?? "new")}
              >
                {editor.mode === "delete" ? (
                  <div className="delete-panel">Catatan {label} beserta rinciannya akan dihapus permanen.</div>
                ) : loansView ? (
                  <LoanFields record={editedLoan} registry={registry} selectedPlot={plotFilter} />
                ) : (
                  <HarvestFields record={editedHarvest} registry={registry} monitoring={monitoring} selectedPlot={plotFilter} />
                )}
                {error && <p className="notice notice-error" role="alert">{error}</p>}
                <div className="dialog-actions">
                  {editor.mode === "form" && editor.record && (
                    <button type="button" className="button danger-button" onClick={() => openEditor("delete", editor.record)} disabled={busy}>
                      <FinanceIcon name="trash" /> Hapus
                    </button>
                  )}
                  {editor.mode === "form" && editedHarvest && (
                    <button type="button" className="button button-secondary" onClick={() => openPayments(editedHarvest)} disabled={busy}>Pembayaran</button>
                  )}
                  <button
                    type="button" className="button button-secondary" disabled={busy}
                    onClick={() => editor.mode === "delete" ? openEditor("form", editor.record) : closeEditor()}
                  >
                    Batal
                  </button>
                  <button type="submit" disabled={busy} className={"button " + (editor.mode === "delete" ? "danger-button" : "button-primary")}>
                    {busy ? editor.mode === "delete" ? "Menghapus…" : "Menyimpan…" : editor.mode === "delete" ? "Hapus data" : "Simpan data"}
                  </button>
                </div>
              </form>
            </div>
            {editor.mode === "payments" && editedHarvest && (
              <>
                <HarvestPayments
                  key={editedHarvest.id}
                  harvest={editedHarvest}
                  registry={registry}
                  onChanged={onPaymentsChanged}
                  onBusyChange={setPaymentBusy}
                />
                <div className="dialog-actions">
                  <button type="button" className="button button-secondary" onClick={() => openEditor("form", editedHarvest)} disabled={paymentBusy}>Kembali ke panen</button>
                </div>
              </>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}
