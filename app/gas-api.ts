import { GAS_URL } from "./config";
import { simulation, practiceKey, practiceUser, leavePractice } from "./simulation";

// Semua panggilan ke /api/... diteruskan ke Google Apps Script, jadi komponen tampilan
// tidak perlu diubah. Foto dikirim sebagai base64 di dalam JSON.

const TOKEN_KEY = "sirtanio-budidaya-token";
const USER_KEY = "sirtanio-budidaya-user";
let monitoringReady = false;

export type Role = "admin" | "field" | "finance" | "viewer";
export type SessionUser = { role: Role; id: string; nama: string };

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getSession(): { token: string; user: SessionUser } | null {
  if (simulation) return { token: "", user: practiceUser() };
  const store = storage();
  const token = store?.getItem(TOKEN_KEY);
  const user = store?.getItem(USER_KEY);
  if (!token || !user || !JSON.parse(user)?.role) return null;
  try {
    return { token, user: JSON.parse(user) as SessionUser };
  } catch {
    return null;
  }
}

export function clearSession() {
  if (simulation) return leavePractice();
  monitoringReady = false;
  storage()?.removeItem(TOKEN_KEY);
  storage()?.removeItem(USER_KEY);
}

export function isConfigured() {
  return /^(https:\/\/|http:\/\/localhost[:/])/.test(GAS_URL);
}

async function callGas(payload: object): Promise<{ status: number; data: unknown }> {
  if (simulation) {
    try {
      const { simulate } = await import("virtual:simulation");
      return simulate(payload, practiceUser(), sessionStorage, practiceKey);
    } catch {
      return { status: 503, data: { error: "Mode simulasi tidak tersedia. Muat ulang halaman." } };
    }
  }
  if (!isConfigured()) {
    return { status: 503, data: { error: "Alamat Apps Script belum diisi di app/config.ts." } };
  }
  let response: Response;
  try {
    response = await nativeFetch(GAS_URL, {
      method: "POST",
      // text/plain supaya browser tidak mengirim preflight CORS yang ditolak Apps Script.
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "follow",
    });
  } catch {
    return { status: 503, data: { error: "Tidak bisa terhubung ke server. Periksa koneksi internet lalu coba lagi." } };
  }
  try {
    const result = await response.json();
    if (result && typeof result.status === "number") return result;
  } catch {
    // jatuh ke pesan umum di bawah
  }
  return { status: 502, data: { error: "Server belum merespons dengan benar. Coba lagi." } };
}

export async function login(id: string, pin: string): Promise<SessionUser> {
  const { status, data } = await callGas({ action: "login", id, pin });
  const result = data as { token?: string; user?: SessionUser; error?: string };
  if (status !== 200 || !result.token || !result.user) throw new Error(result.error || "Gagal masuk. Coba lagi.");
  storage()?.setItem(TOKEN_KEY, result.token);
  storage()?.setItem(USER_KEY, JSON.stringify(result.user));
  return result.user;
}

function readFile(file: File): Promise<{ name: string; type: string; size: number; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ name: file.name, type: file.type, size: file.size, data: url.slice(url.indexOf(",") + 1) });
    };
    reader.onerror = () => reject(new Error("Foto gagal dibaca."));
    reader.readAsDataURL(file);
  });
}

async function readForm(form: FormData) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) {
    if (value instanceof File) {
      out[key] = value.size === 0 && value.name === "" ? "" : await readFile(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

const nativeFetch: typeof fetch = window.fetch.bind(window);

async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return nativeFetch(input, init);

  const session = getSession();
  const payload: Record<string, unknown> = {
    action: "api",
    token: session?.token,
    method: (init.method || "GET").toUpperCase(),
    path: url.pathname,
    query: Object.fromEntries(url.searchParams.entries()),
  };
  if (payload.method !== "GET" && !monitoringReady) {
    return jsonResponse(503, { error: "Penyimpanan belum tersedia. Tunggu monitoring selesai dimuat dan pastikan Apps Script sudah diperbarui." });
  }
  if (init.body instanceof FormData) {
    try {
      payload.form = await readForm(init.body);
    } catch (error) {
      return jsonResponse(400, { error: error instanceof Error ? error.message : "Foto gagal dibaca." });
    }
  } else if (typeof init.body === "string") {
    try {
      payload.body = JSON.parse(init.body);
    } catch {
      payload.body = init.body;
    }
  }

  const { status, data } = await callGas(payload);
  if (url.pathname === "/api/monitoring" && status === 200) {
    monitoringReady = (data as { schemaVersion?: number } | null)?.schemaVersion === 2;
    if (!monitoringReady) return jsonResponse(503, { error: "Perbarui deployment Apps Script ke versi integrasi, lalu muat ulang halaman." });
  }
  if (status === 401) {
    clearSession();
    window.dispatchEvent(new Event("sirtanio-session-expired"));
  }
  return jsonResponse(status, data);
}

function jsonResponse(status: number, data: unknown) {
  return new Response(JSON.stringify(data ?? null), { status, headers: { "Content-Type": "application/json" } });
}

window.fetch = apiFetch as typeof fetch;

export const role = () => getSession()?.user.role;
export const admin = () => role() === "admin";
export const money = () => admin() || role() === "finance";
export function editable(row?: { createdBy?: string }) {
  return admin() || (role() === "field" && (!row || (!!row.createdBy && row.createdBy === getSession()?.user.id)));
}
