import { useId } from "react";
import type { Inspection, Season } from "./operations-types";
import "./inspection-damage-chart.css";

const fullDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
const frame = { left: 39, right: 348, top: 12, bottom: 107 };

export function InspectionDamageChart({ inspections, season, harvestDate }: {
  inspections: Inspection[];
  season?: Season;
  harvestDate?: string;
}) {
  const heading = useId();
  // Monitoring supplies the newest record first when observations share a date.
  const readings = inspections.slice().reverse().flatMap(({ id, date, damagePct }) => {
    const time = Date.parse(date);
    return typeof damagePct === "number" && Number.isFinite(damagePct) && Number.isFinite(time) ? [{ id, time, damagePct }] : [];
  }).sort((first, second) => first.time - second.time);
  const latest = readings.at(-1);
  const previous = readings.at(-2);
  const harvest = Date.parse(harvestDate || season?.expectedHarvestDate || "");
  const harvestLabel = harvestDate ? "Panen tercatat" : "Perkiraan panen";
  const planting = Date.parse(season?.startDate ?? "");
  const boundaries = [readings[0]?.time, latest?.time, planting, harvest]
    .filter((time): time is number => typeof time === "number" && Number.isFinite(time));
  const start = Math.min(...boundaries);
  const end = Math.max(...boundaries);
  const change = latest && previous ? latest.damagePct - previous.damagePct : null;
  const chartX = (time: number) => start === end ? (frame.left + frame.right) / 2 : frame.left + (frame.right - frame.left) * (time - start) / (end - start);
  const chartY = (damage: number) => frame.bottom - (frame.bottom - frame.top) * damage / 100;
  const hasHarvest = Number.isFinite(harvest);
  const changeLabel = change === null ? "Perlu dua pengamatan" : number.format(Math.abs(change)) === "0"
    ? "Tetap" : `${change > 0 ? "Naik" : "Turun"} ${number.format(Math.abs(change))} poin persentase`;

  return (
    <section className="inspection-damage-chart field-wide" aria-labelledby={heading}>
      <h3 id={heading}>Grafik kerusakan tanaman</h3>
      {(latest || hasHarvest) && (
        <dl className="inspection-damage-summary">
          {latest && (
            <>
              <div><dt>Pengamatan terakhir</dt><dd>{number.format(latest.damagePct)}% <small>· {fullDate.format(latest.time)}</small></dd></div>
              <div><dt>Perubahan terakhir</dt><dd>{changeLabel}</dd></div>
            </>
          )}
          {hasHarvest && <div><dt>{harvestLabel}</dt><dd>{fullDate.format(harvest)}</dd></div>}
        </dl>
      )}
      {latest ? (
        <>
          <svg className="inspection-damage-plot" viewBox="0 0 360 133" aria-hidden="true">
            {[100, 75, 50, 25, 0].map((tick) => (
              <g key={tick}>
                <line x1={frame.left} y1={chartY(tick)} x2={frame.right} y2={chartY(tick)} />
                <text x={frame.left - 6} y={chartY(tick)} textAnchor="end" dominantBaseline="central">{tick}%</text>
              </g>
            ))}
            {hasHarvest && <line className="inspection-damage-harvest" x1={chartX(harvest)} x2={chartX(harvest)} y1={frame.top} y2={frame.bottom} />}
            {readings.length > 1 && <polyline points={readings.map(({ time, damagePct }) => `${chartX(time)},${chartY(damagePct)}`).join(" ")} />}
            {readings.map(({ id, time, damagePct }) => (
              <circle key={id} cx={chartX(time)} cy={chartY(damagePct)} r={id === latest.id ? 5 : 3.5} />
            ))}
            {start === end ? (
              <text x={chartX(start)} y="126" textAnchor="middle">{shortDate.format(start)}</text>
            ) : (
              <>
                <text x={frame.left} y="126">{shortDate.format(start)}</text>
                <text x={frame.right} y="126" textAnchor="end">{shortDate.format(end)}</text>
              </>
            )}
          </svg>
          {hasHarvest && <p className="inspection-damage-chart-legend"><span aria-hidden="true" /> {harvestLabel}</p>}
          <details className="inspection-damage-data">
            <summary>Lihat data grafik</summary>
            <ul>
              {readings.map(({ id, time, damagePct }) => <li key={id}><time dateTime={new Date(time).toISOString().slice(0, 10)}>{fullDate.format(time)}</time> <strong>{number.format(damagePct)}%</strong></li>)}
            </ul>
          </details>
        </>
      ) : <p>Belum ada pengamatan dengan persentase kerusakan.</p>}
    </section>
  );
}
