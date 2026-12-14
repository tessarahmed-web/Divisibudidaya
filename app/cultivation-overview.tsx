import { money } from "./gas-api";
import { useEffect, useRef, useState } from "react";
import { harvestForecast, latestInspections, plotProgress } from "./farm-monitoring-data";
import { calculateRefaction } from "./harvest-refaction";
import { CultivationReportControl } from "./cultivation-report-control";
import { jakartaToday, relativeDays, STAGE_LABELS } from "./operations-types";
import type { Inspection, Monitoring, Plot, Registry } from "./operations-types";

type OverviewProps = {
  registry: Registry;
  monitoring: Monitoring;
  onOpenPlot: (id: string) => void;
  onNavigate: (view: "lahan" | "kalender" | "kondisi" | "panen" | "saprodi") => void;
  lastUpdated?: number | string | null;
};
type ForecastRow = ReturnType<typeof harvestForecast>[number];
type ForecastFilter = "semua" | "7" | "30" | "terlambat" | "tanpa-jadwal";
type ProgressStatus = ReturnType<typeof plotProgress>["status"];
type ProgressFilter = "" | ProgressStatus;
type PhotoDetail = { url: string; title: string; date: string };

const NUMBER = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const DATE = new Intl.DateTimeFormat("id-ID", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta",
});
const SYNC_TIME = new Intl.DateTimeFormat("id-ID", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  timeZone: "Asia/Jakarta", hourCycle: "h23",
});
const FORECAST_FILTERS: { id: ForecastFilter; name: string }[] = [
  { id: "semua", name: "Semua" },
  { id: "7", name: "7 hari" },
  { id: "30", name: "30 hari" },
  { id: "terlambat", name: "Lewat jadwal" },
  { id: "tanpa-jadwal", name: "Tanpa jadwal" },
];
const PLOT_STATUSES: { id: ProgressStatus; label: string; tone: string }[] = [
  { id: "on-progress", label: "Sedang berjalan", tone: "working" },
  { id: "selesai", label: "Selesai", tone: "done" },
  { id: "belum-dimulai", label: "Belum dimulai", tone: "idle" },
];
const CONDITIONS = {
  baik: { label: "Baik", tone: "ok" },
  "perlu-perhatian": { label: "Perlu perhatian", tone: "pending" },
  kritis: { label: "Kritis", tone: "critical" },
} as const;
const FORECAST_PAGE_SIZE = 6;
const PLOT_PAGE_SIZE = 6;

const ICONS = {
  calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 4h2m4 0h2m-8 3h2",
  field: "M3 16l9-9 9 9m-14 3 5-5 5 5M3 9l5-5m8 0 5 5",
  sack: "M9 7h6m-6 0L7 3h10l-2 4M9 7c-4 3-6 7-6 10 0 3 4 4 9 4s9-1 9-4c0-3-2-7-6-10m-6 8 2 2 4-4",
  clock: "M12 6v6l4 2m5-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  image: "M4 4h16v16H4zM4 17l5-5 4 4 3-3 4 4M15 9h.01",
  search: "M16 11a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-1 4 5 5",
  close: "m6 6 12 12M18 6 6 18",
  pin: "M19 10c0 4-7 10-7 10s-7-6-7-10a7 7 0 1 1 14 0Zm-5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  chevron: "m6 9 6 6 6-6",
} as const;

function OverviewIcon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function dateLabel(date: string) {
  if (!date) return "—";
  const parsed = new Date(date + "T00:00:00+07:00");
  return Number.isNaN(parsed.valueOf()) ? "—" : DATE.format(parsed);
}

function syncLabel(updated?: OverviewProps["lastUpdated"]) {
  if (updated == null) return "";
  const parsed = new Date(updated);
  return Number.isNaN(parsed.valueOf()) ? "" : SYNC_TIME.format(parsed) + " WIB";
}

function summarizeForecast(rows: ForecastRow[]) {
  const estimatedRows = rows.filter((row) => row.expectedKg !== null);
  return {
    plots: new Set(rows.map((row) => row.plot.id)).size,
    missing: rows.length - estimatedRows.length,
    weight: estimatedRows.length ? estimatedRows.reduce((sum, row) => sum + (row.expectedKg ?? 0), 0) : null,
  };
}

function forecastDescription(summary: ReturnType<typeof summarizeForecast>) {
  const plots = NUMBER.format(summary.plots) + " petak dijadwalkan";
  return summary.missing ? plots + " · " + NUMBER.format(summary.missing) + " tanpa estimasi" : plots;
}

