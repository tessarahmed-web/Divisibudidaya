import { editable } from "./gas-api";
import { useId } from "react";
import { isActiveSeason, STAGE_LABELS } from "./operations-types";
import type { Monitoring, Plot, Season } from "./operations-types";
import "./plot-season-panel.css";

const days = new Intl.NumberFormat("id-ID");
const weight = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const dates = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function plotSeasonHref(plotId: string, action?: "new" | { seasonId: string }) {
  const params = new URLSearchParams({ plotId });
  if (action === "new") params.set("new", "1");
  else if (action) params.set("seasonId", action.seasonId);
  return "#kalender?" + params;
}

function formatDate(date: string) {
  return dates.format(new Date(date + "T00:00:00Z"));
}

function SeasonDate({ label, date }: { label: string; date?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{date ? <time dateTime={date}>{formatDate(date)}</time> : "Belum dicatat"}</dd>
    </div>
  );
}

function SeasonRow({ season, harvestDate, onNavigate }: { season: Season; harvestDate?: string; onNavigate: () => void }) {
  const variety = season.variety?.trim();
  const status = isActiveSeason(season) ? "status-pending" : season.stage === "selesai" ? "status-ok" : "status-muted";
  return (
    <li className="plot-season-row">
      <div className="plot-season-row-heading">
        <div>
          <strong>{variety || "Varietas belum dicatat"}</strong>
          {season.varietyDays != null && <small>{days.format(season.varietyDays)} hari umur varietas</small>}
        </div>
        <span className={"status-badge " + status}>{STAGE_LABELS[season.stage]}</span>
      </div>
      <div className="plot-season-row-details">
        <dl className="plot-season-dates">
          <SeasonDate label="Tanggal tanam" date={season.startDate} />
          <SeasonDate label="Perkiraan panen" date={season.expectedHarvestDate} />
          {season.expectedKg != null && <div><dt>Potensi hasil</dt><dd>{weight.format(season.expectedKg)} kg</dd></div>}
          {harvestDate && <SeasonDate label="Panen terakhir" date={harvestDate} />}
        </dl>
        <a className="button button-secondary plot-season-small" href={plotSeasonHref(season.plotId, { seasonId: season.id })}
          aria-label={`Buka musim tanam ${formatDate(season.startDate)}${variety ? `, ${variety}` : ""}`} onClick={onNavigate}>
          Buka musim
        </a>
      </div>
    </li>
  );
}

export function PlotSeasonPanel({ plot, monitoring, loading, onNavigate }: {
  plot: Plot;
  monitoring?: Monitoring;
  loading: boolean;
  onNavigate: () => void;
}) {
  const headingId = useId();
  const seasons = (monitoring?.seasons ?? [])
    .filter((season) => season.plotId === plot.id)
    .sort((first, second) => second.startDate.localeCompare(first.startDate));
  const harvestDates = new Map<string, string>();
  for (const harvest of monitoring?.harvests ?? []) {
    if (harvest.plotId !== plot.id || !harvest.seasonId || harvest.actualKg == null) continue;
    if (harvest.date > (harvestDates.get(harvest.seasonId) ?? "")) {
      harvestDates.set(harvest.seasonId, harvest.date);
    }
  }
  return (
    <section className="plot-season-panel" aria-labelledby={headingId}>
      <div className="plot-season-panel-heading">
        <h3 id={headingId}>Musim tanam</h3>
        <a className="button button-primary plot-season-small" hidden={!editable()} href={plotSeasonHref(plot.id, "new")} onClick={onNavigate}>
          Tambah musim tanam
        </a>
      </div>
      {seasons.length ? (
        <ul className="plot-season-list">
          {seasons.map((season) => <SeasonRow key={season.id} season={season} harvestDate={harvestDates.get(season.id)} onNavigate={onNavigate} />)}
        </ul>
      ) : (
        <p className="plot-season-empty">{loading ? "Memuat musim tanam…" : monitoring ? "Belum ada musim tanam untuk petak ini." : "Data musim tanam belum tersedia."}</p>
      )}
    </section>
  );
}
