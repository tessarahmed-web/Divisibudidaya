import { useEffect, useState, type FormEvent } from "react";
import { clearSession, getSession, type Role, type SessionUser } from "./gas-api";
import "./access.css";

export const labels: Record<Role, string> = {
  admin: "Super Admin", field: "Pegawai Lapangan", finance: "Keuangan", viewer: "Viewer"
};

type Account = SessionUser & { active: boolean };
type Activity = { id: string; waktu: string; nama: string; pengguna: string; aksi: string; modul: string; data_id: string; keterangan: string };
type Overview = Record<"farmers" | "plots" | "area" | "seasons" | "inspections" | "harvest", number>;

async function request<T>(path: string, body?: object): Promise<T> {
  const res = await fetch("/api/" + path, body ? { method: "POST", body: JSON.stringify(body) } : {});
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "Permintaan gagal.");
  return result;
}

export function Viewer() {
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = () => request<Overview>("overview").then(d => { setData(d); setError(""); }).catch(e => setError(e.message));
    refresh();
    const timer = window.setInterval(refresh, 120000);
    return () => clearInterval(timer);
  }, []);
  return <main className="access-view">
    <header><strong>Sirtanio · Divisi Budidaya</strong>
      <button className="button button-secondary" onClick={() => { clearSession(); location.reload(); }}>Keluar</button>
    </header>
    <section className="hero"><div className="hero-content">
      <span className="hero-label">{getSession()?.user.nama} · Hanya lihat</span>
      <h1 className="hero-title">Ringkasan budidaya</h1>
      <p className="hero-description">Seluruh wilayah · Data diperbarui setiap dua menit</p>
    </div></section>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p>Memuat ringkasan…</p>}
    {data && <div className="access-grid">
      {Object.entries({ "Petani mitra": data.farmers, "Petak lahan": data.plots, "Luas lahan (ha)": data.area,
        "Musim aktif": data.seasons, "Total pengamatan": data.inspections, "Total hasil timbang (kg)": data.harvest })
        .map(([label,v]) => <article key={label}><span>{label}</span><strong>{v.toLocaleString("id-ID")}</strong></article>)}
    </div>}
  </main>;
}

export function Accounts() {
  const [users, setUsers] = useState<Account[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [target, setTarget] = useState<Account | null>();
  const [message, setMessage] = useState("Memuat akun…");
  const [busy, setBusy] = useState(false);
  const self = !!target && target.id === getSession()?.user.id;
  function refresh() {
    Promise.all([request<Account[]>("accounts"), request<Activity[]>("activity")])
      .then(([list, log]) => { setUsers(list); setActivity(log); setMessage(""); })
      .catch(e => setMessage(e.message));
  }
  useEffect(refresh, []);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const form = new FormData(e.currentTarget);
    try {
      const result = await request<Account[]>("accounts", { ...Object.fromEntries(form), edit: !!target,
        role: self ? "admin" : form.get("role"), active: self || form.has("active") });
      if (self) { clearSession(); location.reload(); return; }
      setUsers(result); setTarget(undefined); setMessage("Akun tersimpan.");
      setActivity(await request<Activity[]>("activity"));
    } catch (err) { setMessage((err as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="access-admin">
    <header><h1>Akun & aktivitas</h1>
      <button className="button button-primary" disabled={busy} onClick={() => setTarget(null)}>Tambah akun</button>
    </header>
    {message && <p role="status">{message}</p>}
    {target !== undefined && <form key={target?.id || "new"} onSubmit={save}>
      <h2>{target ? "Edit akun" : "Akun baru"}</h2>
      <label>ID<input name="id" required pattern="[A-Za-z0-9_\-]{3,30}" readOnly={!!target} defaultValue={target?.id} /></label>
      <label>Nama<input name="nama" maxLength={80} required defaultValue={target?.nama} /></label>
      <label>Peran<select name="role" disabled={self} defaultValue={target?.role || "viewer"}>
        {Object.entries(labels).map(([value,label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label>PIN {target ? "baru (opsional)" : "(8–16 digit)"}<input name="pin" type="password" pattern="[0-9]{8,16}" inputMode="numeric" autoComplete="new-password" required={!target} /></label>
      <label><input type="checkbox" name="active" disabled={self} defaultChecked={target?.active ?? true} /> Aktif</label>
      <div>Perubahan akan mengakhiri sesi akun ini.</div>
      <div><button type="button" className="button button-secondary" disabled={busy} onClick={() => setTarget(undefined)}>Batal</button>{" "}
      <button className="button button-primary" disabled={busy}>Simpan</button></div>
    </form>}
    <div className="access-table"><table><thead><tr><th>ID</th><th>Nama</th><th>Peran</th><th>Status</th><th>Aksi</th></tr></thead>
      <tbody>{users.map(u => <tr key={u.id}><td>{u.id}</td><td>{u.nama}</td><td>{labels[u.role]}</td><td>{u.active ? "Aktif" : "Nonaktif"}</td>
        <td><button className="button button-secondary" disabled={busy} onClick={() => { setTarget(u); setMessage(""); }}>Edit</button></td></tr>)}</tbody></table></div>
    <header><h2>200 aktivitas terbaru</h2><button className="button button-secondary" onClick={refresh}>Muat ulang</button></header>
    <div className="access-table"><table><thead><tr><th>Waktu WIB</th><th>Akun</th><th>Aksi</th><th>Modul</th><th>Rincian</th></tr></thead>
      <tbody>{activity.map(a => <tr key={a.id}><td>{a.waktu}</td><td>{a.nama} ({a.pengguna})</td><td>{a.aksi}</td><td>{a.modul}</td>
        <td>{a.keterangan}<small className="cell-subtext">{a.data_id}</small></td></tr>)}</tbody></table></div>
  </section>;
}
