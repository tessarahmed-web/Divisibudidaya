import type { Inspection, InspectionFinding, Season } from "./operations-types";
import { daysAfterPlanting } from "./planting-age";

export const FINDING_LABELS: Record<InspectionFinding, string> = {
  umum: "Pengamatan umum",
  air: "Pengairan atau drainase",
  gulma: "Gulma",
  opt: "Hama atau penyakit",
  nutrisi: "Pemupukan atau nutrisi",
  "siap-panen": "Kesiapan panen",
};

export type ObservationContext = {
  date: string;
  season?: Pick<Season, "startDate" | "stage"> & Partial<Pick<Season, "expectedHarvestDate">>;
  condition: Inspection["condition"];
  finding?: InspectionFinding;
};

type Action = { title: string; detail: string; source?: string };

const WATER_WINDOWS = [
  [5, 9, "Pemberian air"],
  [10, 10, "Peralihan pengairan ke pengeringan"],
  [11, 12, "Pengeringan lahan"],
  [13, 20, "Penggenangan lahan"],
  [21, 25, "Pengeringan lahan"],
  [26, 35, "Penggenangan lahan"],
  [36, 45, "Pengeringan lahan"],
  [46, 55, "Penggenangan lahan"],
  [56, 61, "Pengeringan lahan"],
  [62, 70, "Penggenangan lahan"],
  [71, 80, "Pengeringan lahan"],
  [81, 84, "Penggenangan lahan"],
  [85, Infinity, "Pengeringan menjelang panen"],
] as const;

const WEED_WINDOWS = [
  [10, 12, "Lakukan penyiangan pertama dengan osrok di sela tanaman."],
  [21, 25, "Lakukan penyiangan kedua dengan osrok dan pencabutan gulma."],
  [37, 40, "Cabut sisa gulma untuk penyiangan ketiga."],
] as const;

const FERTILIZER_DAYS = [10, 17, 24, 31, 38, 45, 52, 59, 66, 80];

export function getObservationRecommendations({ date, season, condition, finding = "umum" }: ObservationContext) {
  const actions: Action[] = [];
  const elapsed = season ? daysAfterPlanting(season.startDate, date) : null;
  const beforePlanting = elapsed !== null && (elapsed < 0 || season?.stage === "persiapan" || season?.stage === "semai");
  const afterHarvest = season?.stage === "selesai" && (
    !season.expectedHarvestDate || date > season.expectedHarvestDate
  );
  const age = elapsed !== null && elapsed >= 0 && !beforePlanting && !afterHarvest && season?.stage !== "batal" ? elapsed : null;
  const water = age === null ? undefined : WATER_WINDOWS.find(([from, to]) => age >= from && age <= to);

  if (condition === "kritis") {
    actions.push({
      title: "Hubungi koordinator budidaya",
      detail: "Catat gejala, bagian petak yang terdampak, dan lampirkan foto untuk menentukan tindakan lanjutan.",
    });
  } else if (condition === "perlu-perhatian") {
    actions.push({
      title: "Jadwalkan pengamatan ulang",
      detail: "Catat bagian petak yang terdampak dan bandingkan kondisinya pada pemeriksaan berikutnya.",
    });
  }

  if (beforePlanting) {
    actions.push(season?.stage === "semai" ? {
      title: "Periksa persemaian",
      detail: "Periksa kondisi bedengan dan kelembapan. SOP melepas penutup jerami pada umur bibit 7–9 hari, pada sore hari.",
      source: "III · hlm. 8–9",
    } : {
      title: "Periksa kesiapan petak sebelum pindah tanam",
      detail: "Periksa perataan lahan dan pastikan parit kecil tersambung ke jalur drainase.",
      source: "IV–V · hlm. 11–14",
    });
  }

  if (age !== null) {
    if (water) {
      const [start, end, title] = water;
      actions.push({
        title,
        detail: age === 10
          ? "SOP mencatat 10 HST sebagai batas akhir pemberian air sekaligus awal pengeringan. Periksa kondisi petak dan konfirmasi waktu peralihannya."
          : `Jadwal SOP untuk ${end === Infinity ? "85 HST hingga panen" : start === 5 ? "5–10 HST" : `${start}–${end} HST`}. Periksa kondisi air dan drainase petak.`,
        source: "VI · hlm. 18",
      });
    } else {
      actions.push({
        title: "Pantau kondisi setelah pindah tanam",
        detail: "Periksa kondisi bibit dan parit kecil. Jadwal pemberian air di SOP dimulai pada 5 HST.",
        source: "V–VI · hlm. 15–18",
      });
    }
    const weed = WEED_WINDOWS.find(([from, to]) => age >= from && age <= to);
    if (weed) actions.push({ title: "Penyiangan sesuai umur", detail: weed[2], source: "VIII · hlm. 22" });
    if (FERTILIZER_DAYS.includes(age)) {
      actions.push({
        title: "Jadwal pupuk organik cair",
        detail: `${age} HST termasuk jadwal aplikasi POC. Cek apakah aplikasi sudah dilakukan dan catat realisasinya.`,
        source: "VII · hlm. 20",
      });
    }
  }

  if (finding === "air" && !water) {
    actions.push({
      title: "Periksa parit dan drainase",
      detail: "Periksa apakah parit kecil mengalir ke saluran drainase dan catat bagian petak yang terlalu basah atau kering.",
      source: "IV dan VI · hlm. 12, 18",
    });
  }
  if (finding === "gulma" && !WEED_WINDOWS.some(([from, to]) => age !== null && age >= from && age <= to)) {
    actions.push({
      title: "Cek gulma di sela tanaman",
      detail: "Catat sebaran gulma dan rencanakan penyiangan mekanis sesuai umur tanaman. Jendela SOP adalah 10–12, 21–25, dan 37–40 HST.",
      source: "VIII · hlm. 22",
    });
  }
  if (finding === "opt") {
    actions.push({
      title: "Identifikasi gejala hama atau penyakit",
      detail: "Dokumentasikan gejala dan sebarannya. Konfirmasi penanganan organik dengan koordinator; SOP mengutamakan pencegahan melalui musuh alami atau agensi hayati.",
      source: "VIII · hlm. 21–23",
    });
  }
  if (finding === "nutrisi" && age !== null && !FERTILIZER_DAYS.includes(age)) {
    const next = FERTILIZER_DAYS.find((day) => day > age);
    actions.push({
      title: "Periksa catatan pemupukan",
      detail: next === undefined ? "Jadwal aplikasi POC yang tercantum berakhir pada 80 HST. Catat temuan untuk ditinjau koordinator." : `Aplikasi POC berikutnya dalam SOP pada ${next} HST. Periksa catatan aplikasi sebelumnya.`,
      source: "VII · hlm. 20",
    });
  }
  if (finding === "siap-panen" || (season?.stage === "siap-panen" && age !== null)) {
    actions.push({
      title: "Verifikasi kematangan sebelum panen",
      detail: "Cek apakah lebih dari 95% bulir sudah menguning. SOP memulai pemotongan setelah embun kering.",
      source: "IX · hlm. 24–25",
    });
  }

  const context = age !== null
    ? `${age} HST · dihitung pada tanggal pengamatan`
    : beforePlanting
      ? "Tahap sebelum pindah tanam"
      : afterHarvest
        ? "Pengamatan setelah panen"
        : "Tanggal tanam diperlukan untuk menampilkan jadwal berdasarkan HST.";
  return { actions, context };
}
