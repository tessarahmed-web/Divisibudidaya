import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { saprodiCents } from "./farm-monitoring-data";
import type { Farmer, Monitoring, Plot, Registry } from "./operations-types";
import "./farmer-history.css";

type FarmerPayment = {
  id: string;
  harvestId: string;
  farmerId: string;
  plotId: string;
  date: string;
  cashAmount: number;
  deductions: { loanId: string; amount: number; item: string }[];
  note: string;
  createdAt: number;
  voidedAt: number | null;
  voidReason: string;
};

type PaymentLoad = { farmerId: string } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; payments: FarmerPayment[] }
);

type HistoryTab = "saprodi" | "panen";
type FarmerHistoryProps = {
  farmer: Farmer;
  registry: Registry;
  monitoring: Monitoring;
  onOpenPlot?: (plotId: string) => void;
};

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const dates = new Intl.DateTimeFormat("id-ID", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta",
});
const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
const pageSize = 12;

function dateLabel(value: string | number) {
  const date = new Date(typeof value === "number" ? value : value + "T00:00:00+07:00");
  return Number.isNaN(date.valueOf()) ? "—" : dates.format(date);
}

function rupiah(cents: number | null) {
  return cents === null ? "—" : currency.format(cents / 100);
}

function toCents(amount: number) {
  return Math.round((amount + Number.EPSILON) * 100);
}

function paymentAmounts(payment: FarmerPayment) {
  const cash = toCents(payment.cashAmount);
  const deducted = payment.deductions.reduce((sum, item) => sum + toCents(item.amount), 0);
  return { cash, deducted, total: cash + deducted };
}

function Amounts({ entries }: { entries: { label: string; cents: number | null }[] }) {
  return (
    <dl className="farmer-history-amounts">
      {entries.map(({ label, cents }) => (
        <div key={label}><dt>{label}</dt><dd>{rupiah(cents)}</dd></div>
      ))}
    </dl>
  );
}

function PlotGroups<T extends { plotId: string | null }>({ records, plots, onOpenPlot, unassignedLabel, renderEntry }: {
  records: T[];
  plots: Map<string, Plot>;
  onOpenPlot?: (plotId: string) => void;
  unassignedLabel?: string;
  renderEntry: (record: T) => ReactNode;
}) {
  const groups = new Map<string | null, T[]>();
  for (const record of records) {
    const group = groups.get(record.plotId);
    if (group) group.push(record);
    else groups.set(record.plotId, [record]);
  }

  return [...groups].map(([plotId, entries]) => {
    const plot = plotId === null ? undefined : plots.get(plotId);
    const label = plotId === null ? unassignedLabel : plot?.name;
    return (
      <div className="farmer-history-plot" key={plotId ?? "unassigned"}>
        <h4>
          {plot && onOpenPlot ? (
            <button className="record-link" type="button" onClick={() => onOpenPlot(plot.id)}>{plot.name}</button>
          ) : label ?? "Petak tidak tersedia"}
          {plot && <span>{plot.code}</span>}
        </h4>
        <ul className="farmer-history-list">{entries.map(renderEntry)}</ul>
      </div>
    );
  });
}

