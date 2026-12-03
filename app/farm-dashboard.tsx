import { useEffect, useRef, useState } from "react";
import { clearSession, getSession } from "./gas-api";
import type { FormEvent } from "react";
import { CultivationOverview } from "./cultivation-overview";
import { FarmerHistory } from "./farmer-history";
import { plotProgress } from "./farm-monitoring-data";
import { FieldOperations } from "./field-operations";
import { FinanceOperations } from "./finance-operations";
import { FINDING_LABELS, ObservationRecommendations } from "./observation-recommendations";
import { isActiveSeason, jakartaToday, relativeDays } from "./operations-types";
import type { DeleteMonitoring, Farmer, Inspection, InspectionFinding, Monitoring, MonitoringKind, Plot, Registry, SaveMonitoring, Season } from "./operations-types";
import { plantingAge, seasonForObservation } from "./planting-age";

type View = keyof typeof VIEWS;
type Kind = "farmers" | "plots";
type RecordStatus = Farmer["status"] | Plot["status"];
type MonitoringRecord = Monitoring[MonitoringKind][number];
type PlotIntake = { plot: Plot; inspection?: Inspection; season?: Season };
type PlantingDates = Pick<Season, "startDate" | "expectedHarvestDate">;
type Modal = {
  mode: "edit" | "detail" | "delete";
  kind: Kind;
  id?: string;
};
type Draft = {
  name: string;
  village: string;
  district: string;
  phone: string;
  address: string;
  status: RecordStatus;
  notes: string;
  farmerId: string;
  ownerId: string;
  area: string;
  latitude: string;
  longitude: string;
};

const ICONS = {
  sprout: "M7 20h10M12 20v-8m0 3c0-5 3-8 8-8 0 5-3 8-8 8Zm0-3c0-4-3-7-8-7 0 4 3 7 8 7Z",
  grid: "M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z",
  activity: "M3 12h4l3-7 4 14 3-7h4",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M15 3.13a4 4 0 0 1 0 7.75M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  plot: "m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15",
  area: "m3 16 13-13 5 5L8 21l-5-5Zm9-9 2 2m-6 2 2 2m5-9 2 2",
  leaf: "M20 4c1 5 0 10-4 13a6.5 6.5 0 0 1-9.5-8C9 5 14 4 20 4ZM4 20c3-5 6-8 11-10",
  building: "M3 21h18M5 21V9l7-5 7 5v12M9 12h.01M15 12h.01M10 21v-5h4v5",
  pin: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  calendar: "M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2Zm0 5h14M8 3v4m8-4v4m-8 6h.01m4 0h.01m4 0h.01m-8 3h.01m4 0h.01",
  camera: "M7 7 9 4h6l2 3h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3Zm9 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  receipt: "M6 4h12v16l-3-2-3 2-3-2-3 2V4Zm3 5h6m-6 4h6",
  crop: "M12 21V4M8 8c-3 0-4-2-4-4 3 0 4 2 4 4Zm8 4c3 0 4-2 4-4-3 0-4 2-4 4Zm-8 3c-3 0-4-2-4-4 3 0 4 2 4 4Zm8 4c3 0 4-2 4-4-3 0-4 2-4 4ZM8 8l4 3 4 1m-8 3 4 3 4 1",
  bell: "M6 16h12l-1.5-2v-3a4.5 4.5 0 0 0-9 0v3L6 16Zm4 3a2 2 0 0 0 4 0m-2-14V3",
  plus: "M12 5v14M5 12h14",
  search: "M16 11a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-1.4 3.6L20 20",
  pencil: "m5 15 9.5-9.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Zm8-8 3 3",
  close: "m6 6 12 12M18 6 6 18",
  menu: "M4 6h16M4 12h16M4 18h16",
  user: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2m11-14a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  check: "m5 12 4 4L19 6",
  trash: "M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5",
  warning: "M12 9v4m0 3h.01M10.3 4.7 3.1 17a2 2 0 0 0 1.7 3h14.4a2 2 0 0 0 1.7-3L13.7 4.7a2 2 0 0 0-3.4 0Z",
  chevron: "m6 9 6 6 6-6",
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      className="icon"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

const VIEWS = {
  ringkasan: { label: "Ringkasan", icon: "grid" },
  monitoring: { label: "Monitoring", icon: "activity" },
  petani: { label: "Petani Mitra", icon: "users" },
  lahan: { label: "Data Lahan", icon: "plot" },
  peta: { label: "Peta Lahan", icon: "pin" },
  kalender: { label: "Kalender", icon: "calendar" },
  kondisi: { label: "Kondisi Lahan", icon: "camera" },
  saprodi: { label: "Pinjaman Saprodi", icon: "receipt" },
  panen: { label: "Panen", icon: "crop" },
} as const;

const STATUS_LABELS = {
  aktif: "Aktif",
  nonaktif: "Nonaktif",
  organik: "Organik",
  konversi: "Konversi",
  "belum-diverifikasi": "Belum diverifikasi",
} as const;

const STATUS_OPTIONS = {
  farmers: ["aktif", "nonaktif"] as const,
  plots: ["organik", "konversi", "belum-diverifikasi"] as const,
};

const RECORD_NAMES = { farmers: "petani", plots: "lahan" } as const;
const NUMBER = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
const DATE = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const PAGE_SIZE = 10;
const INSPECTION_CONDITIONS: Record<Inspection["condition"], string> = {
  baik: "Baik",
  "perlu-perhatian": "Perlu perhatian",
  kritis: "Kritis",
};
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_PHOTO_SIZE = 5 * 1024 * 1024;

function getView(): View {
  const hash = window.location.hash.slice(1);
  return Object.hasOwn(VIEWS, hash) ? hash as View : "ringkasan";
}

function formatNumber(value: number) {
  return NUMBER.format(value);
}

function formatDate(value?: string) {
  return value ? DATE.format(new Date(value + "T00:00:00Z")) : "Belum dicatat";
}

function textKey(value: string) {
  return value.trim().toLocaleLowerCase("id-ID");
}

function recordInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
}

function statusClass(status: RecordStatus) {
  if (status === "aktif" || status === "organik") return "status-ok";
  return status === "konversi" ? "status-pending" : "status-muted";
}

function Status({ value }: { value: RecordStatus }) {
  return <span className={"status-badge " + statusClass(value)}>{STATUS_LABELS[value]}</span>;
}

function PlotProgressBadge({ progress }: { progress?: ReturnType<typeof plotProgress> }) {
  if (!progress) return <span className="cell-subtext">Belum tersedia</span>;
  const tone = progress.status === "selesai" ? "status-ok" : progress.status === "on-progress" ? "status-pending" : "status-muted";
  return <span className={"status-badge " + tone}>{progress.label}</span>;
}

function districtList(registry: Registry) {
  const districts = new Map<string, { name: string; area: number; farmers: number; plots: number }>();
  for (const record of [...registry.farmers, ...registry.plots]) {
    const key = textKey(record.district);
    if (!key) continue;
    const district = districts.get(key) ?? { name: record.district, area: 0, farmers: 0, plots: 0 };
    if ("area" in record) {
      district.area += record.area;
      district.plots += 1;
    } else {
      district.farmers += 1;
    }
    districts.set(key, district);
  }
  return [...districts.values()].sort(
    (a, b) => b.area - a.area || b.farmers - a.farmers || a.name.localeCompare(b.name, "id"),
  );
}

