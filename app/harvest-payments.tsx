import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Harvest, Registry } from "./operations-types";

type LoanBalance = { id: string; farmerId: string; plotId: string | null; item: string; date: string; balance: number };
type Payment = {
  id: string;
  harvestId: string;
  farmerId: string;
  date: string;
  cashAmount: number;
  deductions: { loanId: string; amount: number; item: string }[];
  note: string;
  createdAt: number;
  voidedAt: number | null;
  voidReason: string;
};
type PaymentDetail = {
  harvestId: string;
  plotId: string;
  defaultFarmerId: string;
  payeeId: string | null;
  loanFarmerId: string;
  payableAmount: number | null;
  cashPaid: number;
  debtDeducted: number;
  remainingAmount: number | null;
  payments: Payment[];
  loans: LoanBalance[];
};
type Offset = { key: number; loanId: string; amount: string };
type HarvestPaymentsProps = {
  harvest: Harvest;
  registry: Registry;
  onChanged?: () => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
};

const CURRENCY = new Intl.NumberFormat("id-ID", {
  style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const DATES = new Intl.DateTimeFormat("id-ID", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta",
});
const MAX_DEDUCTIONS = 50;

function dateLabel(input: string | number) {
  const date = new Date(typeof input === "number" ? input : input + "T00:00:00+07:00");
  return Number.isNaN(date.valueOf()) ? "—" : DATES.format(date);
}

function localToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts();
  return ["year", "month", "day"].map((unit) => parts.find((part) => part.type === unit)?.value).join("-");
}

function money(value: number | null) {
  return value === null ? "—" : CURRENCY.format(value);
}

function minor(amount: number) {
  return Math.round(amount * 100);
}

function inputMinor(input: string) {
  const text = input.trim().replace(/^rp/i, "").replace(/\s/g, "");
  if (!text) return 0;
  let amount = text;
  if (/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(text)) {
    amount = text.replaceAll(".", "").replace(",", ".");
  } else if (!/^\d+\.\d{1,2}$/.test(text)) {
    return null;
  }
  const [whole, fraction = ""] = amount.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

function paymentError(issue: unknown, fallback: string) {
  return issue instanceof Error ? issue.message : fallback;
}

async function paymentRequest(path: string, body?: object, signal?: AbortSignal): Promise<PaymentDetail> {
  let response: Response;
  try {
    response = await fetch(path, {
      signal,
      ...(body ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      } : { cache: "no-store" }),
    });
  } catch {
    throw new Error("Koneksi terputus. Setelah tersambung, coba lagi dengan isian yang sama.");
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof result?.error === "string" ? result.error : "Permintaan belum berhasil. Coba lagi.");
  }
  if (!result || !Array.isArray(result.payments) || !Array.isArray(result.loans)) {
    throw new Error("Tanggapan belum bisa dibaca. Muat ulang riwayat pembayaran.");
  }
  // Older Apps Script deployments omit the ID used to filter loan balances.
  if (result.loanFarmerId == null) {
    const requested = new URL(path, window.location.origin).searchParams.get("farmerId");
    const owner = result.payeeId || requested || result.defaultFarmerId;
    if (!owner || !result.loans.every((loan: { farmerId: string }) => loan?.farmerId === owner)) {
      throw new Error("Saldo pinjaman tidak sesuai dengan penerima. Muat ulang riwayat pembayaran.");
    }
    result.loanFarmerId = owner;
  }
  return result as PaymentDetail;
}

function OffsetIcon({ name }: { name: "plus" | "remove" }) {
  return (
    <svg className="icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"
    >
      <path d={name === "plus" ? "M12 5v14M5 12h14" : "m6 6 12 12M18 6 6 18"} />
    </svg>
  );
}

