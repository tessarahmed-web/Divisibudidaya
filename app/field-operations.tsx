import { admin, editable } from "./gas-api";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { InspectionDamageChart } from "./inspection-damage-chart";
import { InspectionSaprodiChecklist, InspectionSaprodiDetails } from "./inspection-saprodi";
import type { RecommendationDraft } from "./inspection-saprodi";
import { FINDING_LABELS, ObservationRecommendations } from "./observation-recommendations";
import { STAGE_LABELS, isActiveSeason, jakartaToday, relativeDays } from "./operations-types";
import type {
  DeleteMonitoring,
  Inspection,
  InspectionFinding,
  Loan,
  Monitoring,
  Plot,
  Registry,
  SaveMonitoring,
  Season,
} from "./operations-types";
import { plantingAge, seasonForObservation } from "./planting-age";
import { PlotProductivityMap } from "./plot-productivity-map";
import { SEED_VARIETIES } from "./saprodi";
import { seasonYieldPotential } from "./season-yield";
import "./field-operations.css";

type FieldView = "kalender" | "kondisi" | "peta";
type FieldKind = "seasons" | "inspections";
type Entry = Season | Inspection;
type Editor = { kind: FieldKind; mode: "detail" | "edit" | "delete"; entry?: Entry };

type FieldOperationsProps = {
  view: FieldView;
  registry: Registry;
  monitoring: Monitoring;
  onSave: SaveMonitoring;
  onDelete: DeleteMonitoring;
  onOpenPlots?: () => void;
  onEditPlot?: (id: string) => void;
  plotScopeId?: string;
  initialSeasonId?: string;
  createSeasonOnOpen?: boolean;
};

const conditionLabels: Record<Inspection["condition"], string> = {
  baik: "Baik",
  "perlu-perhatian": "Perlu perhatian",
  kritis: "Kritis",
};

const dateFormatter = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthFormatter = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const numberFormatter = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
const signedDayFormatter = new Intl.NumberFormat("id-ID", { signDisplay: "exceptZero" });
const days = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

function monthDate(month: string) {
  return new Date(month + "-01T00:00:00Z");
}

function asDate(value: string) {
  return new Date(value + "T00:00:00Z");
}

function isoDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function displayDate(value: string) {
  return value ? dateFormatter.format(asDate(value)) : "Belum ditentukan";
}

function seasonLabel(season: Season) {
  return [displayDate(season.startDate), season.variety, STAGE_LABELS[season.stage]].filter(Boolean).join(" · ");
}

function forecastDate(startDate: string, varietyDays: string, adjustmentDays: string) {
  const age = Number(varietyDays);
  const shift = Number(adjustmentDays);
  const duration = age + shift;
  if (!Number.isInteger(age) || age < 1 || age > 1000 || !Number.isInteger(shift) || Math.abs(shift) > 999 || duration < 1 || duration > 1000) return "";
  const forecast = asDate(startDate);
  if (!Number.isFinite(forecast.getTime())) return "";
  forecast.setUTCDate(forecast.getUTCDate() + duration);
  return forecast.getUTCFullYear() <= 9999 ? isoDate(forecast) : "";
}

function stageTone(stage: Season["stage"]) {
  if (stage === "batal") return "status-muted";
  if (stage === "siap-panen" || stage === "persiapan" || stage === "semai") return "status-pending";
  return "status-ok";
}

function conditionTone(condition: Inspection["condition"]) {
  if (condition === "baik") return "status-ok";
  if (condition === "perlu-perhatian") return "status-pending";
  return "status-muted ops-status-critical";
}