function makeDraft(kind: Kind, record?: Farmer | Plot): Draft {
  const plot = record && "area" in record ? record : undefined;
  return {
    name: record?.name ?? "",
    village: record?.village ?? "",
    district: record?.district ?? "",
    phone: record && "phone" in record ? record.phone : "",
    address: record && "address" in record ? record.address ?? "" : "",
    status: record?.status ?? (kind === "farmers" ? "aktif" : "belum-diverifikasi"),
    notes: record?.notes ?? "",
    farmerId: plot?.farmerId ?? "",
    ownerId: plot?.ownerId ?? "",
    area: plot ? String(plot.area).replace(".", ",") : "",
    latitude: plot?.latitude == null ? "" : String(plot.latitude),
    longitude: plot?.longitude == null ? "" : String(plot.longitude),
  };
}

function readCoordinate(input: string) {
  const value = input.trim().replace("−", "-").replace(",", ".");
  if (!value) return null;
  return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ? Number(value) : Number.NaN;
}

function mapUrl(latitude: number, longitude: number) {
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(`${latitude},${longitude}`);
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (typeof data?.error === "string") throw new Error(data.error);
    throw new Error(
      response.status === 401 || response.status === 403
        ? "Akses sesi berakhir. Muat ulang halaman untuk masuk kembali."
        : "Permintaan belum berhasil. Coba lagi.",
    );
  }
  if (data === null && response.status !== 204) {
    throw new Error("Data belum bisa dibaca. Muat ulang halaman dan coba lagi.");
  }
  return data as T;
}

function EmptyState({
  kind,
  filtered,
  onAdd,
  onClear,
}: {
  kind: Kind;
  filtered: boolean;
  onAdd: () => void;
  onClear: () => void;
}) {
  const title = filtered ? "Tidak ada hasil" : "Belum ada data " + RECORD_NAMES[kind];
  const description = filtered
    ? "Coba kata kunci atau filter yang berbeda."
    : kind === "farmers"
      ? "Tambahkan petani mitra untuk mulai menghubungkan data lahan."
      : "Catat petak pertama dan hubungkan dengan petani pengelolanya.";
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon name={kind === "farmers" ? "users" : "plot"} /></div>
      <h3>{title}</h3>
      <p>{description}</p>
      <button className="button button-secondary" type="button" onClick={filtered ? onClear : onAdd}>
        {filtered ? "Hapus filter" : "Tambah " + RECORD_NAMES[kind]}
      </button>
    </div>
  );
}

