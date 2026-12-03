import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { FINDING_LABELS, ObservationRecommendations } from "./observation-recommendations";
import { STAGE_LABELS, isActiveSeason, jakartaToday, relativeDays } from "./operations-types";
import type {
  DeleteMonitoring,
  Inspection,
  InspectionFinding,
  Monitoring,
  Plot,
  Registry,
  SaveMonitoring,
  Season,
} from "./operations-types";
import { plantingAge, seasonForObservation } from "./planting-age";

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
};

const conditionLabels: Record<Inspection["condition"], string> = {
  baik: "Baik",
  "perlu-perhatian": "Perlu perhatian",
  kritis: "Kritis",
};

const plotLabels: Record<Plot["status"], string> = {
  organik: "Organik",
  konversi: "Konversi",
  "belum-diverifikasi": "Belum diverifikasi",
};

const dateFormatter = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthFormatter = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const numberFormatter = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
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

function FieldIcon({ name }: { name: "calendar" | "camera" | "pin" | "search" | "plus" | "close" | "map" | "chevron" }) {
  const paths = {
    calendar: "M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
    camera: "M4 6h4l2-2h4l2 2h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
    pin: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Zm-8 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
    search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4",
    plus: "M12 5v14m-7-7h14",
    close: "m6 6 12 12M18 6 6 18",
    chevron: "m7 10 5 5 5-5",
    map: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15",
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

function FieldEmpty({ icon, title, help, children }: {
  icon: "calendar" | "camera" | "pin";
  title: string;
  help: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><FieldIcon name={icon} /></div>
      <h3>{title}</h3>
      <p>{help}</p>
      {children}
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
    return `${event.type === "tanam" ? "Tanam" : "Panen"} · ${plots.get(event.season.plotId)?.name ?? "Petak"}`;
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
              <thead><tr><th scope="col">Petak</th><th scope="col">Tanggal tanam</th><th scope="col">Perkiraan panen</th><th scope="col">Fase</th><th scope="col">Umur tanaman</th></tr></thead>
              <tbody>
                {[...seasons].sort((first, second) => second.startDate.localeCompare(first.startDate)).map((season) => (
                  <tr key={season.id}>
                    <td><button className="record-link" type="button" onClick={() => onEntry(season)}>{plots.get(season.plotId)?.name ?? "Petak"}</button></td>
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

function InspectionHistory({ inspections, plots, onEntry }: {
  inspections: Inspection[];
  plots: Map<string, Plot>;
  onEntry: (inspection: Inspection) => void;
}) {
  const [query, setQuery] = useState("");
  const [condition, setCondition] = useState("");
  const [limit, setLimit] = useState(12);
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
              <thead><tr><th scope="col">Petak</th><th scope="col">Tanggal</th><th scope="col">Kondisi</th><th scope="col">Catatan</th><th scope="col">Foto</th></tr></thead>
              <tbody>
                {visible.slice(0, limit).map((inspection) => (
                  <tr key={inspection.id}>
                    <td><button className="record-link" type="button" onClick={() => onEntry(inspection)}>{plots.get(inspection.plotId)?.name ?? "Petak"}</button></td>
                    <td>{displayDate(inspection.date)}</td>
                    <td><StateBadge tone={conditionTone(inspection.condition)}>{conditionLabels[inspection.condition]}</StateBadge></td>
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

function hasPin(plot: Plot) {
  return plot.latitude !== null && plot.longitude !== null;
}

function PlotMap({ registry, onOpenPlots, onEditPlot }: {
  registry: Registry;
  onOpenPlots?: () => void;
  onEditPlot?: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [embedId, setEmbedId] = useState("");
  const match = query.trim().toLocaleLowerCase("id-ID");
  const names = new Map(registry.farmers.map((farmer) => [farmer.id, farmer.name]));
  const visible = registry.plots.filter((plot) => {
    const text = [plot.name, plot.code, plot.village, plot.district, names.get(plot.farmerId)].join(" ").toLocaleLowerCase("id-ID");
    return (!pinnedOnly || hasPin(plot)) && text.includes(match);
  });
  const selected = visible.find((plot) => plot.id === selectedId) ?? visible.find(hasPin) ?? visible[0];
  const coordinates = selected && hasPin(selected) ? `${selected.latitude},${selected.longitude}` : "";
  const encodedCoordinates = encodeURIComponent(coordinates);
  const showEmbed = !!coordinates && selected?.id === embedId;

  return (
    <div className="ops-map-layout">
      <section className="data-panel ops-map-panel" aria-labelledby="field-pins-heading">
        <div className="panel-heading">
          <div><h2 id="field-pins-heading">Lokasi petak</h2><p>{registry.plots.filter(hasPin).length} dari {registry.plots.length} petak punya koordinat</p></div>
        </div>
        <div className="filters">
          <label className="search-input">
            <FieldIcon name="search" />
            <input aria-label="Cari petak" placeholder="Cari petak atau wilayah" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <label className="field ops-pin-filter">
            <input type="checkbox" checked={pinnedOnly} onChange={(event) => setPinnedOnly(event.target.checked)} />
            Hanya petak dengan koordinat
          </label>
        </div>
        {visible.length ? (
          <div className="ops-pin-list">
            {visible.map((plot) => (
              <button className={"ops-pin" + (selected?.id === plot.id ? " is-selected" : "")} type="button" key={plot.id} aria-pressed={selected?.id === plot.id} onClick={() => { setSelectedId(plot.id); setEmbedId(""); }}>
                <span className="stat-icon tone-green"><FieldIcon name="pin" /></span>
                <span><strong>{plot.name}</strong><small>{plot.village}, {plot.district}</small></span>
                <StateBadge tone={hasPin(plot) ? "status-ok" : "status-muted"}>{hasPin(plot) ? "Ada pin" : "Belum ada pin"}</StateBadge>
              </button>
            ))}
          </div>
        ) : (
          <FieldEmpty
            icon="pin"
            title={registry.plots.length ? "Petak tidak ditemukan" : "Belum ada lokasi"}
            help={registry.plots.length ? "Coba ubah kata kunci atau filter." : "Simpan koordinat saat menambah atau mengedit petak."}
          >
            {!registry.plots.length && onOpenPlots && <button className="button button-secondary" type="button" onClick={onOpenPlots}>Buka data lahan</button>}
          </FieldEmpty>
        )}
      </section>
      <section className="data-panel" aria-label="Detail lokasi petak">
        <div className="panel-heading">
          <div>
            <h2>{selected?.name ?? "Pratinjau peta"}</h2>
            <p>{selected ? `${selected.code} · ${selected.village}, ${selected.district}` : "Pilih petak untuk melihat lokasi."}</p>
          </div>
          {selected && <StateBadge tone={selected.status === "organik" ? "status-ok" : selected.status === "konversi" ? "status-pending" : "status-muted"}>{plotLabels[selected.status]}</StateBadge>}
        </div>
        {showEmbed ? (
          <iframe
            className="ops-map-frame"
            loading="lazy"
            referrerPolicy="no-referrer"
            title={`Peta lokasi ${selected?.name ?? "petak"}`}
            src={`https://maps.google.com/maps?q=${encodedCoordinates}&z=17&output=embed`}
          />
        ) : (
          <FieldEmpty
            icon="pin"
            title={coordinates ? "Pin siap dibuka" : selected ? "Koordinat belum dicatat" : "Pilih lokasi petak"}
            help={coordinates ? "Lihat pin atau gunakan Google Maps untuk menuju petak." : selected ? "Tambahkan titik GPS di data lahan untuk menampilkan petak ini." : "Lokasi petak akan tampil di sini setelah kamu memilihnya."}
          >
            {coordinates && selected && (
              <button className="button button-secondary" type="button" onClick={() => setEmbedId(selected.id)}><FieldIcon name="map" /> Tampilkan peta</button>
            )}
          </FieldEmpty>
        )}
        {selected && (
          <div className="ops-map-actions">
            <div><strong>{names.get(selected.farmerId) ?? "Pengelola belum tersedia"}</strong><p>{coordinates ? [selected.latitude, selected.longitude].map((value) => numberFormatter.format(value ?? 0)).join(" · ") : "Koordinat belum tersedia"}</p></div>
            {coordinates ? (
              <div className="ops-map-links">
                <a className="button button-secondary" href={`https://www.google.com/maps/search/?api=1&query=${encodedCoordinates}`} target="_blank" rel="noopener noreferrer">Buka pin</a>
                <a className="button button-primary" href={`https://www.google.com/maps/dir/?api=1&destination=${encodedCoordinates}`} target="_blank" rel="noopener noreferrer">Petunjuk arah</a>
              </div>
            ) : onEditPlot && <button className="button button-primary" type="button" onClick={() => onEditPlot(selected.id)}>Isi koordinat</button>}
          </div>
        )}
      </section>
    </div>
  );
}

const allowedPhotos = ["image/jpeg", "image/png", "image/webp"];
const maxPhotoSize = 5 * 1024 * 1024;

function EntryForm({
  editor, plots, seasons, today, busy, error, onClose, onSubmit,
}: {
  editor: Editor;
  plots: Plot[];
  seasons: Season[];
  today: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (values: object | FormData) => Promise<void>;
}) {
  const season = editor.entry && "stage" in editor.entry ? editor.entry : undefined;
  const inspection = editor.entry && "condition" in editor.entry ? editor.entry : undefined;
  const [plotId, setPlotId] = useState(editor.entry?.plotId ?? "");
  const [startDate, setStartDate] = useState(season?.startDate ?? today);
  const [date, setDate] = useState(inspection?.date ?? today);
  const [condition, setCondition] = useState<Inspection["condition"]>(inspection?.condition ?? "baik");
  const [finding, setFinding] = useState<InspectionFinding>(inspection?.finding ?? "umum");
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const [removePhoto, setRemovePhoto] = useState(false);
  const [fileError, setFileError] = useState("");
  const isSeason = editor.kind === "seasons";
  const showRecommendations = !!plotId && !!date;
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
    if (isSeason) {
      const expectedKg = String(values.get("expectedKg") ?? "").trim();
      await onSubmit({ ...Object.fromEntries(values), expectedKg: expectedKg === "" ? null : Number(expectedKg) });
    } else {
      if (file) values.set("photo", file);
      if (removePhoto) values.set("removePhoto", "true");
      await onSubmit(values);
    }
  }

  return (
    <form onSubmit={submit} className="ops-modal-form">
      <div className="form-grid">
        <label className="field field-wide">
          Petak
          <select required autoFocus name="plotId" value={plotId} onChange={(event) => setPlotId(event.target.value)}>
            <option value="">Pilih petak</option>
            {plots.map((plot) => <option key={plot.id} value={plot.id}>{plot.name} · {plot.code}</option>)}
          </select>
        </label>
        {isSeason ? (
          <>
            <label className="field">Tanggal tanam
              <input type="date" required name="startDate" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
            </label>
            <label className="field">Perkiraan panen (opsional)
              <input type="date" name="expectedHarvestDate" min={startDate || undefined} defaultValue={season?.expectedHarvestDate ?? ""} />
            </label>
            <label className="field">Potensi hasil musim ini (kg)
              <input type="number" name="expectedKg" min="0" step="any" inputMode="decimal" defaultValue={season?.expectedKg ?? ""} />
            </label>
            <label className="field field-wide">Fase tanaman
              <select name="stage" defaultValue={season?.stage ?? "persiapan"}>
                {Object.entries(STAGE_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
          </>
        ) : (
          <>
            <label className="field">Tanggal pengamatan
              <input type="date" required name="date" value={date} onChange={(event) => setDate(event.target.value)} />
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
            <div className={showRecommendations ? "field-wide" : "sr-only"} aria-live="polite">
              {showRecommendations && (
                <ObservationRecommendations
                  date={date}
                  season={seasonForObservation(seasons, plotId, date)}
                  condition={condition}
                  finding={finding}
                />
              )}
            </div>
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
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button button-secondary" type="button" onClick={onClose} disabled={busy}>Batal</button>
        <button className="button button-primary" type="submit" disabled={busy || !!fileError}>{busy ? "Menyimpan…" : "Simpan data"}</button>
      </div>
    </form>
  );
}

function EntryDetails({ entry, plot, seasons, today, onEditPlot }: {
  entry: Entry;
  plot?: Plot;
  seasons: Season[];
  today: string;
  onEditPlot?: (id: string) => void;
}) {
  return (
    <div className="dialog-detail">
      <dl className="detail-grid">
        <div className="detail-item"><dt>Petak</dt><dd><PlotLink plot={plot} onEdit={onEditPlot} /></dd></div>
        {"stage" in entry ? (
          <>
            <div className="detail-item"><dt>Tanggal tanam</dt><dd>{displayDate(entry.startDate)}</dd></div>
            <div className="detail-item"><dt>Perkiraan panen</dt><dd>{displayDate(entry.expectedHarvestDate)}</dd></div>
            <div className="detail-item"><dt>Potensi hasil</dt><dd>{entry.expectedKg == null ? "Belum diisi" : new Intl.NumberFormat("id-ID").format(entry.expectedKg) + " kg"}</dd></div>
            <div className="detail-item"><dt>Umur tanaman</dt><dd>{plantingAge(entry, today)}</dd></div>
            <div className="detail-item"><dt>Fase</dt><dd><StateBadge tone={stageTone(entry.stage)}>{STAGE_LABELS[entry.stage]}</StateBadge></dd></div>
          </>
        ) : (
          <>
            <div className="detail-item"><dt>Tanggal pengamatan</dt><dd>{displayDate(entry.date)}</dd></div>
            <div className="detail-item"><dt>Kondisi</dt><dd><StateBadge tone={conditionTone(entry.condition)}>{conditionLabels[entry.condition]}</StateBadge></dd></div>
            {entry.finding && <div className="detail-item field-wide"><dt>Temuan utama</dt><dd>{FINDING_LABELS[entry.finding]}</dd></div>}
          </>
        )}
        {entry.notes && <div className="detail-item field-wide"><dt>Catatan</dt><dd>{entry.notes}</dd></div>}
      </dl>
      {"condition" in entry && (
        <ObservationRecommendations
          date={entry.date}
          season={seasonForObservation(seasons, entry.plotId, entry.date)}
          condition={entry.condition}
          finding={entry.finding ?? "umum"}
        />
      )}
      {"photoUrl" in entry && entry.photoUrl && (
        <a className="ops-photo-lightbox" href={entry.photoUrl} target="_blank" rel="noopener noreferrer" aria-label="Buka foto pengamatan ukuran penuh">
          <img className="ops-photo-preview" src={entry.photoUrl} alt={`Kondisi ${plot?.name ?? "petak"} pada ${displayDate(entry.date)}`} />
        </a>
      )}
    </div>
  );
}

export function FieldOperations({ view, registry, monitoring, onSave, onDelete, onOpenPlots, onEditPlot }: FieldOperationsProps) {
  const [editor, setEditor] = useState<Editor>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const today = jakartaToday();
  const plots = new Map(registry.plots.map((plot) => [plot.id, plot]));
  const isCalendar = view === "kalender";
  const currentKind = isCalendar ? "seasons" : "inspections";
  const activeEditor = editor && editor.kind === currentKind && view !== "peta" ? editor : undefined;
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

  const title = isCalendar ? "Kalender budidaya" : view === "kondisi" ? "Kondisi lahan" : "Peta lahan";
  const description = isCalendar ? "Pantau jadwal tanam, fase tanaman, dan perkiraan panen." : view === "kondisi" ? "Catat temuan dan dokumentasikan kondisi setiap petak." : "Temukan petak dan buka petunjuk arah dari koordinat lapangan.";

  return (
    <div className="operations">
      <div className="page-heading">
        <div><h1>{title}</h1><p>{description}</p></div>
        {view !== "peta" && (
          registry.plots.length ? (
            <button className="button button-primary" type="button" onClick={() => selectEditor({ kind: currentKind, mode: "edit" })}>
              <FieldIcon name="plus" /> {isCalendar ? "Tambah musim tanam" : "Catat pengamatan"}
            </button>
          ) : onOpenPlots ? (
            <button className="button button-secondary" type="button" onClick={onOpenPlots}>Buka data lahan</button>
          ) : null
        )}
      </div>
      {isCalendar ? (
        <CropCalendar seasons={monitoring.seasons} plots={plots} today={today} onEntry={(entry) => selectEditor({ kind: "seasons", mode: "detail", entry })} />
      ) : view === "kondisi" ? (
        <InspectionHistory inspections={monitoring.inspections} plots={plots} onEntry={(entry) => selectEditor({ kind: "inspections", mode: "detail", entry })} />
      ) : <PlotMap registry={registry} onOpenPlots={onOpenPlots} onEditPlot={onEditPlot} />}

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
                plots={registry.plots}
                seasons={monitoring.seasons}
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
                  today={today}
                  onEditPlot={onEditPlot ? (id) => { closeEditor(); onEditPlot(id); } : undefined}
                />
                <div className="dialog-actions">
                  <button className="button danger-button" type="button" onClick={() => selectEditor({ ...activeEditor, mode: "delete" })}>Hapus</button>
                  <button className="button button-primary" type="button" onClick={() => selectEditor({ ...activeEditor, mode: "edit" })}>Edit data</button>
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
