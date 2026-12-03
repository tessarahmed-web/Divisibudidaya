import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { jakartaToday } from "./operations-types";
import type { Monitoring, Registry } from "./operations-types";

async function readReportData<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error("Data laporan belum bisa dimuat. Coba lagi.");
  return response.json() as Promise<T>;
}

export function CultivationReportControl() {
  const [period, setPeriod] = useState(() => jakartaToday().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const downloading = useRef(false);

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (downloading.current) return;
    if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      setError("Pilih bulan laporan.");
      return;
    }
    downloading.current = true;
    setBusy(true);
    setError("");
    try {
      const [registry, monitoring, report] = await Promise.all([
        readReportData<Registry>("/api/registry"),
        readReportData<Monitoring>("/api/monitoring"),
        import("./cultivation-report"),
      ]);
      await report.downloadCultivationReport(registry, monitoring, jakartaToday(), period);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Laporan belum bisa dibuat. Coba lagi.");
    } finally {
      downloading.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="data-panel farm-report-panel" aria-labelledby="farm-report-heading">
      <div>
        <h2 id="farm-report-heading">Laporan budidaya</h2>
        <p>Rekam jejak petani dan lahan, piutang, hasil dan pembayaran panen, serta produktivitas per hektare.</p>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
      </div>
      <form onSubmit={download}>
        <label className="field">
          Bulan laporan
          <input type="month" required value={period} onChange={(event) => setPeriod(event.target.value)} disabled={busy} />
        </label>
        <button className="button button-primary" type="submit" disabled={busy}>
          {busy ? "Menyiapkan laporan…" : "Unduh laporan PDF"}
        </button>
      </form>
    </section>
  );
}