function RecordTable({
  kind,
  records,
  farmers,
  plotCounts,
  monitoring,
  today,
  onDetail,
  onEdit,
}: {
  kind: Kind;
  records: (Farmer | Plot)[];
  farmers: Map<string, Farmer>;
  plotCounts: Map<string, number>;
  monitoring?: Monitoring;
  today: string;
  onDetail: (kind: Kind, id: string) => void;
  onEdit: (kind: Kind, id: string) => void;
}) {
  const farmerTable = kind === "farmers";

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{farmerTable ? "Nama petani" : "Nama petak"}</th>
            <th scope="col">Lokasi</th>
            <th scope="col">{farmerTable ? "Jumlah petak" : "Luas"}</th>
            <th scope="col">{farmerTable ? "Status" : "Sertifikasi"}</th>
            {!farmerTable && <th scope="col" title="Hari setelah tanam (HST)">Umur tanaman</th>}
            {!farmerTable && <th scope="col">Progres budidaya</th>}
            <th scope="col">Aksi</th>
          </tr>
        </thead>
        <tbody>
          {records.map((record) => {
            const plot = "area" in record ? record : null;
            const owner = plot?.ownerId ? farmers.get(plot.ownerId)?.name : undefined;
            const manager = plot ? farmers.get(plot.farmerId)?.name : undefined;
            const affiliation = owner ? `Pemilik ${owner}` : manager;
            const progress = plot && monitoring ? plotProgress(plot.id, monitoring) : undefined;
            return (
              <tr key={record.id}>
                <td>
                  <div className="record-cell">
                    <span className="record-avatar" aria-hidden="true">
                      {plot ? <Icon name="plot" /> : recordInitials(record.name)}
                    </span>
                    <div>
                      <button className="record-link" type="button" onClick={() => onDetail(kind, record.id)}>
                        {record.name}
                      </button>
                      <small>{record.code}{affiliation ? " · " + affiliation : ""}</small>
                    </div>
                  </div>
                </td>
                <td>
                  {record.village}
                  <small className="cell-subtext">{record.district}</small>
                </td>
                <td>
                  {plot ? formatNumber(plot.area) + " ha" : formatNumber(plotCounts.get(record.id) ?? 0)}
                </td>
                <td><Status value={record.status} /></td>
                {plot && (
                  <>
                    <td>{progress ? plantingAge(progress.season, today) : "—"}</td>
                    <td><PlotProgressBadge progress={progress} /></td>
                  </>
                )}
                <td>
                  <button
                    className="action-button"
                    type="button"
                    aria-label={"Edit " + record.name}
                    title="Edit"
                    onClick={() => onEdit(kind, record.id)}
                  >
                    <Icon name="pencil" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DetailItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="detail-item">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function FarmDashboard() {
  const [view, setView] = useState<View>("ringkasan");
  const [overviewTab, setOverviewTab] = useState<Kind>("farmers");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [registry, setRegistry] = useState<Registry>({ farmers: [], plots: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [monitoring, setMonitoring] = useState<Monitoring>({ seasons: [], inspections: [], loans: [], harvests: [], settlements: [] });
  const [monitoringLoading, setMonitoringLoading] = useState(true);
  const [monitoringError, setMonitoringError] = useState("");
  const [monitoringAttempt, setMonitoringAttempt] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<number>();
  const [today, setToday] = useState(jakartaToday);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [districtFilter, setDistrictFilter] = useState("");
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<Modal | null>(null);
  const [draft, setDraft] = useState<Draft>(() => makeDraft("farmers"));
  const [plantingDraft, setPlantingDraft] = useState<PlantingDates | null>(null);
  const [addSeason, setAddSeason] = useState(false);
  const [addObservation, setAddObservation] = useState(false);
  const [observationDate, setObservationDate] = useState(jakartaToday);
  const [observationCondition, setObservationCondition] = useState<Inspection["condition"] | "">("");
  const [observationFinding, setObservationFinding] = useState<InspectionFinding>("umum");
  const [observationPhoto, setObservationPhoto] = useState<File | null>(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const [toast, setToast] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const isSubmitting = useRef(false);
  const locationRequest = useRef(0);
  const dataRevision = useRef(0);
  const pendingWrites = useRef(0);
  const settlementRefresh = useRef(0);

  useEffect(() => {
    function onHashChange() {
      setView(getView());
      setMobileMenu(false);
      setQuery("");
      setStatusFilter("");
      setDistrictFilter("");
      setPage(1);
    }
    onHashChange();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setLoadError("");
    fetchJson<Registry>("/api/registry", { signal: abort.signal })
      .then((result) => {
        if (!abort.signal.aborted) setRegistry(result);
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted) setLoadError(error.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [loadAttempt]);

  useEffect(() => {
    const abort = new AbortController();
    setMonitoringLoading(true);
    setMonitoringError("");
    const revision = dataRevision.current;
    fetchJson<Monitoring>("/api/monitoring", { signal: abort.signal, cache: "no-store" })
      .then((result) => {
        if (abort.signal.aborted) return;
        if (dataRevision.current !== revision) {
          setMonitoringAttempt((attempt) => attempt + 1);
          return;
        }
        setMonitoring(result);
        setLastUpdated(Date.now());
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted) setMonitoringError(error.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setMonitoringLoading(false);
      });
    return () => abort.abort();
  }, [monitoringAttempt]);

  useEffect(() => {
    if (loading || monitoringLoading) return;
    const abort = new AbortController();
    let refreshing = false;
    const canRefresh = () => document.visibilityState === "visible" && pendingWrites.current === 0
      && !document.querySelector("dialog[open]");
    const refresh = async () => {
      if (!canRefresh() || refreshing) return;
      refreshing = true;
      const revision = dataRevision.current;
      const options = { signal: abort.signal, cache: "no-store" as const };
      try {
        const [nextRegistry, nextMonitoring] = await Promise.all([
          fetchJson<Registry>("/api/registry", options),
          fetchJson<Monitoring>("/api/monitoring", options),
        ]);
        if (abort.signal.aborted || dataRevision.current !== revision || !canRefresh()) return;
        setRegistry(nextRegistry);
        setMonitoring(nextMonitoring);
        setLoadError("");
        setMonitoringError("");
        setLastUpdated(Date.now());
      } catch {
        // A later refresh can retry while the current snapshot is still available.
      } finally {
        refreshing = false;
      }
    };
    const timer = window.setInterval(refresh, 30_000);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [loading, monitoringLoading]);

  useEffect(() => {
    const timer = window.setInterval(() => setToday(jakartaToday()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!modal) {
      if (dialog.open) dialog.close();
    } else if (!dialog.open) {
      dialog.showModal();
    }
  }, [modal]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 4000);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const kind: Kind = view === "ringkasan" ? overviewTab : view === "petani" ? "farmers" : "plots";
  const farmers = new Map(registry.farmers.map((farmer) => [farmer.id, farmer]));
  const plotCounts = new Map<string, number>();
  for (const plot of registry.plots) {
    plotCounts.set(plot.farmerId, (plotCounts.get(plot.farmerId) ?? 0) + 1);
    if (plot.ownerId && plot.ownerId !== plot.farmerId) {
      plotCounts.set(plot.ownerId, (plotCounts.get(plot.ownerId) ?? 0) + 1);
    }
  }
  const districts = districtList(registry);
  const plotDistricts = districts.filter((district) => district.plots > 0);
  const visibleDistricts = plotDistricts.slice(0, 5);
  const maxDistrictArea = Math.max(0, ...visibleDistricts.map((district) => district.area));
  const stats = [
    { label: "Petani mitra", value: formatNumber(registry.farmers.length), icon: "users", tone: "green", detail: formatNumber(registry.farmers.filter((farmer) => farmer.status === "aktif").length) + " petani aktif" },
    { label: "Petak lahan", value: formatNumber(registry.plots.length), icon: "plot", tone: "lime", detail: "Petak terdaftar" },
    { label: "Total luas lahan", value: formatNumber(registry.plots.reduce((sum, plot) => sum + plot.area, 0)), unit: "ha", icon: "area", tone: "amber", detail: "Luas seluruh petak" },
    { label: "Lahan organik", value: formatNumber(registry.plots.filter((plot) => plot.status === "organik").length), icon: "leaf", tone: "blue", detail: "Petak berstatus organik" },
  ] as const;
  const filtersActive = Boolean(query.trim() || statusFilter || districtFilter);
  const matchQuery = textKey(query);
  const filteredRecords = registry[kind].filter((record) => {
    if (statusFilter && record.status !== statusFilter) return false;
    if (districtFilter && textKey(record.district) !== districtFilter) return false;
    const related = "farmerId" in record
      ? [farmers.get(record.farmerId)?.name, farmers.get(record.ownerId ?? "")?.name]
      : [record.address];
    return textKey([record.name, record.code, record.village, record.district, ...related].join(" ")).includes(matchQuery);
  });
  const totalPages = Math.max(Math.ceil(filteredRecords.length / PAGE_SIZE), 1);
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const visibleRecords = view === "ringkasan"
    ? registry[kind].slice(0, 5)
    : filteredRecords.slice(pageStart, pageStart + PAGE_SIZE);
  const selectedRecord = modal?.id
    ? registry[modal.kind].find((record) => record.id === modal.id)
    : undefined;
  const selectedPlotProgress = selectedRecord && "area" in selectedRecord && !monitoringLoading && !monitoringError
    ? plotProgress(selectedRecord.id, monitoring) : undefined;
  const selectedSeason = selectedPlotProgress?.season;
  const editableSeason = selectedSeason && isActiveSeason(selectedSeason) ? selectedSeason : undefined;
  const plantingDates = plantingDraft ?? {
    startDate: editableSeason?.startDate ?? "",
    expectedHarvestDate: editableSeason?.expectedHarvestDate ?? "",
  };
  const reminderCount = monitoring.seasons.filter((season) =>
    isActiveSeason(season) && season.expectedHarvestDate && relativeDays(today, season.expectedHarvestDate) <= 7,
  ).length;
  const linkedPlots = selectedRecord && "phone" in selectedRecord
    ? registry.plots.filter((plot) => plot.farmerId === selectedRecord.id || plot.ownerId === selectedRecord.id)
    : [];
  let deleteBlock = "";
  if (modal?.mode === "delete" && modal.id) {
    const id = modal.id;
    if (modal.kind === "farmers") {
      if (monitoring.loans.some((loan) => loan.farmerId === id)) {
        deleteBlock = "Data petani masih terhubung dengan catatan saprodi.";
      } else if (linkedPlots.length) {
        deleteBlock = "Ubah pemilik atau pengelola pada petak yang terhubung sebelum menghapus petani ini.";
      }
    } else if (monitoring.seasons.some((record) => record.plotId === id)
      || monitoring.inspections.some((record) => record.plotId === id)
      || monitoring.loans.some((record) => record.plotId === id)
      || monitoring.harvests.some((record) => record.plotId === id)) {
      deleteBlock = "Data petak masih terhubung dengan catatan budidaya.";
    }
  }

  function navigate(to: View) {
    setMobileMenu(false);
    if (to !== view) window.location.hash = to;
  }

  function resetFilters() {
    setQuery("");
    setStatusFilter("");
    setDistrictFilter("");
    setPage(1);
  }

  function openModal(mode: Modal["mode"], nextKind: Kind, id?: string) {
    const record = id ? registry[nextKind].find((item) => item.id === id) : undefined;
    setFormError("");
    locationRequest.current += 1;
    setLocating(false);
    setLocationMessage("");
    setDraft(makeDraft(nextKind, record));
    setPlantingDraft(null);
    setAddSeason(false);
    setAddObservation(false);
    resetObservation();
    setModal({ mode, kind: nextKind, id });
  }

  function resetObservation() {
    setObservationDate(jakartaToday());
    setObservationCondition("");
    setObservationFinding("umum");
    setObservationPhoto(null);
  }

  function beginDataWrite() {
    dataRevision.current += 1;
    pendingWrites.current += 1;
    return () => {
      dataRevision.current += 1;
      pendingWrites.current -= 1;
    };
  }

  function closeModal() {
    if (isSubmitting.current) return;
    locationRequest.current += 1;
    setLocating(false);
    setLocationMessage("");
    setModal(null);
  }

  function updateDraft<Key extends keyof Draft>(field: Key, value: Draft[Key]) {
    setDraft((previous) => ({ ...previous, [field]: value }));
  }

  function updatePlantingDate(field: keyof PlantingDates, value: string) {
    setPlantingDraft({ ...plantingDates, [field]: value });
    setFormError("");
  }

  function updateCoordinate(field: "latitude" | "longitude", value: string) {
    locationRequest.current += 1;
    setLocating(false);
    setLocationMessage("");
    updateDraft(field, value);
  }

  function captureLocation() {
    if (!navigator.geolocation) {
      setLocationMessage("Perangkat ini tidak menyediakan lokasi. Isi koordinat secara manual.");
      return;
    }

    const requestId = ++locationRequest.current;
    setLocating(true);
    setLocationMessage("Mencari lokasi perangkat…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (locationRequest.current !== requestId) return;
        setDraft((previous) => ({
          ...previous,
          latitude: coords.latitude.toFixed(7),
          longitude: coords.longitude.toFixed(7),
        }));
        setLocating(false);
        setLocationMessage(`Lokasi terisi. Akurasi ±${formatNumber(Math.round(coords.accuracy))} m.`);
      },
      (error) => {
        if (locationRequest.current !== requestId) return;
        setLocating(false);
        setLocationMessage(error.code === 1
          ? "Izin lokasi belum diberikan. Aktifkan izin atau isi koordinat secara manual."
          : "Lokasi belum ditemukan. Coba lagi atau isi koordinat secara manual.");
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  }

  const saveMonitoring: SaveMonitoring = async (recordKind, data, id) => {
    const multipart = data instanceof FormData;
    const url = `/api/${recordKind}${id ? `/${encodeURIComponent(id)}` : ""}`;
    const finishWrite = beginDataWrite();
    try {
      const saved = await fetchJson<MonitoringRecord>(url, {
        method: id ? "PATCH" : "POST",
        body: multipart ? data : JSON.stringify(data),
        ...(multipart ? {} : { headers: { "Content-Type": "application/json" } }),
      });
      setMonitoring((previous) => {
        const records = previous[recordKind];
        return {
          ...previous,
          [recordKind]: id ? records.map((record) => record.id === id ? saved : record) : [saved, ...records],
          ...(recordKind === "harvests" && { settlements: previous.settlements?.filter((record) => record.harvestId !== id) }),
        };
      });
      if (recordKind === "loans" || recordKind === "harvests") await refreshSettlementState().catch(() => {});
      setLastUpdated(Date.now());
      setToast("Data berhasil disimpan.");
    } finally {
      finishWrite();
    }
  };

  const deleteMonitoring: DeleteMonitoring = async (recordKind, id) => {
    const finishWrite = beginDataWrite();
    try {
      await fetchJson(`/api/${recordKind}/${encodeURIComponent(id)}`, { method: "DELETE" });
      setMonitoring((previous) => ({
        ...previous,
        [recordKind]: previous[recordKind].filter((record) => record.id !== id),
        ...(recordKind === "harvests" && { settlements: previous.settlements?.filter((record) => record.harvestId !== id) }),
      }));
      setLastUpdated(Date.now());
      setToast("Data berhasil dihapus.");
    } finally {
      finishWrite();
    }
  };

  async function refreshSettlementState() {
    const request = ++settlementRefresh.current;
    const result = await fetchJson<Monitoring>("/api/monitoring", { cache: "no-store" });
    if (settlementRefresh.current !== request) return;
    const offsets = new Map(result.loans.map((loan) => [loan.id, loan.settledFromHarvest ?? 0]));
    setMonitoring((previous) => ({
      ...previous,
      settlements: result.settlements ?? previous.settlements,
      loans: previous.loans.map((loan) => ({
        ...loan,
        settledFromHarvest: offsets.get(loan.id) ?? loan.settledFromHarvest,
      })),
    }));
    setLastUpdated(Date.now());
  }

  async function refreshLoanDeductions() {
    const finishWrite = beginDataWrite();
    try {
      await refreshSettlementState();
    } catch {
      setToast("Saldo saprodi dan status panen belum bisa diperbarui.");
    } finally {
      finishWrite();
    }
  }

  async function saveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal || isSubmitting.current || locating || deleteBlock) return;
    const { kind: recordKind, id, mode } = modal;
    const deleting = mode === "delete";
    const name = draft.name.trim();
    const village = draft.village.trim();
    const district = draft.district.trim();
    const area = Number(draft.area.trim().replace(",", "."));
    const latitude = readCoordinate(draft.latitude);
    const longitude = readCoordinate(draft.longitude);

    if (!deleting && (!name || !village || !district)) {
      setFormError("Isi nama, desa, dan kecamatan.");
      return;
    }
    if (!deleting && recordKind === "plots" && (!draft.farmerId || !Number.isFinite(area) || area <= 0)) {
      setFormError("Pilih petani pengelola dan masukkan luas lahan lebih dari 0 ha.");
      return;
    }
    if (!deleting && recordKind === "plots" && (latitude !== null || longitude !== null)) {
      if (latitude === null || longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude)
        || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        setFormError("Isi lintang (−90 sampai 90) dan bujur (−180 sampai 180), atau kosongkan keduanya.");
        return;
      }
    }
    const payload = {
      name,
      village,
      district,
      status: draft.status,
      notes: draft.notes.trim(),
      ...(recordKind === "farmers"
        ? { phone: draft.phone.trim(), address: draft.address.trim() }
        : { farmerId: draft.farmerId, ownerId: draft.ownerId || null, area, latitude, longitude }),
    };
    let intake: FormData | undefined;
    if (!deleting && recordKind === "plots" && (!id || addObservation)) {
      const fields = new FormData(event.currentTarget);
      if (!observationDate || !observationCondition) {
        setFormError("Isi tanggal pengamatan dan pilih kondisi lahan.");
        return;
      }
      if (observationPhoto && (!PHOTO_TYPES.includes(observationPhoto.type) || observationPhoto.size === 0 || observationPhoto.size > MAX_PHOTO_SIZE)) {
        setFormError("Pilih foto JPG, PNG, atau WebP dengan ukuran maksimal 5 MB.");
        return;
      }
      intake = new FormData();
      intake.set("inspection", JSON.stringify({
        date: observationDate,
        condition: observationCondition,
        finding: observationFinding,
        notes: String(fields.get("inspectionNotes") ?? "").trim(),
      }));
      if (observationPhoto) intake.set("photo", observationPhoto);
    }
    if (!deleting && recordKind === "plots" && plantingDraft && (plantingDates.startDate || plantingDates.expectedHarvestDate)) {
      const startDate = plantingDates.startDate || editableSeason?.startDate || "";
      const expectedHarvestDate = plantingDates.expectedHarvestDate || editableSeason?.expectedHarvestDate || "";
      if (!startDate) {
        setFormError("Isi tanggal tanam untuk mencatat perkiraan panen.");
        return;
      }
      if (expectedHarvestDate && expectedHarvestDate < startDate) {
        setFormError("Perkiraan panen harus sama dengan atau setelah tanggal tanam.");
        return;
      }
      if (!editableSeason || startDate !== editableSeason.startDate || expectedHarvestDate !== editableSeason.expectedHarvestDate) {
        intake ??= new FormData();
        intake.set("season", JSON.stringify({ id: editableSeason?.id, startDate, expectedHarvestDate }));
      }
    }
    if (intake) intake.set("plot", JSON.stringify(payload));
    const url = "/api/" + recordKind + (id ? "/" + encodeURIComponent(id) : "");
    const finishWrite = beginDataWrite();
    isSubmitting.current = true;
    setSaving(true);
    setFormError("");

    try {
      const method = deleting ? "DELETE" : id ? "PATCH" : "POST";
      let saved: Farmer | Plot | undefined;
      if (intake) {
        const { plot, inspection, season } = await fetchJson<PlotIntake>(url, { method, body: intake });
        saved = plot;
        setMonitoring((previous) => ({
          ...previous,
          inspections: inspection ? [inspection, ...previous.inspections.filter((record) => record.id !== inspection.id)] : previous.inspections,
          seasons: season ? [season, ...previous.seasons.filter((record) => record.id !== season.id)] : previous.seasons,
        }));
      } else if (deleting) {
        await fetchJson(url, { method });
      } else {
        saved = await fetchJson<Farmer | Plot>(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }

      function updateRecords<T extends Farmer | Plot>(records: T[]) {
        if (deleting) return records.filter((record) => record.id !== id);
        const record = saved as T;
        return id
          ? records.map((item) => item.id === id ? record : item)
          : [record, ...records];
      }

      setRegistry((previous) => recordKind === "farmers"
        ? { ...previous, farmers: updateRecords(previous.farmers) }
        : { ...previous, plots: updateRecords(previous.plots) });
      setLastUpdated(Date.now());
      setToast(deleting ? "Data berhasil dihapus." : "Data berhasil disimpan.");
      setModal(null);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Perubahan belum berhasil disimpan.");
    } finally {
      finishWrite();
      isSubmitting.current = false;
      setSaving(false);
    }
  }

  function tableContent() {
    if (loading) return <div className="loading-state" role="status">Memuat data budidaya…</div>;
    if (loadError) {
      return (
        <div className="empty-state" role="alert">
          <div className="empty-icon"><Icon name="warning" /></div>
          <h3>Data belum bisa dimuat</h3>
          <p>{loadError}</p>
          <button className="button button-secondary" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
            Coba lagi
          </button>
        </div>
      );
    }
    if (!visibleRecords.length) {
      return (
        <EmptyState
          kind={kind}
          filtered={view !== "ringkasan" && filtersActive}
          onAdd={() => openModal("edit", kind)}
          onClear={resetFilters}
        />
      );
    }
    return (
      <RecordTable
        kind={kind}
        records={visibleRecords}
        farmers={farmers}
        plotCounts={plotCounts}
        monitoring={monitoringLoading || monitoringError ? undefined : monitoring}
        today={today}
        onDetail={(recordKind, id) => openModal("detail", recordKind, id)}
        onEdit={(recordKind, id) => openModal("edit", recordKind, id)}
      />
    );
  }

  const districtOptions = [...new Set(registry[kind].map((record) => textKey(record.district)))];
  const modalTitle = !modal
    ? ""
    : modal.mode === "delete"
      ? "Hapus " + RECORD_NAMES[modal.kind] + "?"
      : modal.mode === "detail"
        ? selectedRecord?.name ?? "Detail " + RECORD_NAMES[modal.kind]
        : (modal.id ? "Edit " : "Tambah ") + RECORD_NAMES[modal.kind];
  const canAdd = !loading && !loadError;
  const plotNeedsFarmer = modal?.mode === "edit" && modal.kind === "plots" && !registry.farmers.length;
  const plantingAvailable = !modal?.id || (!monitoringLoading && !monitoringError);
  const showObservation = modal?.kind === "plots" && (!modal.id || addObservation);
  const newPlantingDate = plantingDraft?.startDate && plantingDraft.startDate !== editableSeason?.startDate
    ? plantingDraft.startDate : "";
  let observationSeason: Pick<Season, "startDate" | "stage"> | undefined;
  if (showObservation) {
    observationSeason = newPlantingDate
      ? { startDate: newPlantingDate, stage: editableSeason?.stage ?? (newPlantingDate > today ? "persiapan" : "tanam") }
      : seasonForObservation(monitoring.seasons, modal?.id ?? "", observationDate);
  }
  const usesMonitoring = view !== "peta";
  const operationLoading = loading || (usesMonitoring && monitoringLoading);
  const operationError = loadError || (usesMonitoring ? monitoringError : "");

  function retryOperation() {
    if (loadError) setLoadAttempt((attempt) => attempt + 1);
    if (usesMonitoring && monitoringError) setMonitoringAttempt((attempt) => attempt + 1);
  }

  return (
    <div className="app-shell">
      {mobileMenu && <button className="sidebar-scrim" type="button" aria-label="Tutup menu" onClick={() => setMobileMenu(false)} />}
      <aside className={"sidebar" + (mobileMenu ? " is-open" : "")} id="sidebar">
        <div className="brand">
          <span className="brand-icon"><Icon name="sprout" /></span>
          <div>
            <div className="brand-name">Sirtanio</div>
            <div className="brand-subtitle">Integrated Farming System</div>
          </div>
        </div>
        <nav className="nav" aria-label="Navigasi utama">
          <p className="nav-label">Budidaya</p>
          {(Object.entries(VIEWS) as [View, typeof VIEWS[View]][]).map(([key, item]) => (
            <button
              className={"nav-button" + (view === key ? " is-active" : "")}
              type="button"
              aria-current={view === key ? "page" : undefined}
              aria-label={key === "kalender" && reminderCount ? `${item.label}, ${formatNumber(reminderCount)} pengingat panen` : undefined}
              key={key}
              onClick={() => navigate(key)}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {key === "kalender" && reminderCount > 0 && <span className="sidebar-reminder" aria-hidden="true">{formatNumber(reminderCount)}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <span className="footer-icon"><Icon name="building" /></span>
          <div className="footer-text">
            <strong>Divisi Budidaya</strong>
            <small>Sirtanio Organik Indonesia</small>
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-breadcrumb">
            <button
              className="mobile-menu"
              type="button"
              aria-label={mobileMenu ? "Tutup menu" : "Buka menu"}
              aria-controls="sidebar"
              aria-expanded={mobileMenu}
              onClick={() => setMobileMenu((open) => !open)}
            >
              <Icon name={mobileMenu ? "close" : "menu"} />
            </button>
            <span>Budidaya</span>
            <span aria-hidden="true">/</span>
            <strong>{VIEWS[view].label}</strong>
          </div>
          <div className="topbar-right">
            <span className="topbar-avatar"><Icon name="user" /></span>
            <div className="topbar-identity">
              <strong>{getSession()?.user.nama ?? "Tim Budidaya"}</strong>
              <small>Ruang kerja</small>
            </div>
            <button
              className="topbar-logout"
              type="button"
              onClick={() => { clearSession(); window.location.reload(); }}
            >
              Keluar
            </button>
          </div>
        </header>

        <main className="main-content">
          {view === "ringkasan" ? (
            <>
              <section className="hero" aria-labelledby="hero-title">
                <div className="hero-content">
                  <span className="hero-label"><Icon name="leaf" /> Divisi Budidaya</span>
                  <h1 className="hero-title" id="hero-title">Kelola budidaya,<br />mulai dari lahan.</h1>
                  <p className="hero-description">
                    Pantau data petani, kondisi petak, dan jadwal panen Sirtanio.
                  </p>
                  <div className="hero-actions">
                    <button className="button button-primary" type="button" disabled={!canAdd} onClick={() => openModal("edit", "farmers")}>
                      <Icon name="plus" /> Tambah petani
                    </button>
                    <button className="button button-secondary" type="button" disabled={!canAdd} onClick={() => openModal("edit", "plots")}>
                      <Icon name="plus" /> Tambah lahan
                    </button>
                  </div>
                </div>
              </section>

              <section className="stat-grid" aria-label="Ringkasan data budidaya">
                {stats.map((stat) => (
                  <article className="stat-card" key={stat.label}>
                    <div className={"stat-icon tone-" + stat.tone}><Icon name={stat.icon} /></div>
                    <div className="stat-label">{stat.label}</div>
                    <div className="stat-value">
                      {canAdd ? stat.value : "—"}
                      {"unit" in stat && <small>{stat.unit}</small>}
                    </div>
                    <div className="stat-detail">{canAdd ? stat.detail : "Menunggu data"}</div>
                  </article>
                ))}
              </section>

              {reminderCount > 0 && (
                <section className="overview-reminder" aria-label="Pengingat panen">
                  <div>
                    <Icon name="bell" />
                    <span><strong>{formatNumber(reminderCount)} pengingat panen.</strong> Periksa jadwal terdekat dan yang sudah lewat.</span>
                  </div>
                  <button className="button button-secondary" type="button" onClick={() => navigate("kalender")}>Lihat kalender</button>
                </section>
              )}

              <div className="overview-grid">
                <section className="data-panel" aria-labelledby="recent-title">
                  <div className="panel-heading">
                    <div>
                      <h2 id="recent-title">Data terbaru</h2>
                      <p>Petani dan lahan yang terakhir didaftarkan.</p>
                    </div>
                    <button className="button button-secondary" type="button" onClick={() => navigate(RECORD_NAMES[kind])}>
                      Lihat semua
                    </button>
                  </div>
                  <div className="panel-tabs" role="group" aria-label="Jenis data terbaru">
                    <button className={"panel-tab" + (kind === "farmers" ? " is-active" : "")} type="button" aria-pressed={kind === "farmers"} onClick={() => setOverviewTab("farmers")}>
                      Petani mitra
                    </button>
                    <button className={"panel-tab" + (kind === "plots" ? " is-active" : "")} type="button" aria-pressed={kind === "plots"} onClick={() => setOverviewTab("plots")}>
                      Data lahan
                    </button>
                  </div>
                  {tableContent()}
                </section>
                <section className="coverage-panel" aria-labelledby="coverage-title">
                  <div className="panel-heading">
                    <div>
                      <h2 id="coverage-title">Wilayah budidaya</h2>
                      <p>Luas lahan per kecamatan.</p>
                    </div>
                    <span className="stat-icon tone-green"><Icon name="pin" /></span>
                  </div>
                  {visibleDistricts.length ? (
                    <div className="coverage-list">
                      {visibleDistricts.map((district) => (
                        <div className="coverage-row" key={textKey(district.name)}>
                          <span className="coverage-name">{district.name}</span>
                          <span className="coverage-value">{formatNumber(district.area)} ha</span>
                          <div className="coverage-track" aria-hidden="true">
                            <div className="coverage-bar" style={{ width: (maxDistrictArea ? district.area / maxDistrictArea * 100 : 0) + "%" }} />
                          </div>
                        </div>
                      ))}
                      {plotDistricts.length > visibleDistricts.length && <p className="coverage-more">{formatNumber(plotDistricts.length - visibleDistricts.length)} kecamatan lain</p>}
                    </div>
                  ) : (
                    <div className="coverage-empty">
                      <span className="empty-icon"><Icon name="pin" /></span>
                      <p>{loading ? "Memuat wilayah…" : loadError ? "Wilayah belum bisa dimuat." : "Wilayah tampil setelah petak lahan ditambahkan."}</p>
                    </div>
                  )}
                </section>
              </div>
            </>
          ) : view === "petani" || view === "lahan" ? (
            <>
              <div className="page-heading">
                <div>
                  <h1>{VIEWS[view].label}</h1>
                  <p>
                    {kind === "farmers"
                      ? "Kelola profil petani mitra dan petak yang dimiliki atau dikelola."
                      : "Catat titik lokasi, luas, pemilik, dan pengelola setiap petak."}
                  </p>
                </div>
                <button className="button button-primary" type="button" disabled={!canAdd} onClick={() => openModal("edit", kind)}>
                  <Icon name="plus" /> Tambah {RECORD_NAMES[kind]}
                </button>
              </div>
              <section className="data-panel" aria-label={"Daftar " + RECORD_NAMES[kind]}>
                <div className="filters">
                  <label className="search-input">
                    <Icon name="search" />
                    <input
                      type="search"
                      aria-label={"Cari " + RECORD_NAMES[kind]}
                      placeholder="Cari nama, kode, atau lokasi"
                      value={query}
                      onChange={(event) => { setQuery(event.target.value); setPage(1); }}
                    />
                  </label>
                  <label className="filter-select">
                    <select aria-label={kind === "plots" ? "Filter sertifikasi" : "Filter status"} value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}>
                      <option value="">{kind === "plots" ? "Semua sertifikasi" : "Semua status"}</option>
                      {STATUS_OPTIONS[kind].map((status) => <option value={status} key={status}>{STATUS_LABELS[status]}</option>)}
                    </select>
                    <Icon name="chevron" />
                  </label>
                  <label className="filter-select">
                    <select aria-label="Filter kecamatan" value={districtFilter} onChange={(event) => { setDistrictFilter(event.target.value); setPage(1); }}>
                      <option value="">Semua kecamatan</option>
                      {districts.filter((district) => districtOptions.includes(textKey(district.name))).map((district) =>
                        <option value={textKey(district.name)} key={textKey(district.name)}>{district.name}</option>,
                      )}
                    </select>
                    <Icon name="chevron" />
                  </label>
                </div>
                {tableContent()}
                {visibleRecords.length > 0 && (
                  <div className="table-footer">
                    <span>
                      {formatNumber(pageStart + 1)}–{formatNumber(pageStart + visibleRecords.length)} dari {formatNumber(filteredRecords.length)} data
                    </span>
                    {totalPages > 1 && (
                      <div className="pagination">
                        <button className="button button-secondary" type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>
                          Sebelumnya
                        </button>
                        <button className="button button-secondary" type="button" disabled={currentPage === totalPages} onClick={() => setPage(currentPage + 1)}>
                          Berikutnya
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </>
          ) : operationLoading || operationError ? (
            <>
              <div className="page-heading"><h1>{VIEWS[view].label}</h1></div>
              <section className="data-panel monitoring-message">
                {operationError ? (
                  <div className="empty-state" role="alert">
                    <div className="empty-icon"><Icon name="warning" /></div>
                    <h3>Data belum bisa dimuat</h3>
                    <p>{operationError}</p>
                    <button className="button button-secondary" type="button" onClick={retryOperation}>Coba lagi</button>
                  </div>
                ) : <div className="loading-state" role="status">Memuat data budidaya…</div>}
              </section>
            </>
          ) : view === "monitoring" ? (
            <CultivationOverview
              registry={registry}
              monitoring={monitoring}
              lastUpdated={lastUpdated}
              onOpenPlot={(id) => openModal("detail", "plots", id)}
              onNavigate={navigate}
            />
          ) : view === "saprodi" || view === "panen" ? (
            <FinanceOperations
              key={view}
              view={view}
              registry={registry}
              monitoring={monitoring}
              onSave={saveMonitoring}
              onDelete={deleteMonitoring}
              onPaymentsChanged={refreshLoanDeductions}
              onOpenPlots={() => navigate("lahan")}
            />
          ) : (
            <FieldOperations
              key={view}
              view={view}
              registry={registry}
              monitoring={monitoring}
              onSave={saveMonitoring}
              onDelete={deleteMonitoring}
              onOpenPlots={() => navigate("lahan")}
              onEditPlot={(id: string) => openModal("edit", "plots", id)}
            />
          )}
        </main>
      </div>

      <dialog
        className="dialog-backdrop"
        aria-labelledby="modal-title"
        ref={dialogRef}
        onCancel={(event) => { event.preventDefault(); closeModal(); }}
        onClick={(event) => { if (event.target === event.currentTarget) closeModal(); }}
      >
        {modal && (
          <div className="dialog-card">
            <div className="dialog-heading">
              <div>
                <h2 id="modal-title">{modalTitle}</h2>
                {modal.mode === "detail" && <p>{selectedRecord?.code}</p>}
              </div>
              <button className="action-button" type="button" aria-label="Tutup" onClick={closeModal} disabled={saving}>
                <Icon name="close" />
              </button>
            </div>

            {modal.mode === "edit" && (
              <form key={`${modal.kind}-${modal.id ?? "new"}`} onSubmit={saveRecord}>
                {plotNeedsFarmer ? (
                  <div className="notice">
                    Setiap petak perlu dihubungkan dengan petani pengelola. Tambahkan petani terlebih dahulu.
                  </div>
                ) : (
                  <div className="form-grid">
                    <label className="field field-wide">
                      {modal.kind === "farmers" ? "Nama petani" : "Nama petak"}
                      <input autoFocus name="name" required maxLength={120} value={draft.name} onChange={(event) => updateDraft("name", event.target.value)} />
                    </label>
                    {modal.kind === "plots" && (
                      <>
                        <label className="field">
                          Petani pengelola
                          <select required name="farmerId" value={draft.farmerId} onChange={(event) => updateDraft("farmerId", event.target.value)}>
                            <option value="">Pilih petani</option>
                            {registry.farmers.map((farmer) => <option value={farmer.id} key={farmer.id}>{farmer.name} · {farmer.code}</option>)}
                          </select>
                        </label>
                        <label className="field">
                          Pemilik lahan (opsional)
                          <select name="ownerId" value={draft.ownerId} onChange={(event) => updateDraft("ownerId", event.target.value)}>
                            <option value="">Belum dicatat</option>
                            {registry.farmers.map((farmer) => <option value={farmer.id} key={farmer.id}>{farmer.name} · {farmer.code}</option>)}
                          </select>
                        </label>
                      </>
                    )}
                    <label className="field">
                      Desa
                      <input name="village" required maxLength={100} value={draft.village} onChange={(event) => updateDraft("village", event.target.value)} />
                    </label>
                    <label className="field">
                      Kecamatan
                      <input name="district" required maxLength={100} value={draft.district} onChange={(event) => updateDraft("district", event.target.value)} />
                    </label>
                    {modal.kind === "farmers" ? (
                      <label className="field">
                        Nomor telepon (opsional)
                        <input name="phone" type="tel" maxLength={40} value={draft.phone} onChange={(event) => updateDraft("phone", event.target.value)} />
                      </label>
                    ) : (
                      <label className="field">
                        Luas petak (ha)
                        <input name="area" inputMode="decimal" required maxLength={24} placeholder="Contoh 0,75" value={draft.area} onChange={(event) => updateDraft("area", event.target.value)} />
                      </label>
                    )}
                    <label className="field">
                      {modal.kind === "plots" ? "Sertifikasi" : "Status"}
                      <select name="status" value={draft.status} onChange={(event) => updateDraft("status", event.target.value as Draft["status"])}>
                        {STATUS_OPTIONS[modal.kind].map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
                      </select>
                    </label>
                    {modal.kind === "farmers" ? (
                      <label className="field field-wide">
                        Alamat lengkap (opsional)
                        <textarea name="address" rows={2} maxLength={300} value={draft.address} onChange={(event) => updateDraft("address", event.target.value)} />
                      </label>
                    ) : (
                      <>
                        <label className="field">
                          Lintang (opsional)
                          <input name="latitude" autoComplete="off" maxLength={24} placeholder="Contoh -8,2186" value={draft.latitude} onChange={(event) => updateCoordinate("latitude", event.target.value)} />
                        </label>
                        <label className="field">
                          Bujur (opsional)
                          <input name="longitude" autoComplete="off" maxLength={24} placeholder="Contoh 114,3667" value={draft.longitude} onChange={(event) => updateCoordinate("longitude", event.target.value)} />
                        </label>
                        <div className="coordinate-actions field-wide">
                          <button className="button button-secondary" type="button" disabled={locating || saving} onClick={captureLocation}>
                            <Icon name="pin" /> Gunakan lokasi perangkat
                          </button>
                          <p className="field-help" role="status">{locationMessage || "Gunakan saat berada di petak, atau isi kedua koordinat secara manual."}</p>
                        </div>
                      </>
                    )}
                    <label className="field field-wide">
                      {modal.kind === "plots" ? "Catatan petak (opsional)" : "Catatan (opsional)"}
                      <textarea name="notes" rows={3} maxLength={1000} value={draft.notes} onChange={(event) => updateDraft("notes", event.target.value)} />
                    </label>
                    {modal.kind === "plots" && (
                      <section className="operation-section field-wide" aria-labelledby="plot-planting-title">
                        <h3 id="plot-planting-title">Jadwal tanam dan panen</h3>
                        {!plantingAvailable && (
                          <>
                            <p role="status">{monitoringError ? "Jadwal tanam belum bisa dimuat." : "Memuat jadwal tanam…"}</p>
                            {monitoringError && (
                              <button className="button button-secondary" type="button" onClick={() => setMonitoringAttempt((attempt) => attempt + 1)}>Coba lagi</button>
                            )}
                          </>
                        )}
                        {plantingAvailable && selectedSeason && !editableSeason && (
                          <>
                            <p>Musim tanam terakhir sudah selesai.</p>
                            <button className="button button-secondary" type="button" aria-expanded={addSeason}
                              aria-controls={addSeason ? "plot-planting-fields" : undefined} disabled={saving}
                              onClick={() => { setPlantingDraft(null); setAddSeason(!addSeason); setFormError(""); }}>
                              <Icon name={addSeason ? "close" : "plus"} />
                              {addSeason ? "Batalkan musim baru" : "Mulai musim tanam baru"}
                            </button>
                          </>
                        )}
                        {plantingAvailable && (!selectedSeason || editableSeason || addSeason) && (
                          <>
                            <p>
                              Umur tanaman dihitung dari tanggal tanam. Jadwal tersimpan di Kalender Panen.
                              {editableSeason && " Tanggal yang dikosongkan tetap memakai nilai tersimpan."}
                            </p>
                            <div className="form-grid" id="plot-planting-fields">
                              <label className="field">
                                Tanggal tanam{editableSeason ? "" : " (opsional)"}
                                <input name="plantingDate" type="date" value={plantingDates.startDate}
                                  onChange={(event) => updatePlantingDate("startDate", event.target.value)} />
                              </label>
                              <label className="field">
                                Perkiraan panen (opsional)
                                <input name="plantingHarvestDate" type="date" min={plantingDates.startDate || editableSeason?.startDate || undefined}
                                  value={plantingDates.expectedHarvestDate} onChange={(event) => updatePlantingDate("expectedHarvestDate", event.target.value)} />
                              </label>
                            </div>
                          </>
                        )}
                      </section>
                    )}
                    {modal.kind === "plots" && modal.id && (
                      <div className="field-wide">
                        <button
                          className="button button-secondary"
                          type="button"
                          aria-expanded={addObservation}
                          aria-controls={addObservation ? "plot-observation-fields" : undefined}
                          onClick={() => { setAddObservation(!addObservation); resetObservation(); setFormError(""); }}
                          disabled={saving}
                        >
                          <Icon name={addObservation ? "close" : "plus"} />
                          {addObservation ? "Batalkan pengamatan baru" : "Tambah pengamatan baru (opsional)"}
                        </button>
                      </div>
                    )}
                    {showObservation && (
                      <section id="plot-observation-fields" className="operation-section field-wide" aria-labelledby="plot-observation-title">
                        <h3 id="plot-observation-title">{modal.id ? "Pengamatan baru" : "Pengamatan awal"}</h3>
                        <div className="form-grid">
                          <label className="field">
                            Tanggal pengamatan
                            <input name="inspectionDate" type="date" value={observationDate} required
                              onChange={(event) => setObservationDate(event.target.value)} />
                          </label>
                          <label className="field">
                            Kondisi lahan
                            <select name="inspectionCondition" value={observationCondition} required
                              onChange={(event) => setObservationCondition(event.target.value as Inspection["condition"] | "")}>
                              <option value="">Pilih kondisi</option>
                              {Object.entries(INSPECTION_CONDITIONS).map(([condition, label]) => <option key={condition} value={condition}>{label}</option>)}
                            </select>
                          </label>
                          <label className="field field-wide">
                            Temuan utama
                            <select name="inspectionFinding" value={observationFinding}
                              onChange={(event) => setObservationFinding(event.target.value as InspectionFinding)}>
                              {Object.entries(FINDING_LABELS).map(([finding, label]) => <option key={finding} value={finding}>{label}</option>)}
                            </select>
                          </label>
                          <label className="field field-wide">
                            Catatan pengamatan (opsional)
                            <textarea name="inspectionNotes" rows={2} maxLength={2000} />
                          </label>
                          <div className="field field-wide">
                            <label htmlFor="plot-observation-photo">Foto kondisi (opsional)</label>
                            <input id="plot-observation-photo" ref={photoInput} type="file" accept={PHOTO_TYPES.join(",")} aria-describedby="plot-observation-photo-help"
                              onChange={(event) => { setObservationPhoto(event.target.files?.[0] ?? null); setFormError(""); }} />
                            <small id="plot-observation-photo-help">JPG, PNG, atau WebP · maksimal 5 MB</small>
                            {observationPhoto && (
                              <div>
                                <button className="button button-secondary" type="button" disabled={saving} onClick={() => {
                                  if (photoInput.current) photoInput.current.value = "";
                                  setObservationPhoto(null);
                                  setFormError("");
                                }}>Hapus foto</button>
                              </div>
                            )}
                          </div>
                        </div>
                        {observationDate && observationCondition && (
                          <ObservationRecommendations date={observationDate} season={observationSeason} condition={observationCondition} finding={observationFinding} />
                        )}
                      </section>
                    )}
                  </div>
                )}
                {formError && <p className="notice notice-error" role="alert">{formError}</p>}
                <div className="dialog-actions">
                  <button className="button button-secondary" type="button" onClick={closeModal} disabled={saving}>Batal</button>
                  {plotNeedsFarmer ? (
                    <button className="button button-primary" type="button" onClick={() => openModal("edit", "farmers")}>Tambah petani</button>
                  ) : (
                    <button className="button button-primary" type="submit" disabled={saving || locating}>{saving ? "Menyimpan…" : "Simpan data"}</button>
                  )}
                </div>
              </form>
            )}

            {modal.mode === "detail" && selectedRecord && (
              <div className="dialog-detail">
                <dl className="detail-grid">
                  <DetailItem label="Desa">{selectedRecord.village}</DetailItem>
                  <DetailItem label="Kecamatan">{selectedRecord.district}</DetailItem>
                  {"area" in selectedRecord ? (
                    <>
                      <DetailItem label="Luas petak">{formatNumber(selectedRecord.area)} ha</DetailItem>
                      <DetailItem label="Petani pengelola">
                        <button className="record-link" type="button" onClick={() => openModal("detail", "farmers", selectedRecord.farmerId)}>
                          {farmers.get(selectedRecord.farmerId)?.name ?? "—"}
                        </button>
                      </DetailItem>
                      <DetailItem label="Pemilik lahan">
                        {selectedRecord.ownerId ? (
                          <button className="record-link" type="button" onClick={() => openModal("detail", "farmers", selectedRecord.ownerId ?? undefined)}>
                            {farmers.get(selectedRecord.ownerId)?.name ?? "—"}
                          </button>
                        ) : "Belum dicatat"}
                      </DetailItem>
                      <DetailItem label="Titik lokasi">
                        {selectedRecord.latitude != null && selectedRecord.longitude != null ? (
                          <>
                            <span>{selectedRecord.latitude}, {selectedRecord.longitude}</span>
                            <a className="detail-map-link" href={mapUrl(selectedRecord.latitude, selectedRecord.longitude)} target="_blank" rel="noopener noreferrer">
                              <Icon name="pin" /> Buka di Google Maps
                            </a>
                          </>
                        ) : "Belum ditandai"}
                      </DetailItem>
                    </>
                  ) : (
                    <>
                      <DetailItem label="Nomor telepon">{selectedRecord.phone || "—"}</DetailItem>
                      <DetailItem label="Alamat lengkap">{selectedRecord.address || "—"}</DetailItem>
                    </>
                  )}
                  <DetailItem label={"area" in selectedRecord ? "Sertifikasi" : "Status"}><Status value={selectedRecord.status} /></DetailItem>
                  {"area" in selectedRecord && (
                    <>
                      <DetailItem label="Umur tanaman">{selectedPlotProgress ? plantingAge(selectedSeason, today) : "Belum tersedia"}</DetailItem>
                      <DetailItem label="Tanggal tanam">{selectedPlotProgress ? formatDate(selectedSeason?.startDate) : "Belum tersedia"}</DetailItem>
                      <DetailItem label="Perkiraan panen">
                        {selectedPlotProgress ? formatDate(selectedSeason?.expectedHarvestDate) : "Belum tersedia"}
                        {selectedSeason && (
                          <button className="record-link detail-map-link" type="button" onClick={() => { closeModal(); navigate("kalender"); }}>
                            Buka Kalender Panen
                          </button>
                        )}
                      </DetailItem>
                      <DetailItem label="Progres budidaya">
                        <PlotProgressBadge progress={selectedPlotProgress} />
                      </DetailItem>
                    </>
                  )}
                  {selectedRecord.notes && <DetailItem label="Catatan">{selectedRecord.notes}</DetailItem>}
                </dl>
                {modal.kind === "farmers" && (
                  <div className="linked-records">
                    <h3>Petak terkait ({formatNumber(linkedPlots.length)})</h3>
                    {linkedPlots.length ? (
                      <ul>
                        {linkedPlots.map((plot) => (
                          <li key={plot.id}>
                            <button className="record-link" type="button" onClick={() => openModal("detail", "plots", plot.id)}>{plot.name}</button>
                            <small>
                              {plot.ownerId === selectedRecord.id && (plot.farmerId === selectedRecord.id ? "Pemilik dan pengelola · " : "Pemilik · ")}
                              {plot.ownerId !== selectedRecord.id && "Pengelola · "}
                              {formatNumber(plot.area)} ha
                            </small>
                          </li>
                        ))}
                      </ul>
                    ) : <p>Belum ada petak yang terhubung.</p>}
                  </div>
                )}
                {"phone" in selectedRecord && (
                  <FarmerHistory key={selectedRecord.id} farmer={selectedRecord} registry={registry} monitoring={monitoring} onOpenPlot={(id) => openModal("detail", "plots", id)} />
                )}
                <div className="dialog-actions">
                  <button className="button danger-button" type="button" onClick={() => openModal("delete", modal.kind, selectedRecord.id)}>
                    <Icon name="trash" /> Hapus
                  </button>
                  <button className="button button-primary" type="button" onClick={() => openModal("edit", modal.kind, selectedRecord.id)}>Edit data</button>
                </div>
              </div>
            )}

            {modal.mode === "delete" && (
              <form onSubmit={saveRecord}>
                <div className="delete-panel">
                  <p>Data <strong>{selectedRecord?.name}</strong> akan dihapus permanen.</p>
                  {deleteBlock && <p>{deleteBlock}</p>}
                </div>
                {formError && <p className="notice notice-error" role="alert">{formError}</p>}
                <div className="dialog-actions">
                  <button className="button button-secondary" type="button" onClick={() => openModal("detail", modal.kind, modal.id)} disabled={saving}>Batal</button>
                  <button className="button danger-button" type="submit" disabled={saving || Boolean(deleteBlock)}>
                    {saving ? "Menghapus…" : "Hapus data"}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </dialog>
      <div className="toast-region" aria-live="polite">
        {toast && <div className="toast"><Icon name="check" /> {toast}</div>}
      </div>
    </div>
  );
}
