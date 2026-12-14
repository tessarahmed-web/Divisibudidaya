import type { PlotProductivity } from "./plot-productivity";
import "./plot-productivity.css";

const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const day = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function productivityDate(value: string) {
  return day.format(new Date(`${value}T00:00:00Z`));
}

export function productivityWeight(value: number) {
  return number.format(value);
}

export function PlotProductivityTrend({ productivity }: { productivity: PlotProductivity }) {
  const { latest, previous, periods, changeKgPerHa } = productivity;
  if (!latest) {
    return (
      <div className="productivity-trend">
        <h3>Tren produktivitas</h3>
        <p>Belum ada hasil timbang lengkap yang bisa dihitung untuk petak ini.</p>
      </div>
    );
  }

  const recent = periods.slice(-12);
  const left = 57;
  const right = 514;
  const top = 15;
  const bottom = 138;
  const max = Math.max(1, ...recent.map((period) => period.kgPerHa));
  const x = (index: number) => left + (right - left) * index / Math.max(1, recent.length - 1);
  const y = (value: number) => bottom - (bottom - top) * value / max;
  const signedChange = changeKgPerHa == null ? "" : `${changeKgPerHa > 0 ? "+" : ""}${number.format(changeKgPerHa)} kg/ha`;

  return (
    <div className="productivity-trend">
      <div className="productivity-trend-heading">
        <div><h3>Tren produktivitas</h3><p>Berat netto per hektare menurut musim panen.</p></div>
        {previous && changeKgPerHa != null && <span className="productivity-change">{signedChange} dari panen sebelumnya</span>}
      </div>
      {recent.length > 1 && (
        <svg className="productivity-trend-chart" viewBox="0 0 530 179" role="img"
          aria-label={`Tren produktivitas dari ${productivityDate(recent[0].date)} hingga ${productivityDate(latest.date)}`}>
          {[0, max / 2, max].map((tick) => (
            <g key={tick} className="productivity-axis">
              <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} />
              <text x={left - 7} y={y(tick) + 4} textAnchor="end">{number.format(tick)}</text>
            </g>
          ))}
          <polyline points={recent.map((period, index) => `${x(index)},${y(period.kgPerHa)}`).join(" ")} />
          {recent.map((period, index) => (
            <circle key={period.id} cx={x(index)} cy={y(period.kgPerHa)} r={index === recent.length - 1 ? 5 : 4}>
              <title>{productivityDate(period.date)} · {productivityWeight(period.kgPerHa)} kg/ha</title>
            </circle>
          ))}
          <text className="productivity-axis" x={left} y={bottom + 24}>{productivityDate(recent[0].date)}</text>
          <text className="productivity-axis" x={right} y={bottom + 24} textAnchor="end">{productivityDate(latest.date)}</text>
        </svg>
      )}
      <details className="productivity-history" open={!previous}>
        <summary>Riwayat panen ({periods.length})</summary>
        <div className="table-scroll">
          <table className="productivity-history-table">
            <thead><tr><th scope="col">Tanggal panen</th><th scope="col">Varietas</th><th scope="col">Netto</th><th scope="col">Produktivitas</th></tr></thead>
            <tbody>{periods.slice().reverse().map((period) => (
              <tr key={period.id}>
                <td>{productivityDate(period.date)}<small>{period.recordCount} hasil timbang</small></td>
                <td>{period.variety ?? "—"}</td>
                <td>{productivityWeight(period.netKg)} kg</td>
                <td><strong>{productivityWeight(period.kgPerHa)} kg/ha</strong></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
