import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { getSession, isConfigured, login } from "./gas-api";
import "./login.css";

export default function LoginGate({ children }: { children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(() => getSession() !== null);
  const [id, setId] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const expired = () => {
      setSignedIn(false);
      setError("Sesi berakhir. Silakan masuk lagi.");
    };
    window.addEventListener("sirtanio-session-expired", expired);
    return () => window.removeEventListener("sirtanio-session-expired", expired);
  }, []);

  if (signedIn) return <>{children}</>;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await login(id.trim(), pin.trim());
      setPin("");
      setSignedIn(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal masuk. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <span className="login-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 21v-9" /><path d="M12 12c0-4 3-7 7-7 0 4-3 7-7 7Z" /><path d="M12 15c0-3-2.5-5.5-6-5.5 0 3 2.5 5.5 6 5.5Z" />
            </svg>
          </span>
          <div>
            <strong>Sirtanio</strong>
            <small>Divisi Budidaya</small>
          </div>
        </div>
        <h1>Masuk ke ruang kerja</h1>
        <p className="login-lead">Pakai ID dan PIN yang diberikan admin.</p>
        <label className="login-field">
          <span>ID</span>
          <input value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required />
        </label>
        <label className="login-field">
          <span>PIN</span>
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            required
          />
        </label>
        {!isConfigured() && <p className="login-error">Alamat Apps Script belum diisi di app/config.ts.</p>}
        {error && <p className="login-error" role="alert">{error}</p>}
        <button className="button button-primary login-submit" type="submit" disabled={busy}>
          {busy ? "Memeriksa…" : "Masuk"}
        </button>
        <div className="practice-entry">
          <a className="button button-secondary" href="?simulasi=1">Coba simulasi</a>
          <small>Latihan tanpa PIN dengan data contoh. Perubahan hanya tersimpan di tab ini.</small>
        </div>
      </form>
    </div>
  );
}