export function HarvestPayments({ harvest, registry, onChanged, onBusyChange }: HarvestPaymentsProps) {
  const [detail, setDetail] = useState<PaymentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadCycle, setLoadCycle] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [voidError, setVoidError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [choice, setChoice] = useState("");
  const [date, setDate] = useState(localToday);
  const [gross, setGross] = useState("");
  const [note, setNote] = useState("");
  const [offsets, setOffsets] = useState<Offset[]>([]);
  const [voidId, setVoidId] = useState("");
  const [reason, setReason] = useState("");
  const [activeRequest, setActiveRequest] = useState<"save" | "void" | null>(null);
  const requestActive = useRef(false);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const nextOffset = useRef(0);
  const detailPath = "/api/harvest-payments?harvestId=" + encodeURIComponent(harvest.id)
    + (choice ? "&farmerId=" + encodeURIComponent(choice) : "");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    paymentRequest(detailPath, undefined, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setDetail(result); })
      .catch((issue: unknown) => {
        if (!controller.signal.aborted) setLoadError(paymentError(issue, "Pembayaran belum bisa dimuat."));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [detailPath, loadCycle]);

  const names = new Map(registry.farmers.map((farmer) => [farmer.id, farmer.name]));
  const plotNames = new Map(registry.plots.map((record) => [record.id, record.name]));
  const plot = registry.plots.find((record) => record.id === harvest.plotId);
  const farmerId = detail?.payeeId || choice || detail?.defaultFarmerId || plot?.ownerId || plot?.farmerId || "";
  const balancesReady = detail?.loanFarmerId === farmerId;
  const availableLoans = balancesReady ? (detail?.loans ?? []).filter((loan) => loan.farmerId === farmerId && loan.balance > 0) : [];
  const selectedLoans = new Set(offsets.map((offset) => offset.loanId).filter(Boolean));
  const displayGross = inputMinor(gross);
  const displayDebt = offsets.reduce((sum, offset) => sum + (offset.loanId ? inputMinor(offset.amount) ?? 0 : 0), 0);
  const displayCash = displayGross === null || displayDebt > displayGross ? null : displayGross - displayDebt;
  const remaining = detail?.remainingAmount ?? null;
  const exceedsRemaining = remaining !== null && displayGross !== null && displayGross > minor(remaining);
  const exceedsGross = displayGross !== null && displayDebt > displayGross;
  const canPay = remaining !== null && remaining > 0;
  const busy = activeRequest !== null || loading || !balancesReady;

  async function reconcile() {
    try {
      const refreshed = await paymentRequest(detailPath);
      setDetail(refreshed);
      setLoadError("");
      return refreshed;
    } catch {
      return null;
    }
  }

  async function notifyParent() {
    try {
      await onChanged?.();
    } catch {
      setFeedback((message) => message + " Muat ulang halaman untuk memperbarui ringkasan.");
    }
  }

  function acceptSaved(result: PaymentDetail) {
    setDetail(result);
    setGross("");
    setNote("");
    setOffsets([]);
    setFormError("");
    setFeedback("Pembayaran berhasil dicatat.");
    pending.current = null;
  }

  function setMutation(operation: "save" | "void" | null) {
    requestActive.current = operation !== null;
    setActiveRequest(operation);
    onBusyChange?.(operation !== null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || requestActive.current || loading || !balancesReady) return;
    setFormError("");
    setFeedback("");
    const grossMinor = inputMinor(gross);
    if (!farmerId || !date || grossMinor === null || grossMinor <= 0) {
      setFormError("Pilih petani dan tanggal, lalu isi nominal cicilan lebih dari nol dengan maksimal dua angka desimal.");
      return;
    }

    const deductions: { loanId: string; amount: number }[] = [];
    let debtMinor = 0;
    for (const [index, offset] of offsets.entries()) {
      if (!offset.loanId && !offset.amount.trim()) continue;
      const amount = inputMinor(offset.amount);
      if (!offset.loanId || amount === null || amount <= 0) {
        setFormError("Pilih pinjaman dan isi nominal positif pada potongan " + (index + 1) + ".");
        return;
      }
      if (deductions.some((deduction) => deduction.loanId === offset.loanId)) {
        setFormError("Setiap pinjaman hanya bisa dipotong sekali per pembayaran.");
        return;
      }
      deductions.push({ loanId: offset.loanId, amount: amount / 100 });
      debtMinor += amount;
    }
    if (!Number.isSafeInteger(debtMinor) || debtMinor > grossMinor) {
      setFormError("Total potongan utang tidak boleh melebihi nominal cicilan.");
      return;
    }

    const payload = {
      harvestId: harvest.id,
      farmerId,
      date,
      cashAmount: (grossMinor - debtMinor) / 100,
      deductions: deductions.sort((a, b) => a.loanId.localeCompare(b.loanId)),
      note: note.trim(),
    };
    const key = JSON.stringify(payload);
    const retryId = pending.current?.key === key ? pending.current.id : undefined;
    if (retryId && detail.payments.some((payment) => payment.id === retryId)) {
      acceptSaved(detail);
      await notifyParent();
      return;
    }
    if (!retryId) {
      if (remaining === null || grossMinor > minor(remaining)) {
        setFormError("Nominal cicilan melebihi sisa nilai panen (" + money(remaining) + ").");
        return;
      }
      for (const deduction of deductions) {
        const loan = availableLoans.find((entry) => entry.id === deduction.loanId);
        if (!loan || minor(deduction.amount) > minor(loan.balance)) {
          setFormError(loan
            ? "Potongan untuk " + loan.item + " melebihi sisa utang (" + money(loan.balance) + ")."
            : "Pilih pinjaman yang masih memiliki saldo untuk petani penerima.");
          return;
        }
      }
    }

    const id = retryId ?? crypto.randomUUID();
    pending.current = { key, id };
    setMutation("save");
    try {
      const result = await paymentRequest("/api/harvest-payments", { ...payload, id });
      acceptSaved(result);
      await notifyParent();
    } catch (issue) {
      const refreshed = await reconcile();
      if (refreshed?.payments.some((payment) => payment.id === id)) {
        acceptSaved(refreshed);
        await notifyParent();
      } else {
        setFormError(paymentError(issue, "Pembayaran belum tersimpan. Coba lagi."));
      }
    } finally {
      setMutation(null);
    }
  }

  async function voidPayment(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (requestActive.current || loading) return;
    const explanation = reason.trim();
    if (!explanation) {
      setVoidError("Isi alasan pembatalan.");
      return;
    }
    setVoidError("");
    setFeedback("");
    setMutation("void");
    try {
      let result: PaymentDetail;
      try {
        result = await paymentRequest("/api/harvest-payments/" + encodeURIComponent(id) + "/void", { reason: explanation });
      } catch (issue) {
        const refreshed = await reconcile();
        if (!refreshed?.payments.some((payment) => payment.id === id && payment.voidedAt !== null)) throw issue;
        result = refreshed;
      }
      setDetail(result);
      if (result.loanFarmerId !== (result.payeeId || choice || result.defaultFarmerId)) {
        setLoadCycle((cycle) => cycle + 1);
      }
      setVoidId("");
      setReason("");
      setFeedback("Pembayaran dibatalkan dan tetap tercantum dalam riwayat.");
      await notifyParent();
    } catch (issue) {
      setVoidError(paymentError(issue, "Pembayaran belum bisa dibatalkan."));
    } finally {
      setMutation(null);
    }
  }

  function updateOffset(key: number, value: Partial<Omit<Offset, "key">>) {
    setOffsets((previous) => previous.map((offset) => offset.key === key ? { ...offset, ...value } : offset));
  }

  if (!detail && !loadError) return <div className="loading-state" role="status">Memuat pembayaran…</div>;
  if (!detail) {
    return (
      <div className="payment-feedback">
        <p className="notice notice-error" role="alert">{loadError}</p>
        <button className="button button-secondary" type="button" onClick={() => setLoadCycle((cycle) => cycle + 1)} disabled={loading}>Coba lagi</button>
      </div>
    );
  }

  const stats = [
    { label: "Nilai hasil panen", amount: detail.payableAmount },
    { label: "Tunai ditransfer", amount: detail.cashPaid },
    { label: "Utang dipotong", amount: detail.debtDeducted },
    { label: "Sisa nilai panen", amount: remaining, balance: true },
  ];
  const canRetryDraft = pending.current !== null && formError !== "";

  return (
    <div className="harvest-payments">
      <section className="payment-summary" aria-label="Ringkasan pembayaran panen">
        {stats.map((stat) => (
          <div className={"payment-metric" + (stat.balance ? " payment-metric-balance" : "")} key={stat.label}>
            <span>{stat.label}</span>
            <strong>{money(stat.amount)}</strong>
          </div>
        ))}
      </section>
      {feedback && <p className="notice payment-feedback" role="status">{feedback}</p>}
      {loadError && <p className="notice notice-error payment-feedback" role="alert">{loadError}</p>}

      <section className="operation-section payment-plan" aria-labelledby="payment-plan-title">
        <h3 id="payment-plan-title">Catat pembayaran</h3>
        {remaining === null ? (
          <p className="operation-section-help">Lengkapi hasil timbang, hasil ukur rafaksi, jumlah karung, dan harga kontrak untuk mencatat pembayaran.</p>
        ) : !canPay && !canRetryDraft ? (
          <p className="operation-section-help">Sisa nilai panen sudah nol.</p>
        ) : (
          <>
            <p className="operation-section-help">Isi nominal cicilan, lalu pilih utang saprodi yang akan dipotong dari transfer ke petani.</p>
            <form className="payment-entry-form" onSubmit={save}>
              <fieldset className="payment-fields" disabled={busy}>
                <div className="form-grid payment-source-grid">
                  <label className="field">
                    Petani penerima
                    <select
                      required value={farmerId} disabled={Boolean(detail.payeeId)}
                      onChange={(event) => { setChoice(event.target.value); setOffsets([]); setFormError(""); }}
                    >
                      <option value="">Pilih petani</option>
                      {!names.has(farmerId) && farmerId && <option value={farmerId}>{farmerId}</option>}
                      {registry.farmers.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.code}</option>)}
                    </select>
                    {detail.payeeId && <small>Penerima mengikuti pembayaran yang sudah tercatat.</small>}
                  </label>
                  <label className="field">
                    Tanggal pembayaran
                    <input type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
                  </label>
                  <label className="field">
                    Nominal cicilan sebelum potongan (Rp)
                    <input inputMode="decimal" value={gross} onChange={(event) => setGross(event.target.value)} maxLength={28} placeholder="0" required />
                  </label>
                  <label className="field">
                    Catatan (opsional)
                    <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
                  </label>
                </div>
                {offsets.length > 0 && (
                  <div className="payment-offset-list">
                    {offsets.map((offset, index) => {
                      const available = availableLoans.filter((loan) => loan.id === offset.loanId || !selectedLoans.has(loan.id));
                      return (
                        <div className="payment-offset-row" key={offset.key}>
                          <label className="field">
                            Pinjaman {index + 1}
                            <select value={offset.loanId} onChange={(event) => updateOffset(offset.key, { loanId: event.target.value })}>
                              <option value="">Pilih pinjaman</option>
                              {offset.loanId && !available.some((loan) => loan.id === offset.loanId) && (
                                <option value={offset.loanId}>Pinjaman sudah tidak tersedia</option>
                              )}
                              {available.map((loan) => <option value={loan.id} key={loan.id}>
                                {loan.item} · {loan.plotId ? plotNames.get(loan.plotId) ?? "Petak" : "Atas nama petani"} · {dateLabel(loan.date)} · {money(loan.balance)}
                              </option>)}
                            </select>
                          </label>
                          <label className="field">
                            Potongan (Rp)
                            <input inputMode="decimal" value={offset.amount} onChange={(event) => updateOffset(offset.key, { amount: event.target.value })} maxLength={28} />
                          </label>
                          <button className="action-button" type="button" aria-label={"Hapus potongan " + (index + 1)} onClick={() => setOffsets((previous) => previous.filter((line) => line.key !== offset.key))}>
                            <OffsetIcon name="remove" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {availableLoans.length ? (
                  <button
                    className="button button-secondary payment-add-offset" type="button"
                    disabled={offsets.length >= Math.min(availableLoans.length, MAX_DEDUCTIONS)}
                    onClick={() => {
                      const key = nextOffset.current++;
                      setOffsets((previous) => [...previous, { key, loanId: "", amount: "" }]);
                    }}
                  >
                    <OffsetIcon name="plus" /> Tambah potongan utang
                  </button>
                ) : (
                  <p className="operation-section-help">{balancesReady ? "Petani penerima tidak memiliki saldo pinjaman saprodi." : "Memuat pinjaman petani penerima…"}</p>
                )}
              </fieldset>
              <div className="operation-total" aria-live="polite">
                <span>Nominal cicilan</span><strong>{money(displayGross === null ? null : displayGross / 100)}</strong>
                <span>Potongan utang</span><strong>{money(displayDebt / 100)}</strong>
                <span>Transfer ke petani</span><strong>{money(displayCash === null ? null : displayCash / 100)}</strong>
              </div>
              {formError ? (
                <p className="notice notice-error" role="alert">{formError}</p>
              ) : (exceedsRemaining || exceedsGross) && (
                <p className="notice notice-error">
                  {exceedsRemaining ? "Nominal cicilan melebihi sisa nilai panen." : "Potongan utang melebihi nominal cicilan."}
                </p>
              )}
              <div className="dialog-actions">
                <button className="button button-primary" type="submit" disabled={busy || (!canPay && !canRetryDraft)}>
                  {activeRequest === "save" ? "Menyimpan…" : "Simpan pembayaran"}
                </button>
              </div>
            </form>
          </>
        )}
      </section>

      <section className="operation-section payment-history" aria-labelledby="payment-history-title">
        <div className="panel-heading">
          <div><h3 id="payment-history-title">Riwayat pembayaran</h3></div>
          <button className="button button-secondary" type="button" disabled={busy} onClick={() => setLoadCycle((cycle) => cycle + 1)}>
            {loading ? "Memuat…" : "Muat ulang"}
          </button>
        </div>
        {detail.payments.length ? (
          <ul className="payment-ledger-list">
            {detail.payments.map((payment) => {
              const voided = payment.voidedAt !== null;
              const totalDebt = payment.deductions.reduce((sum, deduction) => sum + minor(deduction.amount), 0);
              return (
                <li key={payment.id} className={"payment-ledger-entry" + (voided ? " payment-voided" : "")}>
                  <div className="payment-ledger-head">
                    <strong>{dateLabel(payment.date)} · {money((minor(payment.cashAmount) + totalDebt) / 100)}</strong>
                    <span className={"status-badge " + (voided ? "status-muted" : "status-ok")}>{voided ? "Dibatalkan" : "Tercatat"}</span>
                  </div>
                  <div className="payment-ledger-meta">
                    <span>{names.get(payment.farmerId) ?? "Petani mitra"}</span>
                    <span>Transfer {money(payment.cashAmount)}</span>
                    <span>Potongan utang {money(totalDebt / 100)}</span>
                  </div>
                  {payment.deductions.length > 0 && (
                    <ul className="payment-ledger-lines">
                      {payment.deductions.map((deduction) => (
                        <li key={deduction.loanId}><span>{deduction.item}</span> <strong>{money(deduction.amount)}</strong></li>
                      ))}
                    </ul>
                  )}
                  {payment.note && <p className="payment-ledger-note">{payment.note}</p>}
                  {voided ? (
                    <p className="payment-ledger-note">Dibatalkan {dateLabel(payment.voidedAt ?? "")} · {payment.voidReason}</p>
                  ) : voidId === payment.id ? (
                    <form className="payment-void-form" onSubmit={(event) => voidPayment(event, payment.id)}>
                      <label className="field">
                        Alasan pembatalan
                        <textarea autoFocus required value={reason} maxLength={1000} rows={2} disabled={busy} onChange={(event) => setReason(event.target.value)} />
                      </label>
                      {voidError && <p className="notice notice-error" role="alert">{voidError}</p>}
                      <div className="dialog-actions">
                        <button className="button button-secondary" type="button" disabled={busy} onClick={() => { setVoidId(""); setReason(""); setVoidError(""); }}>Kembali</button>
                        <button className="button danger-button" type="submit" disabled={busy}>
                          {activeRequest === "void" ? "Membatalkan…" : "Konfirmasi pembatalan"}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      className="button button-ghost payment-void-button" type="button" disabled={busy}
                      onClick={() => { setVoidId(payment.id); setReason(""); setVoidError(""); }}
                    >
                      Batalkan pembayaran
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : <p className="operation-section-help">Belum ada pembayaran untuk panen ini.</p>}
      </section>
    </div>
  );
}