function FieldIcon({ name }: { name: "calendar" | "camera" | "search" | "plus" | "close" | "chevron" }) {
  const paths = {
    calendar: "M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
    camera: "M4 6h4l2-2h4l2 2h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
    search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4",
    plus: "M12 5v14m-7-7h14",
    close: "m6 6 12 12M18 6 6 18",
    chevron: "m7 10 5 5 5-5",
  };

  return (
    <svg className="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

function StateBadge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={"status-badge " + tone}>{children}</span>;
}

function FieldEmpty({ icon, title, help }: {
  icon: "calendar" | "camera";
  title: string;
  help: string;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><FieldIcon name={icon} /></div>
      <h3>{title}</h3>
      <p>{help}</p>
    </div>
  );
}

function PlotLink({ plot, onEdit }: { plot: Plot | undefined; onEdit?: (id: string) => void }) {
  if (!plot) return <span>Petak tidak tersedia</span>;
  if (!onEdit) return <span>{plot.name}</span>;
  return <button type="button" className="record-link" onClick={() => onEdit(plot.id)}>{plot.name}</button>;
}

type CalendarEvent = { season: Season; type: "tanam" | "panen"; day: string };

function CropCalendar({
  seasons, plots, today, onEntry,
}: {
  seasons: Season[];
  plots: Map<string, Plot>;
  today: string;
  onEntry: (season: Season) => void;
}) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const monthStart = monthDate(month);
  const year = monthStart.getUTCFullYear();
  const monthIndex = monthStart.getUTCMonth();
  const firstWeekday = (monthStart.getUTCDay() + 6) % 7;
  const monthLength = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const visibleDays = Array.from({ length: Math.ceil((firstWeekday + monthLength) / 7) * 7 }, (_, index) => {
    const day = new Date(Date.UTC(year, monthIndex, index + 1 - firstWeekday));
    return { iso: isoDate(day), number: day.getUTCDate() };
  });

  const schedule = seasons
    .filter((season) => season.stage !== "batal")
    .flatMap<CalendarEvent>((season) => [
      { season, type: "tanam", day: season.startDate },
      ...(season.expectedHarvestDate ? [{ season, type: "panen" as const, day: season.expectedHarvestDate }] : []),
    ])
    .sort((first, second) => first.day.localeCompare(second.day));
  const eventsByDay = new Map<string, CalendarEvent[]>();
  for (const event of schedule) {
    const entries = eventsByDay.get(event.day) ?? [];
    entries.push(event);
    eventsByDay.set(event.day, entries);
  }
  const monthlyEntries = schedule.filter((entry) => entry.day.startsWith(month + "-"));
  const reminders = schedule
    .filter((event) => event.type === "panen" && isActiveSeason(event.season))
    .map((event) => ({ event, offset: relativeDays(today, event.day) }))
    .filter(({ offset }) => offset <= 7)
    .sort((first, second) => first.offset - second.offset);

  function shiftMonth(direction: number) {
    setMonth(isoDate(new Date(Date.UTC(year, monthIndex + direction, 1))).slice(0, 7));
  }

  function eventName(event: CalendarEvent) {
    return [event.type === "tanam" ? "Tanam" : "Panen", plots.get(event.season.plotId)?.name ?? "Petak", event.season.variety].filter(Boolean).join(" · ");
  }

  return (
    <>
      <div className="ops-calendar-layout">
        <section className="data-panel ops-calendar" aria-label="Kalender budidaya bulanan">
          <div className="ops-calendar-toolbar">
            <div className="ops-calendar-top">
              <h2 aria-live="polite">{monthFormatter.format(monthStart)}</h2>
              <button className="button button-secondary" type="button" onClick={() => setMonth(today.slice(0, 7))}>Bulan ini</button>
            </div>
            <div className="pagination" aria-label="Navigasi bulan">
              <button className="button button-secondary" type="button" onClick={() => shiftMonth(-1)}>Sebelumnya</button>
              <button className="button button-secondary" type="button" onClick={() => shiftMonth(1)}>Berikutnya</button>
            </div>
          </div>
          <div className="ops-calendar-grid">
            {days.map((day) => <span className="ops-weekday" key={day}>{day}</span>)}
            {visibleDays.map((day) => (
              <div className={"ops-day" + (day.iso.startsWith(month + "-") ? "" : " is-adjacent") + (day.iso === today ? " is-current" : "")} key={day.iso}>
                <time className="ops-day-number" dateTime={day.iso} aria-current={day.iso === today ? "date" : undefined}>{day.number}</time>
                {eventsByDay.get(day.iso)?.map((event) => (
                  <button className={"ops-event" + (event.type === "panen" ? " is-harvest" : "")} type="button" key={event.type + ":" + event.season.id} onClick={() => onEntry(event.season)} title={eventName(event)}>
                    {eventName(event)}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="ops-calendar-mobile">
            {monthlyEntries.length ? (
              <div className="ops-reminder-list">
                {monthlyEntries.map((event) => (
                  <button className="ops-reminder" type="button" key={event.type + ":" + event.season.id} onClick={() => onEntry(event.season)}>
                    <strong>{eventName(event)}</strong><span>{displayDate(event.day)}</span>
                  </button>
                ))}
              </div>
            ) : <p className="ops-muted">Tidak ada jadwal pada bulan ini.</p>}
          </div>
        </section>
        <section className="data-panel" aria-labelledby="field-reminders-heading">
          <div className="panel-heading">
            <div>
              <h2 id="field-reminders-heading">Pengingat panen</h2>
              <p>Jadwal terlewat dan 7 hari ke depan</p>
            </div>
          </div>
          {reminders.length ? (
            <div className="ops-reminder-list">
              {reminders.map(({ event, offset }) => (
                <button className="ops-reminder" type="button" key={event.type + ":" + event.season.id} onClick={() => onEntry(event.season)}>
                  <div><strong>{eventName(event)}</strong><span>{displayDate(event.day)}</span></div>
                  <StateBadge tone={offset < 0 ? "ops-status-critical" : offset === 0 ? "status-ok" : "status-pending"}>
                    {offset < 0 ? `Terlewat ${-offset} hari` : offset === 0 ? "Hari ini" : `${offset} hari lagi`}
                  </StateBadge>
                </button>
              ))}
            </div>
          ) : <p className="ops-muted">Tidak ada jadwal yang perlu ditindaklanjuti.</p>}
        </section>
      </div>

      <section className="data-panel" aria-labelledby="field-seasons-heading">
        <div className="panel-heading">
          <div><h2 id="field-seasons-heading">Musim tanam tercatat</h2><p>{seasons.length} musim tanam</p></div>
        </div>
        {seasons.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th scope="col">Petak</th><th scope="col">Varietas benih</th><th scope="col">Tanggal tanam</th><th scope="col">Perkiraan panen</th><th scope="col">Fase</th><th scope="col">Umur tanaman</th></tr></thead>
              <tbody>
                {[...seasons].sort((first, second) => second.startDate.localeCompare(first.startDate)).map((season) => (
                  <tr key={season.id}>
                    <td><button className="record-link" type="button" onClick={() => onEntry(season)}>{plots.get(season.plotId)?.name ?? "Petak"}</button></td>
                    <td>{season.variety || "—"}</td>
                    <td>{displayDate(season.startDate)}</td>
                    <td>{displayDate(season.expectedHarvestDate)}</td>
                    <td><StateBadge tone={stageTone(season.stage)}>{STAGE_LABELS[season.stage]}</StateBadge></td>
                    <td>{plantingAge(season, today)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <FieldEmpty icon="calendar" title="Belum ada musim tanam" help="Tambahkan musim tanam untuk memantau fase dan jadwal panen tiap petak." />}
      </section>
    </>
  );
}

function PlotSeasonList({ seasons, today, onEntry }: {
  seasons: Season[];
  today: string;
  onEntry: (season: Season, mode: "detail" | "edit") => void;
}) {
  const headingId = useId();

  return (
    <section className="data-panel" aria-labelledby={headingId}>
      <div className="panel-heading">
        <div><h2 id={headingId}>Riwayat musim tanam</h2><p>{seasons.length} musim tanam</p></div>
      </div>
      {seasons.length ? (
        <ul className="ops-scoped-season-list">
          {[...seasons].sort((first, second) => second.startDate.localeCompare(first.startDate)).map((season) => (
            <li key={season.id}>
              <div className="ops-scoped-season-header">
                <h3>{season.variety || "Varietas belum dicatat"}</h3>
                <StateBadge tone={stageTone(season.stage)}>{STAGE_LABELS[season.stage]}</StateBadge>
              </div>
              <dl className="ops-scoped-season-info">
                <div><dt>Tanggal tanam</dt><dd><time dateTime={season.startDate}>{displayDate(season.startDate)}</time></dd></div>
                <div><dt>Perkiraan panen</dt><dd>{season.expectedHarvestDate ? <time dateTime={season.expectedHarvestDate}>{displayDate(season.expectedHarvestDate)}</time> : "Belum ditentukan"}</dd></div>
                <div><dt>Umur tanaman</dt><dd>{plantingAge(season, today)}</dd></div>
              </dl>
              <div className="ops-field-actions">
                <button className="button button-secondary" type="button" aria-label={`Detail musim ${seasonLabel(season)}`} onClick={() => onEntry(season, "detail")}>Detail</button>
                <button className="button button-secondary" type="button" hidden={!editable(season)} aria-label={`Edit musim ${seasonLabel(season)}`} onClick={() => onEntry(season, "edit")}>Edit</button>
              </div>
            </li>
          ))}
        </ul>
      ) : <FieldEmpty icon="calendar" title="Belum ada musim tanam" help="Tambahkan musim tanam untuk petak ini." />}
    </section>
  );
}

function InspectionHistory({ inspections, plots, seasons, onEntry }: {
  inspections: Inspection[];
  plots: Map<string, Plot>;
  seasons: Season[];
  onEntry: (inspection: Inspection) => void;
}) {
  const [query, setQuery] = useState("");
  const [condition, setCondition] = useState("");
  const [limit, setLimit] = useState(12);
  const seasonsById = new Map(seasons.map((season) => [season.id, season]));
  const match = query.trim().toLocaleLowerCase("id-ID");
  const visible = inspections.filter((item) => {
    const plot = plots.get(item.plotId);
    const searchText = `${plot?.name ?? ""} ${plot?.code ?? ""} ${plot?.village ?? ""} ${item.notes}`.toLocaleLowerCase("id-ID");
    return (!condition || condition === item.condition) && searchText.includes(match);
  }).sort((first, second) => second.date.localeCompare(first.date));

  return (
    <section className="data-panel" aria-labelledby="field-history-heading">
      <div className="panel-heading">
        <div>
          <h2 id="field-history-heading">Riwayat pengamatan</h2>
          <p>{inspections.length} pengamatan di {new Set(inspections.map((item) => item.plotId)).size} petak</p>
        </div>
      </div>
      <div className="filters">
        <label className="search-input">
          <FieldIcon name="search" />
          <input aria-label="Cari pengamatan" placeholder="Cari petak atau catatan" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(12); }} />
        </label>
        <label className="filter-select">
          <select aria-label="Filter kondisi" value={condition} onChange={(event) => { setCondition(event.target.value); setLimit(12); }}>
            <option value="">Semua kondisi</option>
            {Object.entries(conditionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <FieldIcon name="chevron" />
        </label>
      </div>
      {visible.length ? (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th scope="col">Petak</th><th scope="col">Tanggal</th><th scope="col">Kondisi</th><th scope="col">Kerusakan</th><th scope="col">Musim tanam</th><th scope="col">Catatan</th><th scope="col">Foto</th></tr></thead>
              <tbody>
                {visible.slice(0, limit).map((inspection) => (
                  <tr key={inspection.id}>
                    <td><button className="record-link" type="button" onClick={() => onEntry(inspection)}>{plots.get(inspection.plotId)?.name ?? "Petak"}</button></td>
                    <td>{displayDate(inspection.date)}</td>
                    <td><StateBadge tone={conditionTone(inspection.condition)}>{conditionLabels[inspection.condition]}</StateBadge></td>
                    <td>{inspection.damagePct == null ? "—" : `${numberFormatter.format(inspection.damagePct)}%`}</td>
                    <td>{inspection.seasonId ? displayDate(seasonsById.get(inspection.seasonId)?.startDate ?? "") : "—"}</td>
                    <td>{inspection.notes.length > 110 ? inspection.notes.slice(0, 107) + "…" : inspection.notes || "—"}</td>
                    <td>{inspection.photoUrl ? (
                      <button className="ops-thumbnail" type="button" aria-label={"Lihat foto " + (plots.get(inspection.plotId)?.name ?? "petak")} onClick={() => onEntry(inspection)}>
                        <img src={inspection.photoUrl} alt="" loading="lazy" />
                      </button>
                    ) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="table-footer">
            <span>{Math.min(limit, visible.length)} dari {visible.length} pengamatan</span>
            {visible.length > limit && <button className="button button-secondary" type="button" onClick={() => setLimit(limit + 12)}>Muat lagi</button>}
          </div>
        </>
      ) : (
        <FieldEmpty
          icon="camera"
          title={inspections.length ? "Tidak ada hasil pencarian" : "Belum ada pengamatan"}
          help={inspections.length ? "Coba kata kunci atau filter kondisi lain." : "Catat kondisi petak dan tambahkan foto dari lapangan."}
        />
      )}
    </section>
  );
}

function InspectionDamagePanel({ monitoring, plots }: {
  monitoring: Monitoring;
  plots: Plot[];
}) {
  const { inspections, seasons, harvests } = monitoring;
  const latest = inspections.reduce<Inspection | undefined>((current, inspection) => (
    inspection.damagePct != null && (!current || inspection.date > current.date) ? inspection : current
  ), undefined);
  const [selectedPlotId, setSelectedPlotId] = useState<string>();
  const [selectedSeasonId, setSelectedSeasonId] = useState<string>();
  const plotId = (plots.some((plot) => plot.id === selectedPlotId) ? selectedPlotId : undefined) ?? latest?.plotId ?? plots[0]?.id ?? "";
  const seasonId = selectedSeasonId ?? (latest?.plotId === plotId ? latest?.seasonId : undefined) ?? "";
  const plotSeasons = seasons.filter((season) => season.plotId === plotId).sort((first, second) => second.startDate.localeCompare(first.startDate));
  const season = plotSeasons.find((item) => item.id === seasonId);
  const scopedInspections = inspections.filter((inspection) => inspection.plotId === plotId && (!season || inspection.seasonId === season.id));
  const harvestDate = season ? harvests.reduce((latestDate, harvest) => (
    harvest.seasonId === season.id && harvest.actualKg !== null && harvest.date > latestDate ? harvest.date : latestDate
  ), "") : "";

  return (
    <section className="data-panel" aria-label="Grafik perkembangan kerusakan">
      <div className="form-grid ops-damage-filters">
        <label className="field">Petak
          <select value={plotId} onChange={(event) => { setSelectedPlotId(event.target.value); setSelectedSeasonId(""); }}>
            {plots.map((plot) => <option value={plot.id} key={plot.id}>{plot.name} · {plot.code}</option>)}
          </select>
        </label>
        <label className="field">Musim tanam
          <select value={season?.id ?? ""} onChange={(event) => setSelectedSeasonId(event.target.value)}>
            <option value="">Semua musim</option>
            {plotSeasons.map((item) => <option value={item.id} key={item.id}>{seasonLabel(item)}</option>)}
          </select>
        </label>
      </div>
      <InspectionDamageChart inspections={scopedInspections} season={season} harvestDate={harvestDate} />
    </section>
  );
}

const allowedPhotos = ["image/jpeg", "image/png", "image/webp"];
const maxPhotoSize = 5 * 1024 * 1024;

function EntryForm({
  editor, plots, seasons, loans, lockedPlotId, today, busy, error, onClose, onSubmit,
}: {
  editor: Editor;
  plots: Plot[];
  seasons: Season[];
  loans: Loan[];
  lockedPlotId?: string;
  today: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (values: object | FormData) => Promise<void>;
}) {
  const season = editor.entry && "stage" in editor.entry ? editor.entry : undefined;
  const inspection = editor.entry && "condition" in editor.entry ? editor.entry : undefined;
  const [plotId, setPlotId] = useState(editor.entry?.plotId ?? lockedPlotId ?? "");
  const [startDate, setStartDate] = useState(season?.startDate ?? today);
  const [varietyDays, setVarietyDays] = useState(season?.varietyDays == null ? "" : String(season.varietyDays));
  const [adjustmentDays, setAdjustmentDays] = useState(String(season?.harvestAdjustmentDays ?? 0));
  const [productivity, setProductivity] = useState(season?.productivityKgHa == null ? "" : String(season.productivityKgHa));
  const [date, setDate] = useState(inspection?.date ?? today);
  const [condition, setCondition] = useState<Inspection["condition"]>(inspection?.condition ?? "baik");
  const [finding, setFinding] = useState<InspectionFinding>(inspection?.finding ?? "umum");
  const [seasonChoice, setSeasonChoice] = useState<string | undefined>(inspection ? inspection.seasonId ?? "" : undefined);
  const [recommendations, setRecommendations] = useState<RecommendationDraft[]>(() => (
    (inspection?.recommendations ?? []).map((item) => ({ ...item, quantity: String(item.quantity) }))
  ));
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const [removePhoto, setRemovePhoto] = useState(false);
  const [fileError, setFileError] = useState("");
  const [inputError, setInputError] = useState("");
  const isSeason = editor.kind === "seasons";
  const isPlotLocked = !!lockedPlotId || recommendations.some((item) => loans.some((loan) => loan.recommendationId === item.id));
  const forecast = forecastDate(startDate, varietyDays, adjustmentDays);
  const selectedPlot = plots.find((plot) => plot.id === plotId);
  const productivityKgHa = productivity ? Number(productivity) : null;
  const damagePct = season?.damagePct ?? null;
  const canEstimate = !!selectedPlot && productivityKgHa !== null && productivityKgHa >= 0 && productivityKgHa <= 1000000;
  const expectedKg = canEstimate ? seasonYieldPotential(selectedPlot.area, productivityKgHa, damagePct) : productivityKgHa === null ? season?.expectedKg : null;
  const plotSeasons = seasons.filter((item) => item.plotId === plotId && (item.stage !== "batal" || item.id === seasonChoice))
    .sort((first, second) => second.startDate.localeCompare(first.startDate));
  const linkedSeason = seasonChoice === undefined
    ? seasonForObservation(plotSeasons.filter((item) => item.startDate <= date), plotId, date)
    : plotSeasons.find((item) => item.id === seasonChoice);
  const photo = preview || (removePhoto ? "" : inspection?.photoUrl ?? "");

  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choosePhoto(candidate: File | undefined) {
    if (!candidate) return;
    if (!allowedPhotos.includes(candidate.type)) {
      setFileError("Gunakan foto JPG, PNG, atau WebP.");
      return;
    }
    if (!candidate.size || candidate.size > maxPhotoSize) {
      setFileError("Ukuran foto maksimal 5 MB.");
      return;
    }
    setFileError("");
    setFile(candidate);
    setRemovePhoto(false);
  }

  function clearPhoto() {
    setFile(undefined);
    setRemovePhoto(!!inspection?.photoUrl);
    setFileError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || fileError) return;
    const values = new FormData(event.currentTarget);
    values.set("plotId", plotId);
    if (isSeason) {
      if (varietyDays && !forecast) {
        setInputError("Umur varietas setelah penyesuaian harus antara 1 hingga 1.000 hari dan menghasilkan tanggal panen yang valid.");
        return;
      }
      await onSubmit({
        ...Object.fromEntries(values),
        variety: values.get("variety") || null,
        varietyDays: varietyDays ? Number(varietyDays) : null,
        harvestAdjustmentDays: varietyDays ? Number(adjustmentDays) : 0,
        expectedHarvestDate: varietyDays ? forecast : values.get("expectedHarvestDate") ?? "",
        productivityKgHa,
      });
    } else {
      const prepared = recommendations.map(({ quantity, unit, detail, ...item }) => ({
        ...item, quantity: Number(quantity), unit: unit.trim(), ...(detail?.trim() && { detail: detail.trim() }),
      }));
      if (prepared.some((item) => !Number.isFinite(item.quantity) || item.quantity <= 0 || !item.unit || (item.item === "Lainnya" && !item.detail))) {
        setInputError("Isi jumlah lebih dari 0, satuan, dan nama saprodi Lainnya jika dipilih.");
        return;
      }
      values.set("seasonId", linkedSeason?.id ?? "");
      values.set("recommendations", JSON.stringify(prepared));
      if (file) values.set("photo", file);
      if (removePhoto) values.set("removePhoto", "true");
      await onSubmit(values);
    }
  }

  return (
    <form onSubmit={submit} onChange={() => setInputError("")} className="ops-modal-form">
      <div className="form-grid">
        <label className="field field-wide">
          Petak
          <select required autoFocus={!isPlotLocked} disabled={isPlotLocked} name="plotId" value={plotId} onChange={(event) => {
            setPlotId(event.target.value);
            setSeasonChoice(undefined);
          }}>
            <option value="">Pilih petak</option>
            {plots.map((plot) => <option key={plot.id} value={plot.id}>{plot.name} · {plot.code}</option>)}
          </select>
          {isPlotLocked && !lockedPlotId && <small>Petak terhubung ke transaksi saprodi terverifikasi.</small>}
        </label>
        {isSeason ? (
          <>
            <label className="field">Tanggal tanam
              <input type="date" required name="startDate" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
            </label>
            <label className="field">Varietas benih
              <select name="variety" defaultValue={season?.variety ?? ""} required={!season || !!season.variety}>
                <option value="">{!season || season.variety ? "Pilih varietas" : "Belum dicatat"}</option>
                {SEED_VARIETIES.map((variety) => <option value={variety} key={variety}>{variety}</option>)}
              </select>
            </label>
            <label className="field">Umur varietas (hari)
              <input type="number" name="varietyDays" min="1" max="1000" step="1" inputMode="numeric" value={varietyDays} required={!season || season.varietyDays != null} onChange={(event) => setVarietyDays(event.target.value)} />
            </label>
            <label className="field">Penyesuaian panen (hari)
              <input type="number" name="harvestAdjustmentDays" min="-999" max="999" step="1" value={adjustmentDays} disabled={!varietyDays} onChange={(event) => setAdjustmentDays(event.target.value)} />
              <small>Gunakan angka negatif untuk maju dan positif untuk mundur.</small>
            </label>
            {season && !varietyDays ? (
              <label className="field">Perkiraan panen (opsional)
                <input type="date" name="expectedHarvestDate" min={startDate || undefined} defaultValue={season.expectedHarvestDate} />
              </label>
            ) : (
              <div className="detail-item">
                <span>Perkiraan panen</span>
                <output aria-live="polite">{forecast ? displayDate(forecast) : "Belum ditentukan"}</output>
              </div>
            )}
            <label className="field">Produktivitas rencana (kg/ha)
              <input type="number" name="productivityKgHa" min="0" max="1000000" step="any" inputMode="decimal" value={productivity} required={!season || season.productivityKgHa != null} onChange={(event) => setProductivity(event.target.value)} />
            </label>
            <div className="detail-item">
              <span>Potensi hasil musim ini</span>
              <output aria-live="polite">{expectedKg == null ? "Belum ditentukan" : `${numberFormatter.format(expectedKg)} kg`}</output>
              {productivityKgHa !== null && <small>{damagePct === null ? "Kerusakan diasumsikan 0% sampai ada pengamatan." : `Kerusakan terakhir ${numberFormatter.format(damagePct)}%.`}</small>}
            </div>
            <label className="field field-wide">Fase tanaman
              <select name="stage" defaultValue={season?.stage ?? "persiapan"}>
                {Object.entries(STAGE_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
          </>
        ) : (
          <>
            <label className="field">Tanggal pengamatan
              <input type="date" required name="date" min={seasonChoice === undefined ? undefined : linkedSeason?.startDate} value={date} onChange={(event) => setDate(event.target.value)} />
            </label>
            <label className="field">Musim tanam
              <select name="seasonId" value={linkedSeason?.id ?? ""} onChange={(event) => setSeasonChoice(event.target.value)}>
                <option value="">Tanpa musim tanam</option>
                {plotSeasons.map((item) => (
                  <option value={item.id} key={item.id} disabled={item.startDate > date && item.id !== linkedSeason?.id}>{seasonLabel(item)}</option>
                ))}
              </select>
            </label>
            <label className="field">Kerusakan tanaman (%)
              <input type="number" min="0" max="100" step="any" inputMode="decimal" name="damagePct" defaultValue={inspection?.damagePct ?? ""} required={!inspection || inspection.damagePct != null} />
            </label>
            <label className="field">Kondisi
              <select name="condition" value={condition} onChange={(event) => setCondition(event.target.value as Inspection["condition"])}>
                {Object.entries(conditionLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            <label className="field field-wide">Temuan utama
              <select name="finding" value={finding} onChange={(event) => setFinding(event.target.value as InspectionFinding)}>
                {Object.entries(FINDING_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            {plotId && date && (
              <ObservationRecommendations
                date={date}
                season={linkedSeason ?? seasonForObservation(seasons, plotId, date)}
                condition={condition}
                finding={finding}
              />
            )}
            <InspectionSaprodiChecklist drafts={recommendations} onChange={setRecommendations} loans={loans} />
          </>
        )}
        <label className="field field-wide">Catatan (opsional)
          <textarea name="notes" rows={3} maxLength={1000} defaultValue={editor.entry?.notes ?? ""} />
        </label>
        {!isSeason && (
          <div className="field field-wide">
            <span>Foto kondisi (opsional)</span>
            {photo && <img className="ops-photo-preview" src={photo} alt="Foto yang akan disimpan" />}
            <div className="ops-photo-controls">
              <label className="button button-secondary ops-attachment">
                Pilih foto
                <input aria-label="Pilih foto" type="file" accept={allowedPhotos.join(",")} onChange={(event) => { choosePhoto(event.target.files?.[0]); event.target.value = ""; }} />
              </label>
              <label className="button button-secondary ops-attachment">
                <FieldIcon name="camera" /> Ambil foto
                <input aria-label="Ambil foto" type="file" accept="image/*" capture="environment" onChange={(event) => { choosePhoto(event.target.files?.[0]); event.target.value = ""; }} />
              </label>
              {photo && <button className="button button-secondary" type="button" onClick={clearPhoto}>Hapus foto</button>}
              {fileError && <button className="button button-secondary" type="button" onClick={() => setFileError("")}>Abaikan pilihan</button>}
            </div>
            <small>JPG, PNG, atau WebP · maksimal 5 MB</small>
            {fileError && <p className="notice notice-error" role="alert">{fileError}</p>}
          </div>
        )}
      </div>
      {(inputError || error) && <p className="notice notice-error" role="alert">{inputError || error}</p>}
      <div className="dialog-actions">
        <button className="button button-secondary" type="button" onClick={onClose} disabled={busy}>Batal</button>
        <button className="button button-primary" type="submit" disabled={busy || !!fileError}>{busy ? "Menyimpan…" : "Simpan data"}</button>
      </div>
    </form>
  );
}

function EntryDetails({ entry, plot, seasons, loans, today, onEditPlot }: {
  entry: Entry;
  plot?: Plot;
  seasons: Season[];
  loans: Loan[];
  today: string;
  onEditPlot?: (id: string) => void;
}) {
  const linkedSeason = "condition" in entry ? seasons.find((season) => season.id === entry.seasonId) : undefined;

  return (
    <div className="dialog-detail">
      <dl className="detail-grid">
        <div className="detail-item"><dt>Petak</dt><dd><PlotLink plot={plot} onEdit={onEditPlot} /></dd></div>
        {"stage" in entry ? (
          <>
            <div className="detail-item"><dt>Tanggal tanam</dt><dd>{displayDate(entry.startDate)}</dd></div>
            <div className="detail-item"><dt>Varietas benih</dt><dd>{entry.variety || "Belum dicatat"}</dd></div>
            <div className="detail-item"><dt>Perkiraan panen</dt><dd>{displayDate(entry.expectedHarvestDate)}</dd></div>
            {entry.varietyDays != null && (
              <>
                <div className="detail-item"><dt>Umur varietas</dt><dd>{numberFormatter.format(entry.varietyDays)} hari</dd></div>
                <div className="detail-item"><dt>Penyesuaian panen</dt><dd>{signedDayFormatter.format(entry.harvestAdjustmentDays ?? 0)} hari</dd></div>
              </>
            )}
            {entry.productivityKgHa != null && (
              <>
                <div className="detail-item"><dt>Produktivitas rencana</dt><dd>{numberFormatter.format(entry.productivityKgHa)} kg/ha</dd></div>
                <div className="detail-item"><dt>Kerusakan terakhir</dt><dd>{entry.damagePct == null ? "0% (asumsi)" : `${numberFormatter.format(entry.damagePct)}%`}</dd></div>
              </>
            )}
            <div className="detail-item"><dt>Potensi hasil</dt><dd>{entry.expectedKg == null ? "Belum diisi" : `${numberFormatter.format(entry.expectedKg)} kg`}</dd></div>
            <div className="detail-item"><dt>Umur tanaman</dt><dd>{plantingAge(entry, today)}</dd></div>
            <div className="detail-item"><dt>Fase</dt><dd><StateBadge tone={stageTone(entry.stage)}>{STAGE_LABELS[entry.stage]}</StateBadge></dd></div>
          </>
        ) : (
          <>
            <div className="detail-item"><dt>Tanggal pengamatan</dt><dd>{displayDate(entry.date)}</dd></div>
            <div className="detail-item"><dt>Musim tanam</dt><dd>{linkedSeason ? seasonLabel(linkedSeason) : "Belum ditautkan"}</dd></div>
            <div className="detail-item"><dt>Kondisi</dt><dd><StateBadge tone={conditionTone(entry.condition)}>{conditionLabels[entry.condition]}</StateBadge></dd></div>
            <div className="detail-item"><dt>Kerusakan tanaman</dt><dd>{entry.damagePct == null ? "Belum dicatat" : `${numberFormatter.format(entry.damagePct)}%`}</dd></div>
            {entry.finding && <div className="detail-item field-wide"><dt>Temuan utama</dt><dd>{FINDING_LABELS[entry.finding]}</dd></div>}
          </>
        )}
        {entry.notes && <div className="detail-item field-wide"><dt>Catatan</dt><dd>{entry.notes}</dd></div>}
      </dl>
      {"condition" in entry && (
        <>
          <ObservationRecommendations
            date={entry.date}
            season={linkedSeason ?? seasonForObservation(seasons, entry.plotId, entry.date)}
            condition={entry.condition}
            finding={entry.finding ?? "umum"}
          />
          {!!entry.recommendations?.length && <InspectionSaprodiDetails recommendations={entry.recommendations} loans={loans} />}
        </>
      )}
      {"photoUrl" in entry && entry.photoUrl && (
        <a className="ops-photo-lightbox" href={entry.photoUrl} target="_blank" rel="noopener noreferrer" aria-label="Buka foto pengamatan ukuran penuh">
          <img className="ops-photo-preview" src={entry.photoUrl} alt={`Kondisi ${plot?.name ?? "petak"} pada ${displayDate(entry.date)}`} />
        </a>
      )}
    </div>
  );
}

export function FieldOperations({
  view, registry, monitoring, onSave, onDelete, onOpenPlots, onEditPlot,
  plotScopeId, initialSeasonId, createSeasonOnOpen,
}: FieldOperationsProps) {
  const plots = new Map(registry.plots.map((plot) => [plot.id, plot]));
  const isCalendar = view === "kalender";
  const isScopedCalendar = isCalendar && !!plotScopeId;
  const scopedPlot = isScopedCalendar ? plots.get(plotScopeId) : undefined;
  const [editor, setEditor] = useState<Editor | undefined>(() => {
    if (!scopedPlot) return undefined;
    if (initialSeasonId) {
      const entry = monitoring.seasons.find((season) => season.id === initialSeasonId && season.plotId === scopedPlot.id);
      return entry ? { kind: "seasons", mode: "detail", entry } : undefined;
    }
    return editable() && createSeasonOnOpen ? { kind: "seasons", mode: "edit" } : undefined;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const today = jakartaToday();
  const currentKind = isCalendar ? "seasons" : "inspections";
  const activeEditor = editor && editor.kind === currentKind && view !== "peta" && (!isScopedCalendar || scopedPlot) ? editor : undefined;
  const editorOpen = !!activeEditor;
  const name = activeEditor?.kind === "seasons" ? "musim tanam" : "pengamatan";

  useEffect(() => {
    if (editorOpen && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!editorOpen && dialog.current?.open) dialog.current.close();
  }, [editorOpen]);

  function selectEditor(next: Editor) {
    setError("");
    setEditor(next);
  }

  function openSeason(entry: Season, mode: "detail" | "edit" = "detail") {
    selectEditor({ kind: "seasons", mode, entry });
  }

  function closeEditor() {
    if (!busy) setEditor(undefined);
  }

  async function save(values: object | FormData) {
    if (!activeEditor || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(activeEditor.kind, values, activeEditor.entry?.id);
      setEditor(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Data belum tersimpan. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeEditor?.entry || busy) return;
    setBusy(true);
    setError("");
    try {
      await onDelete(activeEditor.kind, activeEditor.entry.id);
      setEditor(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Data belum terhapus. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  const title = isScopedCalendar ? "Musim tanam petak" : isCalendar ? "Kalender budidaya" : view === "kondisi" ? "Kondisi lahan" : "Peta lahan";
  const description = isScopedCalendar
    ? scopedPlot && `${scopedPlot.name} · ${scopedPlot.code}`
    : isCalendar ? "Pantau jadwal tanam, fase tanaman, dan perkiraan panen."
    : view === "kondisi" ? "Catat temuan dan dokumentasikan kondisi setiap petak."
    : "Lihat lokasi, produktivitas panen, dan petunjuk arah tiap petak.";
  const canAddEntry = isScopedCalendar ? !!scopedPlot : registry.plots.length > 0;

  return (
    <div className="operations">
      <div className="page-heading">
        <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
        {view !== "peta" && (
          <div className="ops-field-actions">
            {isScopedCalendar && <a className="button button-secondary" href="#kalender">Kalender semua petak</a>}
            {canAddEntry ? (
              <button className="button button-primary" type="button" hidden={!editable()} onClick={() => selectEditor({ kind: currentKind, mode: "edit" })}>
                <FieldIcon name="plus" /> {isCalendar ? "Tambah musim tanam" : "Catat pengamatan"}
              </button>
            ) : !isScopedCalendar && onOpenPlots && (
              <button className="button button-secondary" type="button" onClick={onOpenPlots}>Buka data lahan</button>
            )}
          </div>
        )}
      </div>
      {isScopedCalendar ? (
        scopedPlot ? (
          <PlotSeasonList seasons={monitoring.seasons.filter((season) => season.plotId === scopedPlot.id)} today={today} onEntry={openSeason} />
        ) : (
          <section className="data-panel" aria-label="Musim tanam petak">
            <FieldEmpty icon="calendar" title="Petak tidak ditemukan" help="Buka Kalender semua petak untuk melihat musim tanam yang tersedia." />
          </section>
        )
      ) : isCalendar ? (
        <CropCalendar seasons={monitoring.seasons} plots={plots} today={today} onEntry={openSeason} />
      ) : view === "kondisi" ? (
        <>
          {registry.plots.length > 0 && monitoring.inspections.length > 0 && (
            <InspectionDamagePanel monitoring={monitoring} plots={registry.plots} />
          )}
          <InspectionHistory inspections={monitoring.inspections} plots={plots} seasons={monitoring.seasons} onEntry={(entry) => selectEditor({ kind: "inspections", mode: "detail", entry })} />
        </>
      ) : <PlotProductivityMap registry={registry} monitoring={monitoring} onOpenPlots={onOpenPlots} onEditPlot={onEditPlot} />}

      <dialog className="dialog-backdrop" aria-labelledby={headingId} ref={dialog} onCancel={(event) => { event.preventDefault(); closeEditor(); }} onClick={(event) => { if (event.target === event.currentTarget) closeEditor(); }}>
        {activeEditor && (
          <div className="dialog-card">
            <div className="dialog-heading">
              <h2 id={headingId}>
                {activeEditor.mode === "delete" ? "Hapus " + name : activeEditor.mode === "detail" ? (activeEditor.kind === "seasons" ? "Detail musim tanam" : "Detail pengamatan") : (activeEditor.entry ? "Edit " : "Tambah ") + name}
              </h2>
              <button className="action-button" type="button" aria-label="Tutup" disabled={busy} onClick={closeEditor}><FieldIcon name="close" /></button>
            </div>
            {activeEditor.mode === "edit" && (
              <EntryForm
                key={activeEditor.entry?.id ?? activeEditor.kind}
                editor={activeEditor}
                plots={scopedPlot ? [scopedPlot] : registry.plots}
                seasons={monitoring.seasons}
                loans={monitoring.loans}
                lockedPlotId={scopedPlot?.id}
                today={today}
                busy={busy}
                error={error}
                onClose={closeEditor}
                onSubmit={save}
              />
            )}
            {activeEditor.mode === "detail" && activeEditor.entry && (
              <>
                <EntryDetails
                  entry={activeEditor.entry}
                  plot={plots.get(activeEditor.entry.plotId)}
                  seasons={monitoring.seasons}
                  loans={monitoring.loans}
                  today={today}
                  onEditPlot={onEditPlot ? (id) => { closeEditor(); onEditPlot(id); } : undefined}
                />
                <div className="dialog-actions">
                  <button className="button danger-button" type="button" hidden={!admin()} onClick={() => selectEditor({ ...activeEditor, mode: "delete" })}>Hapus</button>
                  <button className="button button-primary" type="button" hidden={!editable(activeEditor.entry)} onClick={() => selectEditor({ ...activeEditor, mode: "edit" })}>Edit data</button>
                </div>
              </>
            )}
            {activeEditor.mode === "delete" && (
              <form onSubmit={remove}>
                <p className="notice">Hapus {name} untuk {activeEditor.entry ? plots.get(activeEditor.entry.plotId)?.name ?? "petak ini" : "petak ini"}?</p>
                {error && <p className="notice notice-error" role="alert">{error}</p>}
                <div className="dialog-actions">
                  <button className="button button-secondary" type="button" disabled={busy} onClick={() => selectEditor({ ...activeEditor, mode: "detail" })}>Batal</button>
                  <button className="button danger-button" type="submit" disabled={busy}>{busy ? "Menghapus…" : "Hapus data"}</button>
                </div>
              </form>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}
