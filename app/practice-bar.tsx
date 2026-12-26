import { labels } from "./access";
import type { Role } from "./gas-api";
import { leavePractice, practiceUser, resetPractice, switchPracticeRole } from "./simulation";
import "./practice.css";

export function PracticeBar() {
  return <aside className="practice-bar" aria-label="Pengaturan simulasi">
    <strong>SIMULASI</strong>
    <span>Data latihan hanya di tab ini. Gunakan data fiktif.</span>
    <select aria-label="Peran simulasi" value={practiceUser().role} onChange={e => switchPracticeRole(e.target.value as Role)}>
      {Object.entries(labels).map(([role, label]) => <option value={role} key={role}>{label}</option>)}
    </select>
    <button type="button" onClick={resetPractice} title="Pulihkan data contoh">Reset</button>
    <button type="button" onClick={leavePractice} title="Hapus latihan dan keluar">Keluar</button>
  </aside>;
}