export function FarmerHistory({ farmer, registry, monitoring, onOpenPlot }: FarmerHistoryProps) {
  const headingId = useId();
  const entriesId = useId();
  const [tab, setTab] = useState<HistoryTab>("saprodi");
  const [limit, setLimit] = useState(pageSize);
  const [load, setLoad] = useState<PaymentLoad | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const farmerId = farmer.id;
    const controller = new AbortController();
    setLoad({ farmerId, status: "loading" });

    async function fetchPayments() {
      try {
        const response = await fetch("/api/harvest-payments?" + new URLSearchParams({ farmerId }), {
          signal: controller.signal,
          cache: "no-store",
        }).catch(() => { throw new Error("Koneksi terputus saat memuat pembayaran panen."); });
        const result = await response.json().catch(() => null);
        if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : "Riwayat pembayaran panen gagal dimuat.");
        if (!Array.isArray(result?.payments)) throw new Error("Riwayat pembayaran panen belum bisa dibaca.");
        const payments = (result.payments as FarmerPayment[])
          .filter((payment) => payment.farmerId === farmerId)
          .sort((first, second) => second.date.localeCompare(first.date) || second.createdAt - first.createdAt);
        if (!controller.signal.aborted) setLoad({ farmerId, status: "ready", payments });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Riwayat pembayaran panen gagal dimuat.";
        if (!controller.signal.aborted) setLoad({ farmerId, status: "error", message });
      }
    }

    void fetchPayments();
    return () => controller.abort();
  }, [farmer.id, attempt]);

  const current = load?.farmerId === farmer.id ? load : null;
  const plots = new Map(registry.plots.map((plot) => [plot.id, plot]));
  const harvests = new Map(monitoring.harvests.map((harvest) => [harvest.id, harvest]));
  const inspections = new Map(monitoring.inspections.map((inspection) => [inspection.id, inspection]));
  const loans = monitoring.loans
    .filter((loan) => loan.farmerId === farmer.id)
    .sort((first, second) => second.date.localeCompare(first.date))
    .map((loan) => {
      const inspection = loan.inspectionId ? inspections.get(loan.inspectionId) : undefined;
      const proposal = inspection?.recommendations?.find((item) => item.id === loan.recommendationId);
      return { loan, plotId: loan.plotId, inspection, proposal, ...saprodiCents(loan) };
    });
  const payments = current?.status === "ready" ? current.payments.map((payment) => ({
    ...payment,
    plotId: payment.plotId || harvests.get(payment.harvestId)?.plotId || null,
    ...paymentAmounts(payment),
  })) : [];
  const validTotal = current?.status === "ready"
    ? payments.reduce((sum, payment) => sum + (payment.voidedAt === null ? payment.total : 0), 0)
    : null;
  const entryCount = tab === "saprodi" ? loans.length : payments.length;

  function switchTab(next: HistoryTab) {
    if (next === tab) return;
    setTab(next);
    setLimit(pageSize);
  }

  return (
    <section className="farmer-history" aria-labelledby={headingId}>
      <h3 id={headingId}>Riwayat transaksi</h3>
      <Amounts entries={[
        { label: "Nilai saprodi", cents: loans.reduce((sum, item) => sum + item.total, 0) },
        { label: "Sisa utang saprodi", cents: loans.reduce((sum, item) => sum + item.remaining, 0) },
        { label: "Pembayaran panen tercatat", cents: validTotal },
      ]} />

      <div className="farmer-history-tabs panel-tabs" role="group" aria-label="Jenis transaksi">
        <button className={tab === "saprodi" ? "panel-tab is-active" : "panel-tab"} type="button" aria-pressed={tab === "saprodi"} aria-controls={entriesId} onClick={() => switchTab("saprodi")}>Saprodi</button>
        <button className={tab === "panen" ? "panel-tab is-active" : "panel-tab"} type="button" aria-pressed={tab === "panen"} aria-controls={entriesId} onClick={() => switchTab("panen")}>Pembayaran panen</button>
      </div>

      <div id={entriesId} className="farmer-history-content">
        {tab === "saprodi" ? (
          loans.length ? (
            <PlotGroups
              records={loans.slice(0, limit)}
              plots={plots}
              onOpenPlot={onOpenPlot}
              unassignedLabel="Pinjaman atas nama petani"
              renderEntry={({ loan, inspection, proposal, total, direct, deducted, remaining }) => (
                <li key={loan.id} className="farmer-history-entry">
                  <div className="farmer-history-entry-heading">
                    <div>
                      <strong>{loan.item}</strong>
                      <p><time dateTime={loan.date}>{dateLabel(loan.date)}</time></p>
                    </div>
                    <span className={"status-badge " + (remaining > 0 ? "status-pending" : "status-ok")}>
                      {loan.payment === "tunai" ? "Tunai" : remaining > 0 ? "Utang" : "Utang lunas"}
                    </span>
                  </div>
                  <p className="farmer-history-note">{number.format(loan.quantity)} {loan.unit} · {currency.format(loan.unitPrice)} per {loan.unit}</p>
                  {(loan.inspectionId || loan.recommendationId) && (
                    <p className="farmer-history-note">
                      Dari pengamatan{inspection && <> <time dateTime={inspection.date}>{dateLabel(inspection.date)}</time></>}
                      {proposal && <> · Usulan {number.format(proposal.quantity)} {proposal.unit}</>}
                    </p>
                  )}
                  <Amounts entries={[
                    { label: "Nilai transaksi", cents: total },
                    { label: "Bayar langsung", cents: direct },
                    { label: "Potongan panen", cents: deducted },
                    { label: "Sisa utang", cents: remaining },
                  ]} />
                  {loan.notes && <p className="farmer-history-note">{loan.notes}</p>}
                </li>
              )}
            />
          ) : <p className="farmer-history-empty">Belum ada transaksi saprodi untuk petani ini.</p>
        ) : current?.status === "ready" ? (
          payments.length ? (
            <PlotGroups
              records={payments.slice(0, limit)}
              plots={plots}
              onOpenPlot={onOpenPlot}
              renderEntry={(payment) => {
                const harvest = harvests.get(payment.harvestId);
                const { voidedAt } = payment;
                const voided = voidedAt !== null;
                return (
                  <li key={payment.id} className={"farmer-history-entry" + (voided ? " is-voided" : "")}>
                    <div className="farmer-history-entry-heading">
                      <div>
                        <strong><time dateTime={payment.date}>{dateLabel(payment.date)}</time></strong>
                        {harvest && <p>Panen <time dateTime={harvest.date}>{dateLabel(harvest.date)}</time></p>}
                      </div>
                      <span className={"status-badge " + (voided ? "status-muted" : "status-ok")}>{voided ? "Dibatalkan" : "Tercatat"}</span>
                    </div>
                    <Amounts entries={[
                      { label: "Dibayar tunai", cents: payment.cash },
                      { label: "Potongan saprodi", cents: payment.deducted },
                      { label: "Total pembayaran", cents: payment.total },
                    ]} />
                    {payment.deductions.length > 0 && (
                      <ul className="farmer-history-deductions" aria-label="Rincian potongan saprodi">
                        {payment.deductions.map((deduction) => (
                          <li key={deduction.loanId}><span>{deduction.item}</span><strong>{currency.format(deduction.amount)}</strong></li>
                        ))}
                      </ul>
                    )}
                    {payment.note && <p className="farmer-history-note">{payment.note}</p>}
                    {voidedAt !== null && <p className="farmer-history-note">Dibatalkan {dateLabel(voidedAt)} · {payment.voidReason}</p>}
                  </li>
                );
              }}
            />
          ) : <p className="farmer-history-empty">Belum ada pembayaran panen untuk petani ini.</p>
        ) : current?.status === "error" ? (
          <div className="farmer-history-load">
            <p className="notice notice-error" role="alert">{current.message}</p>
            <button className="button button-secondary" type="button" onClick={() => setAttempt((value) => value + 1)}>Coba lagi</button>
          </div>
        ) : <p className="farmer-history-empty" role="status">Memuat pembayaran panen…</p>}

        {entryCount > limit && (
          <div className="farmer-history-more">
            <span>{number.format(limit)} dari {number.format(entryCount)} transaksi</span>
            <button className="button button-secondary" type="button" onClick={() => setLimit((value) => value + pageSize)}>Tampilkan lagi</button>
          </div>
        )}
      </div>
    </section>
  );
}