function forecastIncludes(row: ForecastRow, filter: ForecastFilter, today: string) {
  if (filter === "semua") return true;
  if (filter === "tanpa-jadwal") return !row.date;
  if (!row.date) return false;
  const days = relativeDays(today, row.date);
  return filter === "terlambat" ? days < 0 : days >= 0 && days < Number(filter);
}

function scheduleBadge(date: string, today: string) {
  if (!date) return { label: "Tanpa jadwal", tone: "muted" };
  const days = relativeDays(today, date);
  if (days < 0) return { label: "Lewat " + NUMBER.format(-days) + " hari", tone: "critical" };
  if (days === 0) return { label: "Hari ini", tone: "pending" };
  if (days === 1) return { label: "Besok", tone: "pending" };
  return { label: NUMBER.format(days) + " hari lagi", tone: "ok" };
}

function OverviewMetric({ label, weight, detail, icon, tone, onClick }: {
  label: string; weight: number | null; detail: string; icon: keyof typeof ICONS;
  tone: string; onClick: () => void;
}) {
  return (
    <button type="button" className={"farm-overview-metric farm-overview-metric--" + tone} onClick={onClick}>
      <span className="farm-overview-metric-icon"><OverviewIcon name={icon} /></span>
      <span className="farm-overview-metric-label">{label}</span>
      <span className="farm-overview-metric-value">
        {weight === null ? "—" : NUMBER.format(weight)}
        {weight !== null && <small>kg</small>}
      </span>
      <span className="farm-overview-metric-detail">{detail}</span>
    </button>
  );
}

function PlotPhoto({ plot, inspection, onPhoto }: {
  plot: Plot; inspection?: Inspection; onPhoto: (photo: PhotoDetail) => void;
}) {
  const [failedPhoto, setFailedPhoto] = useState("");
  if (inspection?.photoUrl && failedPhoto !== inspection.photoUrl) {
    return (
      <button
        className="farm-plot-image farm-plot-image-button" type="button" aria-label={"Lihat foto " + plot.name}
        onClick={() => onPhoto({ url: inspection.photoUrl, title: plot.name, date: inspection.date })}
      >
        <img
          src={inspection.photoUrl} alt={"Kondisi " + plot.name} loading="lazy"
          onError={() => setFailedPhoto(inspection.photoUrl)}
        />
        <span className="farm-plot-image-indicator"><OverviewIcon name="image" /></span>
      </button>
    );
  }
  return (
    <div className="farm-plot-image farm-plot-image-placeholder">
      <OverviewIcon name="image" />
      <small>{failedPhoto ? "Foto belum bisa dimuat" : "Belum ada foto"}</small>
    </div>
  );
}

function Pagination({ page, pages, total, pageSize, onChange }: {
  page: number; pages: number; total: number; pageSize: number; onChange: (page: number) => void;
}) {
  return (
    <div className="table-footer">
      <span>{NUMBER.format((page - 1) * pageSize + 1)}–{NUMBER.format(Math.min(page * pageSize, total))} dari {NUMBER.format(total)}</span>
      {pages > 1 && (
        <div className="pagination">
          <button className="button button-secondary" type="button" disabled={page <= 1} onClick={() => onChange(page - 1)}>Sebelumnya</button>
          <button className="button button-secondary" type="button" disabled={page >= pages} onClick={() => onChange(page + 1)}>Berikutnya</button>
        </div>
      )}
    </div>
  );
}

