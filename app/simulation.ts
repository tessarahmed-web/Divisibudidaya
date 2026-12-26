import type { Role, SessionUser } from "./gas-api";

export const simulation = new URLSearchParams(location.search).get("simulasi") === "1";
export const practiceKey = "budidaya-practice-v1";
const roleKey = practiceKey + "-role";
const names: Record<Role,string> = {
  admin: "Admin Simulasi", field: "Lapangan Simulasi", finance: "Keuangan Simulasi", viewer: "Viewer Simulasi"
};

export function practiceUser(): SessionUser {
  const value = sessionStorage.getItem(roleKey);
  const role = value && Object.hasOwn(names,value) ? value as Role : "field";
  return { role, id: "SIM-" + role.toUpperCase(), nama: names[role] };
}

export function switchPracticeRole(role: Role) {
  sessionStorage.setItem(roleKey, role);
  history.replaceState(null, "", location.pathname + "?simulasi=1");
  location.reload();
}

export function resetPractice() {
  if (!confirm("Kembalikan data contoh? Semua perubahan dan foto latihan di tab ini akan dihapus.")) return;
  sessionStorage.removeItem(practiceKey);
  location.reload();
}

export function leavePractice() {
  sessionStorage.removeItem(practiceKey);
  sessionStorage.removeItem(roleKey);
  location.replace(location.pathname);
}
