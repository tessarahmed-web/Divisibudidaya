import { useEffect, useMemo, useRef, useState } from "react";
import type { LatLngTuple, Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Monitoring, Plot, Registry } from "./operations-types";
import { DEFAULT_PRODUCTIVITY_RADIUS_KM, nearbyProductivity, plotProductivity } from "./plot-productivity";
import type { PlotProductivity } from "./plot-productivity";
import { PlotProductivityTrend, productivityDate, productivityWeight } from "./plot-productivity-trend";

type Pin = { plot: Plot; point: LatLngTuple; productivity: PlotProductivity };
type ActiveMap = { leaflet: typeof import("leaflet"); map: LeafletMap };

function coordinates(plot: Plot): LatLngTuple | undefined {
  return plot.latitude != null && plot.longitude != null && Number.isFinite(plot.latitude) && Number.isFinite(plot.longitude)
    && Math.abs(plot.latitude) <= 90 && Math.abs(plot.longitude) <= 180
    ? [plot.latitude, plot.longitude] : undefined;
}

function ProductivityMapCanvas({ pins, selectedId, radius, onSelect }: {
  pins: Pin[];
  selectedId: string;
  radius: number;
  onSelect: (id: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<ActiveMap>();
  const [tileIssue, setTileIssue] = useState(false);
  const [mapIssue, setMapIssue] = useState(false);
  const selected = pins.find(({ plot }) => plot.id === selectedId);
  const latitude = selected?.point[0];
  const longitude = selected?.point[1];

  useEffect(() => {
    const container = element.current;
    if (!container) return;
    let disposed = false;
    let map: LeafletMap | undefined;
    import("leaflet").then((leaflet) => {
      if (disposed) return;
      map = leaflet.map(container, { scrollWheelZoom: false });
      leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).on("tileerror", () => setTileIssue(true)).addTo(map);
      setActive({ leaflet, map });
    }).catch(() => { if (!disposed) setMapIssue(true); });
    return () => { disposed = true; map?.remove(); };
  }, []);

  useEffect(() => {
    if (!active) return;
    const { leaflet, map } = active;
    const layer = leaflet.layerGroup().addTo(map);
    for (const { plot, point, productivity } of pins) {
      const latest = productivity.latest;
      const title = `${plot.name} · ${latest ? productivityWeight(latest.kgPerHa) + " kg/ha" : "hasil belum tersedia"}`;
      const label = document.createElement("span");
      label.className = "productivity-pin-label" + (latest ? " has-yield" : "") + (plot.id === selectedId ? " is-selected" : "");
      label.textContent = latest ? productivityWeight(latest.kgPerHa) : "—";
      leaflet.marker(point, {
        title, alt: title,
        icon: leaflet.divIcon({ className: "productivity-map-marker", html: label, iconSize: [70, 30], iconAnchor: [35, 15] }),
        zIndexOffset: plot.id === selectedId ? 500 : 0,
      }).on("click", () => onSelect(plot.id)).addTo(layer);
    }
    return () => { layer.remove(); };
  }, [active, pins, selectedId, onSelect]);

  useEffect(() => {
    if (!active || latitude === undefined || longitude === undefined) return;
    const { leaflet, map } = active;
    map.fitBounds(leaflet.latLng(latitude, longitude).toBounds(radius * 2000), {
      padding: [22, 22], maxZoom: 15, animate: false,
    });
    const circle = leaflet.circle([latitude, longitude], {
      radius: radius * 1000, color: "#286748", weight: 2, dashArray: "6 5", fillOpacity: 0.12, interactive: false,
    }).addTo(map);
    return () => { circle.remove(); };
  }, [active, latitude, longitude, radius]);

  function fitAllPins() {
    active?.map.fitBounds(pins.map(({ point }) => point), { padding: [45, 38], maxZoom: 15, animate: false });
  }

  useEffect(() => {
    if (!active || latitude !== undefined) return;
    active.map.fitBounds(pins.map(({ point }) => point), { padding: [45, 38], maxZoom: 15, animate: false });
  }, [active, latitude, pins]);

  return (
    <>
      <div className="productivity-map-surface">
        <div ref={element} className="productivity-map-canvas" role="region" aria-label="Peta produktivitas petak" />
        <button className="button button-secondary productivity-map-fit" type="button" onClick={fitAllPins} disabled={!active}>Lihat semua titik</button>
      </div>
      {(tileIssue || mapIssue) && <p className="productivity-map-note">Peta dasar belum termuat sepenuhnya. Data petak tersedia di tabel.</p>}
      <p className="productivity-map-key"><span><i /> Hasil terbaru (kg/ha)</span><span><i /> Hasil belum tersedia</span></p>
    </>
  );
}

export function PlotProductivityMap({ registry, monitoring, onOpenPlots, onEditPlot }: {
  registry: Registry;
  monitoring: Monitoring;
  onOpenPlots?: () => void;
  onEditPlot?: (id: string) => void;
}) {
  const [chosenId, setChosenId] = useState("");
  const [radius, setRadius] = useState(DEFAULT_PRODUCTIVITY_RADIUS_KM);
  const [search, setSearch] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const productivity = useMemo(() => new Map(registry.plots.map((plot) => [plot.id, plotProductivity(plot, monitoring)])), [registry.plots, monitoring]);
  const pins = useMemo(() => registry.plots.flatMap((plot) => {
    const point = coordinates(plot);
    const yieldData = productivity.get(plot.id);
    return point && yieldData ? [{ plot, point, productivity: yieldData }] : [];
  }), [registry.plots, productivity]);
  const selected = registry.plots.find((plot) => plot.id === chosenId)
    ?? pins.find((pin) => pin.productivity.latest)?.plot ?? pins[0]?.plot ?? registry.plots[0];
  const selectedStats = selected && productivity.get(selected.id);
  const latest = selectedStats?.latest;
  const area = selected ? nearbyProductivity(selected, registry.plots, productivity, radius) : undefined;
  const point = selected && coordinates(selected);
  const routePosition = point ? encodeURIComponent(point.join(",")) : "";
  const searchTerm = search.trim().toLocaleLowerCase("id-ID");
  const managerNames = new Map(registry.farmers.map((farmer) => [farmer.id, farmer.name]));
  const listedPlots = registry.plots.filter((plot) => (!pinnedOnly || coordinates(plot)) &&
    [plot.name, plot.code, plot.village, plot.district, managerNames.get(plot.farmerId)].join(" ").toLocaleLowerCase("id-ID").includes(searchTerm));

  return (
    <div className="productivity-map-layout">
      <section className="data-panel productivity-map-panel">
        <div className="panel-heading">
          <div>
            <h2>Produktivitas di peta</h2>
            <p>{pins.length} dari {registry.plots.length} petak memiliki koordinat.</p>
          </div>
        </div>
        {selected ? (
          <div className="productivity-map-content">
            <div className="productivity-map-controls">
              <label className="field">Petak acuan
                <select value={selected.id} onChange={(event) => setChosenId(event.target.value)}>
                  {registry.plots.map((plot) => <option key={plot.id} value={plot.id}>{plot.name} · {plot.code}</option>)}
                </select>
              </label>
              <label className="field">Radius pembanding
                <select value={radius} onChange={(event) => setRadius(Number(event.target.value))} disabled={!point}>
                  {[1, 2, 5, 10].map((km) => <option key={km} value={km}>{km} km</option>)}
                </select>
              </label>
            </div>
            {pins.length > 0 && <ProductivityMapCanvas pins={pins} selectedId={selected.id} radius={radius} onSelect={setChosenId} />}
            <div className="productivity-map-metrics">
              <div><span>Hasil terbaru · {selected.name}</span><strong>{latest ? `${productivityWeight(latest.kgPerHa)} kg/ha` : "Belum ada hasil"}</strong>
                {latest && <small>{productivityDate(latest.date)}{latest.variety ? ` · ${latest.variety}` : ""}</small>}</div>
              <div><span>Rata-rata dalam radius {radius} km</span><strong>{area?.averageKgPerHa != null ? `${productivityWeight(area.averageKgPerHa)} kg/ha` : "Belum ada pembanding"}</strong>
                <small>{point ? `${area?.plotCount ?? 0} petak dengan hasil timbang` : "Koordinat petak acuan belum tersedia"}</small></div>
            </div>
            <div className="productivity-map-actions">
              <p>Rata-rata area memakai hasil terbaru dari tiap petak dalam radius dan dihitung berdasarkan total netto dibagi total luasnya.</p>
              {point ? (
                <div className="productivity-map-location-links">
                  <a className="button button-secondary" href={`https://www.google.com/maps/search/?api=1&query=${routePosition}`} target="_blank" rel="noopener noreferrer">Buka pin</a>
                  <a className="button button-secondary" href={`https://www.google.com/maps/dir/?api=1&destination=${routePosition}`} target="_blank" rel="noopener noreferrer">Petunjuk arah</a>
                </div>
              ) : onEditPlot && <button className="button button-secondary" type="button" onClick={() => onEditPlot(selected.id)}>Isi koordinat</button>}
            </div>
            {selectedStats && <PlotProductivityTrend key={selected.id} productivity={selectedStats} />}
          </div>
        ) : (
          <div className="empty-state">
            <h3>Belum ada petak</h3>
            <p>Daftarkan petak dan simpan koordinatnya untuk menampilkannya di peta.</p>
            {onOpenPlots && <button type="button" className="button button-secondary" onClick={onOpenPlots}>Buka Data Lahan</button>}
          </div>
        )}
      </section>
      {registry.plots.length > 0 && (
        <section className="data-panel">
          <div className="panel-heading"><div><h2>Produktivitas tiap petak</h2><p>Hasil tercatat terbaru untuk setiap petak, berdasarkan berat netto.</p></div></div>
          <div className="productivity-table-filters">
            <label className="field">Cari petak
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nama petak atau wilayah" />
            </label>
            <label><input type="checkbox" checked={pinnedOnly} onChange={(event) => setPinnedOnly(event.target.checked)} /> Hanya petak dengan koordinat</label>
          </div>
          <div className="table-scroll">
            <table className="productivity-history-table">
              <thead><tr><th scope="col">Petak</th><th scope="col">Koordinat</th><th scope="col">Panen terakhir</th><th scope="col">Produktivitas</th></tr></thead>
              <tbody>{listedPlots.map((plot) => {
                const result = productivity.get(plot.id)?.latest;
                const pin = coordinates(plot);
                return (
                  <tr key={plot.id} className={plot.id === selected?.id ? "productivity-selected-row" : undefined}>
                    <td><button className="record-link" type="button" aria-pressed={plot.id === selected?.id} onClick={() => setChosenId(plot.id)}>{plot.name}</button><small>{plot.village}, {plot.district}</small></td>
                    <td>{pin ? `${pin[0].toFixed(5)}, ${pin[1].toFixed(5)}` : "Belum dicatat"}</td>
                    <td>{result ? productivityDate(result.date) : "—"}</td>
                    <td>{result ? `${productivityWeight(result.kgPerHa)} kg/ha` : "—"}</td>
                  </tr>
                );
              })}{!listedPlots.length && <tr><td colSpan={4}>Petak tidak ditemukan.</td></tr>}</tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