export function CultivationOverview({ registry, monitoring, onOpenPlot, onNavigate, lastUpdated }: OverviewProps) {
  const [forecastFilter, setForecastFilter] = useState<ForecastFilter>("semua");
  const [forecastPage, setForecastPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<ProgressFilter>("");
  const [plotQuery, setPlotQuery] = useState("");
  const [plotPage, setPlotPage] = useState(1);
  const [photo, setPhoto] = useState<PhotoDetail | null>(null);
  const forecastPanel = useRef<HTMLElement>(null);
  const plotsPanel = useRef<HTMLElement>(null);
  const photoDialog = useRef<HTMLDialogElement>(null);
  const today = jakartaToday();
  const synced = syncLabel(lastUpdated);
  const latestByPlot = latestInspections(monitoring);
  const farmers = new Map(registry.farmers.map((farmer) => [farmer.id, farmer]));
  const forecasts = harvestForecast(registry, monitoring, today);
  const week = summarizeForecast(forecasts.filter((row) => forecastIncludes(row, "7", today)));
  const month = summarizeForecast(forecasts.filter((row) => forecastIncludes(row, "30", today)));
  const overdue = forecasts.filter((row) => forecastIncludes(row, "terlambat", today)).length;
  const filteredForecasts = forecasts.filter((row) => forecastIncludes(row, forecastFilter, today));
  const forecastPages = Math.max(1, Math.ceil(filteredForecasts.length / FORECAST_PAGE_SIZE));
  const currentForecastPage = Math.min(forecastPage, forecastPages);
  const displayedForecasts = filteredForecasts.slice((currentForecastPage - 1) * FORECAST_PAGE_SIZE, currentForecastPage * FORECAST_PAGE_SIZE);
  const weighedHarvests = monitoring.harvests.filter((record) => record.actualKg !== null);
  const processedHarvests = weighedHarvests.flatMap((record) => {
    const refaction = calculateRefaction(record);
    return refaction ? [refaction.netKg] : [];
  });
  const incomplete = weighedHarvests.length - processedHarvests.length;
  const accumulatedStock = processedHarvests.length ? processedHarvests.reduce((sum, weight) => sum + weight, 0) : null;
  const stockDescription = !weighedHarvests.length
    ? "Belum ada hasil timbang"
    : incomplete
      ? NUMBER.format(processedHarvests.length) + " panen dihitung · " + NUMBER.format(incomplete) + " rafaksi belum lengkap"
      : "Akumulasi hasil timbang setelah rafaksi";
  const plotEntries = registry.plots.map((plot) => ({
    plot, progress: plotProgress(plot.id, monitoring), inspection: latestByPlot.get(plot.id),
  }));
  const searchTerm = plotQuery.trim().toLocaleLowerCase("id-ID");
  const filteredPlots = plotEntries.filter(({ plot, progress }) => {
    const fields = [plot.name, plot.code, plot.village, plot.district, farmers.get(plot.farmerId)?.name];
    return (!statusFilter || progress.status === statusFilter) && fields.join(" ").toLocaleLowerCase("id-ID").includes(searchTerm);
  });
  const plotPages = Math.max(1, Math.ceil(filteredPlots.length / PLOT_PAGE_SIZE));
  const currentPlotPage = Math.min(plotPage, plotPages);
  const displayedPlots = filteredPlots.slice((currentPlotPage - 1) * PLOT_PAGE_SIZE, currentPlotPage * PLOT_PAGE_SIZE);

  useEffect(() => {
    const dialog = photoDialog.current;
    if (photo && dialog && !dialog.open) dialog.showModal();
    if (!photo && dialog?.open) dialog.close();
  }, [photo]);

  function chooseForecast(filter: ForecastFilter, goToPanel = false) {
    setForecastFilter(filter);
    setForecastPage(1);
    if (goToPanel) forecastPanel.current?.scrollIntoView({ block: "start" });
  }

  function chooseProgress(filter: ProgressFilter, goToPanel = false) {
    setStatusFilter(filter);
    setPlotPage(1);
    if (goToPanel) plotsPanel.current?.scrollIntoView({ block: "start" });
  }

  function resetPlotFilters() {
    setPlotQuery("");
    chooseProgress("");
  }

  return (
    <div className="farm-overview">
      <section className="farm-overview-hero" aria-labelledby="farm-monitor-title">
        <div className="farm-overview-hero-content">
          <h1 id="farm-monitor-title">Monitoring Budidaya</h1>
          <div className="farm-overview-hero-meta">
            <OverviewIcon name="clock" />
            {synced ? <span>Terakhir disinkronkan {synced}</span> : <span>Data sedang disiapkan</span>}
          </div>
          <div className="farm-overview-hero-actions">
            <button className="button button-primary" type="button" onClick={() => onNavigate("kalender")}>
              <OverviewIcon name="calendar" /> Buka kalender
            </button>
            <button className="button button-secondary" type="button" onClick={() => onNavigate("kondisi")}>
              Kondisi lahan
            </button>
          </div>
        </div>
      </section>

      {money() && <CultivationReportControl />}

      <section className="farm-overview-metrics" aria-label="Proyeksi panen dan hasil timbang">
        <OverviewMetric label="Potensi panen 7 hari" weight={week.weight} detail={forecastDescription(week)} icon="calendar" tone="green"
          onClick={() => chooseForecast("7", true)} />
        <OverviewMetric label="Potensi panen 30 hari" weight={month.weight} detail={forecastDescription(month)} icon="field" tone="blue"
          onClick={() => chooseForecast("30", true)} />
        <OverviewMetric label="Gabah bersih tercatat" weight={accumulatedStock} detail={stockDescription} icon="sack" tone="amber"
          onClick={() => onNavigate("panen")} />
      </section>

      <div className="farm-overview-grid">
        <section className="data-panel farm-forecast-panel" ref={forecastPanel} aria-labelledby="farm-forecast-title">
          <div className="panel-heading">
            <div>
              <h2 id="farm-forecast-title">Proyeksi panen</h2>
              <p>Jadwal dan potensi hasil per petak.</p>
            </div>
            {overdue > 0 && (
              <button className="farm-overdue" type="button" onClick={() => chooseForecast("terlambat")}>
                <OverviewIcon name="clock" /> {NUMBER.format(overdue)} lewat jadwal
              </button>
            )}
          </div>
          <div className="farm-forecast-filters" role="group" aria-label="Rentang proyeksi panen">
            {FORECAST_FILTERS.map((filter) => (
              <button key={filter.id} className={"farm-forecast-filter" + (forecastFilter === filter.id ? " is-active" : "")}
                type="button" aria-pressed={forecastFilter === filter.id} onClick={() => chooseForecast(filter.id)}>
                {filter.name}
              </button>
            ))}
          </div>
          {displayedForecasts.length ? (
            <>
              <div className="table-wrap">
                <table className="data-table farm-forecast-table">
                  <thead><tr><th scope="col">Petak</th><th scope="col">Perkiraan panen</th><th scope="col">Potensi gabah</th></tr></thead>
                  <tbody>
                    {displayedForecasts.map((row) => {
                      const badge = scheduleBadge(row.date, today);
                      return (
                        <tr key={row.plot.id + "-" + (row.season?.id ?? row.date)}>
                          <td>
                            <button className="record-link" type="button" onClick={() => onOpenPlot(row.plot.id)}>{row.plot.name}</button>
                            <small className="cell-subtext">{row.plot.code} · {row.plot.village}</small>
                          </td>
                          <td>
                            {row.date && <span className="farm-forecast-date">{dateLabel(row.date)}</span>}
                            <span className={"status-badge status-" + badge.tone}>{badge.label}</span>
                          </td>
                          <td>{row.expectedKg === null ? <span className="farm-estimate-missing">Belum diisi</span> : <strong>{NUMBER.format(row.expectedKg)} kg</strong>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pagination page={currentForecastPage} pages={forecastPages} total={filteredForecasts.length}
                pageSize={FORECAST_PAGE_SIZE} onChange={setForecastPage} />
            </>
          ) : (
            <div className="empty-state">
              <span className="empty-icon"><OverviewIcon name="calendar" /></span>
              <h3>{forecasts.length ? "Tidak ada jadwal pada rentang ini" : "Belum ada proyeksi panen"}</h3>
              <p>{forecasts.length ? "Pilih rentang lain untuk mencari petak." : "Isi perkiraan panen di kalender tanam untuk mulai memantau."}</p>
              <button className="button button-secondary" type="button" onClick={() => forecasts.length ? chooseForecast("semua") : onNavigate("kalender")}>
                {forecasts.length ? "Lihat semua" : "Buka kalender"}
              </button>
            </div>
          )}
        </section>

        <section className="data-panel farm-progress-panel" aria-labelledby="farm-progress-title">
          <div className="panel-heading">
            <div>
              <h2 id="farm-progress-title">Progres petak</h2>
              <p>{NUMBER.format(plotEntries.length)} petak terdaftar</p>
            </div>
            <span className="farm-progress-icon"><OverviewIcon name="field" /></span>
          </div>
          <div className="farm-progress-list">
            {PLOT_STATUSES.map((state) => {
              const count = plotEntries.filter(({ progress }) => progress.status === state.id).length;
              const width = plotEntries.length ? count * 100 / plotEntries.length : 0;
              return (
                <button type="button" className={"farm-progress-row farm-progress-row--" + state.tone}
                  key={state.id} onClick={() => chooseProgress(state.id, true)}>
                  <span>{state.label}</span>
                  <strong>{NUMBER.format(count)}</strong>
                  <span className="farm-progress-track" aria-hidden="true"><span style={{ width: width + "%" }} /></span>
                </button>
              );
            })}
          </div>
          <button className="button button-secondary farm-progress-action" type="button" onClick={() => onNavigate("lahan")}>Buka data lahan</button>
        </section>
      </div>

      <section className="data-panel farm-plots-panel" ref={plotsPanel} aria-labelledby="farm-plots-title">
        <div className="panel-heading">
          <div>
            <h2 id="farm-plots-title">Kondisi petak terkini</h2>
            <p>Laporan lapangan terakhir dan tahap budidaya tiap petak.</p>
          </div>
        </div>
        <div className="filters">
          <label className="search-input">
            <OverviewIcon name="search" />
            <input
              type="search" aria-label="Cari petak" placeholder="Cari petak atau lokasi" value={plotQuery}
              onChange={(event) => { setPlotQuery(event.target.value); setPlotPage(1); }}
            />
          </label>
          <label className="filter-select">
            <select aria-label="Filter tahap budidaya" value={statusFilter} onChange={(event) => chooseProgress(event.target.value as ProgressFilter)}>
              <option value="">Semua progres</option>
              {PLOT_STATUSES.map((state) => <option key={state.id} value={state.id}>{state.label}</option>)}
            </select>
            <OverviewIcon name="chevron" />
          </label>
        </div>
        {displayedPlots.length ? (
          <>
            <div className="farm-plot-grid">
              {displayedPlots.map(({ plot, progress, inspection }) => {
                const condition = inspection ? CONDITIONS[inspection.condition] : null;
                const state = PLOT_STATUSES.find(({ id }) => id === progress.status);
                return (
                  <article className="farm-plot-card" key={plot.id}>
                    <PlotPhoto plot={plot} inspection={inspection} onPhoto={setPhoto} />
                    <div className="farm-plot-content">
                      <div className="farm-plot-heading">
                        <div>
                          <button className="record-link" type="button" onClick={() => onOpenPlot(plot.id)}>{plot.name}</button>
                          <span className="farm-plot-location"><OverviewIcon name="pin" /> {plot.village}, {plot.district}</span>
                        </div>
                        {condition && <span className={"status-badge status-" + condition.tone}>{condition.label}</span>}
                      </div>
                      <div className="farm-plot-stage">
                        <span className={"farm-stage-pill farm-stage-pill--" + state?.tone}>{state?.label ?? progress.label}</span>
                        {progress.status === "on-progress" && progress.season && <span>{STAGE_LABELS[progress.season.stage]}</span>}
                      </div>
                      <div className="farm-plot-report">
                        {inspection ? (
                          <>
                            <small>Diperiksa {dateLabel(inspection.date)}</small>
                            {inspection.notes && <p title={inspection.notes}>{inspection.notes}</p>}
                          </>
                        ) : <small>Belum ada laporan kondisi</small>}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
            <Pagination page={currentPlotPage} pages={plotPages} total={filteredPlots.length}
              pageSize={PLOT_PAGE_SIZE} onChange={setPlotPage} />
          </>
        ) : (
          <div className="empty-state">
            <span className="empty-icon"><OverviewIcon name="field" /></span>
            <h3>{plotEntries.length ? "Tidak ada petak yang cocok" : "Belum ada data petak"}</h3>
            <p>{plotEntries.length ? "Coba nama petak atau filter progres lain." : "Daftarkan petak untuk mencatat perkembangan budidaya dan kondisi lahannya."}</p>
            <button className="button button-secondary" type="button"
              onClick={plotEntries.length ? resetPlotFilters : () => onNavigate("lahan")}>
              {plotEntries.length ? "Hapus filter" : "Buka data lahan"}
            </button>
          </div>
        )}
      </section>

      <dialog className="dialog-backdrop farm-photo-dialog" aria-labelledby="farm-photo-title" ref={photoDialog}
        onClose={() => setPhoto(null)} onClick={(event) => { if (event.currentTarget === event.target) setPhoto(null); }}>
        {photo && (
          <div className="dialog-card">
            <div className="dialog-heading">
              <div><h2 id="farm-photo-title">{photo.title}</h2><p>Diperiksa {dateLabel(photo.date)}</p></div>
              <button className="action-button" type="button" aria-label="Tutup foto" onClick={() => setPhoto(null)}>
                <OverviewIcon name="close" />
              </button>
            </div>
            <img src={photo.url} alt={"Foto kondisi " + photo.title} />
          </div>
        )}
      </dialog>
    </div>
  );
}
