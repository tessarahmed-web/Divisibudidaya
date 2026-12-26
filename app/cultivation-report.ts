import { simulation } from "./simulation";
import type { jsPDF } from "jspdf";
import { latestInspections, plotProgress, saprodiCents } from "./farm-monitoring-data";
import { calculateRefaction } from "./harvest-refaction";
import { FINDING_LABELS } from "./observation-sop";
import { STAGE_LABELS } from "./operations-types";
import type { Monitoring, Plot, Registry } from "./operations-types";
import { plantingAge } from "./planting-age";

const NUMBER = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const DATE = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
const MONTH = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const CURRENCY = new Intl.NumberFormat("id-ID", {
  style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const CONDITION_LABELS = { baik: "Baik", "perlu-perhatian": "Perlu perhatian", kritis: "Kritis" };
const PROGRESS_LABELS = { "on-progress": "Sedang berjalan", selesai: "Selesai", "belum-dimulai": "Belum dimulai" };
const COLORS = {
  green: "#183D28",
  text: "#23372B",
  muted: "#4F6658",
  light: "#EEF4EC",
  alternate: "#F7F9F6",
  line: "#D9E3D7",
  white: "#FFFFFF",
};
const MARGIN = 36;
const ROW_PADDING = 7;
const LINE_HEIGHT = 13;
const HEADER_HEIGHT = 28;

type Column = { label: string; weight: number; align?: "right" };
type ReportMetric = { label: string; value: string; detail: string };
type ReportPayment = {
  harvestId: string;
  farmerId: string;
  plotId: string;
  date: string;
  cashAmount: number;
  deductions: { amount: number; item: string }[];
  note: string;
  voidedAt: number | null;
  voidReason: string;
};
type PlotFarmerPair = { farmerId: string; plotId: string | null };
type DebtSummary = PlotFarmerPair & { count: number; total: number; direct: number; deducted: number; remaining: number };
type YieldSummary = PlotFarmerPair & { plotId: string; count: number; complete: number; netKg: number };

function dateLabel(date: string | number) {
  const parsed = new Date(typeof date === "number" ? date : date + "T00:00:00+07:00");
  return Number.isNaN(parsed.valueOf()) ? "-" : DATE.format(parsed);
}

function quantity(amount: number | null | undefined, unit: string) {
  return amount == null ? "-" : NUMBER.format(amount) + " " + unit;
}

function money(amount: number | null | undefined) {
  return amount == null ? "-" : CURRENCY.format(amount);
}

function cents(amount: number) {
  return Math.round((amount + Number.EPSILON) * 100);
}

function lines(...values: (string | undefined)[]) {
  return values.filter(Boolean).join("\n") || "-";
}

function plotLabel(plot?: Plot) {
  return plot ? lines(plot.name, plot.code) : "Petak tidak tersedia";
}

function pairKey(farmerId: string, plotId: string | null) {
  return JSON.stringify([farmerId, plotId]);
}

function byRecentDate<T extends { date: string }>(records: T[]) {
  return [...records].sort((a, b) => b.date.localeCompare(a.date));
}

async function readReportPayments(month: string): Promise<ReportPayment[]> {
  const response = await fetch("/api/harvest-payments?" + new URLSearchParams({ reportMonth: month }), { cache: "no-store" });
  if (!response.ok) throw new Error("Riwayat pembayaran panen belum bisa dimuat. Coba lagi.");
  const result = await response.json();
  if (!Array.isArray(result?.payments)) throw new Error("Riwayat pembayaran panen belum bisa dibaca.");
  return result.payments;
}

function createReportLayout(document: jsPDF, currentDate: string, period: string) {
  const pageWidth = document.internal.pageSize.getWidth();
  const pageHeight = document.internal.pageSize.getHeight();
  const contentWidth = pageWidth - MARGIN * 2;
  const bottom = pageHeight - 52;
  let y = 0;

  function font(size: number, color: string = COLORS.text, style: "normal" | "bold" = "normal") {
    document.setFont("helvetica", style);
    document.setFontSize(size);
    document.setTextColor(color);
  }

  function box(x: number, top: number, width: number, height: number, color: string) {
    document.setFillColor(color);
    document.rect(x, top, width, height, "F");
  }

  function line(x: number, top: number, width: number) {
    document.setDrawColor(COLORS.line);
    document.setLineWidth(0.6);
    document.line(x, top, x + width, top);
  }

  function continuedPage() {
    document.addPage();
    box(0, 0, pageWidth, 6, COLORS.green);
    font(12, COLORS.green, "bold");
    document.text(simulation ? "SIMULASI - Laporan Budidaya" : "Laporan Budidaya Sirtanio", MARGIN, 34);
    font(9, COLORS.muted);
    document.text(period, pageWidth - MARGIN, 34, { align: "right" });
    line(MARGIN, 46, contentWidth);
    y = 64;
  }

  function cover(metrics: ReportMetric[]) {
    box(0, 0, pageWidth, 105, COLORS.green);
    font(10, "#DCE9D8", "bold");
    document.text("SIRTANIO INTEGRATED FARMING SYSTEM", MARGIN, 28);
    font(28, COLORS.white, "bold");
    document.text("Laporan Budidaya", MARGIN, 63);
    font(11, "#DCE9D8");
    document.text("Periode " + period + "  |  Data diperbarui per " + currentDate + " (WIB)", MARGIN, 85);

    const gap = 10;
    const cardWidth = (contentWidth - gap * (metrics.length - 1)) / metrics.length;
    metrics.forEach((metric, index) => {
      const x = MARGIN + index * (cardWidth + gap);
      box(x, 123, cardWidth, 66, COLORS.light);
      font(9, COLORS.muted, "bold");
      document.text(metric.label, x + 10, 140);
      font(17, COLORS.green, "bold");
      const valueWidth = document.getTextWidth(metric.value);
      if (valueWidth > cardWidth - 20) document.setFontSize(17 * (cardWidth - 20) / valueWidth);
      document.text(metric.value, x + 10, 161);
      font(8, COLORS.muted);
      document.text(metric.detail, x + 10, 177);
    });
    y = 208;
  }

  function section(title: string, subtitle: string, columns: Column[], rows: string[][], empty: string) {
    const totalWeight = columns.reduce((sum, column) => sum + column.weight, 0);
    const widths = columns.map((column) => contentWidth * column.weight / totalWeight);
    const offsets = widths.map((_, index) => MARGIN + widths.slice(0, index).reduce((sum, width) => sum + width, 0));
    const linesOnNewPage = Math.floor((bottom - 64 - 24 - HEADER_HEIGHT - ROW_PADDING * 2) / LINE_HEIGHT);

    function position(index: number) {
      return columns[index].align === "right"
        ? offsets[index] + widths[index] - ROW_PADDING
        : offsets[index] + ROW_PADDING;
    }

    function sectionHead(continued = false) {
      font(15, COLORS.green, "bold");
      document.text(continued ? title + " (lanjutan)" : title, MARGIN, y + 14);
      if (!continued && rows.length) {
        font(9, COLORS.muted);
        document.text(quantity(rows.length, "catatan"), pageWidth - MARGIN, y + 14, { align: "right" });
      }
      y += 24;
      if (!continued) {
        font(9, COLORS.muted);
        document.text(subtitle, MARGIN, y + 4);
        y += 16;
      }
      if (!rows.length) return;
      box(MARGIN, y, contentWidth, HEADER_HEIGHT, COLORS.light);
      font(9, COLORS.green, "bold");
      columns.forEach((column, index) => document.text(column.label, position(index), y + 17, { align: column.align }));
      y += HEADER_HEIGHT;
    }

    function wrapRow(row: string[]) {
      font(10);
      return row.map((value, index) =>
        document.splitTextToSize(value || "-", widths[index] - ROW_PADDING * 2) as string[],
      );
    }

    const first = rows.length ? wrapRow(rows[0]) : [];
    const firstLineCount = first.length ? Math.max(...first.map((cell) => cell.length)) : 0;
    const firstHeight = firstLineCount && HEADER_HEIGHT + ROW_PADDING * 2 + firstLineCount * LINE_HEIGHT;
    const firstBlock = firstHeight && firstLineCount <= linesOnNewPage - 2 ? firstHeight : HEADER_HEIGHT + ROW_PADDING * 2 + LINE_HEIGHT;
    if (y + 40 + (rows.length ? firstBlock : 25) > bottom) continuedPage();
    sectionHead();

    if (!rows.length) {
      font(10, COLORS.muted);
      document.text(empty, MARGIN, y + 12);
      y += 25;
      return;
    }

    rows.forEach((row, rowIndex) => {
      const cells = rowIndex === 0 ? first : wrapRow(row);
      const totalLines = Math.max(...cells.map((cell) => cell.length));
      let cursor = 0;
      while (cursor < totalLines) {
        let available = Math.floor((bottom - y - ROW_PADDING * 2) / LINE_HEIGHT);
        if (available < 1 || (rowIndex > 0 && cursor === 0 && totalLines <= linesOnNewPage && totalLines > available)) {
          continuedPage();
          sectionHead(true);
          available = linesOnNewPage;
        }
        const count = Math.min(totalLines - cursor, available);
        const height = ROW_PADDING * 2 + count * LINE_HEIGHT;
        if (rowIndex % 2 === 1) box(MARGIN, y, contentWidth, height, COLORS.alternate);
        font(10);
        cells.forEach((cell, index) => {
          cell.slice(cursor, cursor + count).forEach((value, offset) => {
            document.text(value, position(index), y + ROW_PADDING + 9 + offset * LINE_HEIGHT, { align: columns[index].align });
          });
        });
        y += height;
        line(MARGIN, y, contentWidth);
        cursor += count;
      }
    });
    y += 17;
  }

  function footer() {
    const pages = document.getNumberOfPages();
    for (let page = 1; page <= pages; page += 1) {
      document.setPage(page);
      line(MARGIN, pageHeight - 39, contentWidth);
      font(8, COLORS.muted);
      document.text(simulation ? "SIMULASI - DATA LATIHAN" : "Sirtanio Integrated Farming System", MARGIN, pageHeight - 24);
      document.text("Halaman " + page + " / " + pages, pageWidth - MARGIN, pageHeight - 24, { align: "right" });
    }
  }

  return { cover, section, footer };
}

export async function downloadCultivationReport(registry: Registry, monitoring: Monitoring, today: string, month: string): Promise<void> {
  if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Pilih bulan laporan yang valid.");
  const [{ jsPDF }, payments] = await Promise.all([import("jspdf"), readReportPayments(month)]);
  const period = MONTH.format(new Date(month + "-01T00:00:00+07:00"));
  const document = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4", compress: true });
  document.setProperties({ title: "Laporan Budidaya Sirtanio", subject: "Periode " + period, author: "Sirtanio" });
  const report = createReportLayout(document, dateLabel(today), period);
  const plots = new Map(registry.plots.map((plot) => [plot.id, plot]));
  const farmers = new Map(registry.farmers.map((farmer) => [farmer.id, farmer.name]));
  const settlements = new Map(monitoring.settlements?.map((settlement) => [settlement.harvestId, settlement]));
  const inspections = latestInspections(monitoring);
  const harvests = new Map(monitoring.harvests.map((harvest) => [harvest.id, harvest]));
  const inMonth = (date: string) => date.slice(0, 7) === month;
  const farmerLabel = (id: string) => farmers.get(id) ?? "Petani tidak tersedia";
  const pairPlotLabel = (id: string | null) => id === null ? "Pinjaman atas nama petani" : plotLabel(plots.get(id));
  const byFarmerAndPlot = (a: PlotFarmerPair, b: PlotFarmerPair) =>
    farmerLabel(a.farmerId).localeCompare(farmerLabel(b.farmerId), "id") ||
    pairPlotLabel(a.plotId).localeCompare(pairPlotLabel(b.plotId), "id");

  const monthlyPayments = byRecentDate(payments.filter((payment) => inMonth(payment.date))).map((payment) => ({
    payment,
    direct: cents(payment.cashAmount),
    deducted: payment.deductions.reduce((sum, deduction) => sum + cents(deduction.amount), 0),
  }));
  const activeMonthlyPayments = monthlyPayments.filter(({ payment }) => payment.voidedAt === null);
  const monthlyDirect = activeMonthlyPayments.reduce((sum, row) => sum + row.direct, 0);
  const monthlyDeductions = activeMonthlyPayments.reduce((sum, row) => sum + row.deducted, 0);
  const paidFarmerByHarvest = new Map(payments.filter((payment) => payment.voidedAt === null)
    .map((payment) => [payment.harvestId, payment.farmerId]));
  const monthlyHarvests = byRecentDate(monitoring.harvests).filter((harvest) => inMonth(harvest.date) && harvest.actualKg !== null)
    .map((harvest) => {
      const plot = plots.get(harvest.plotId);
      const farmerId = paidFarmerByHarvest.get(harvest.id) ?? plot?.ownerId ?? plot?.farmerId ?? "";
      return { harvest, farmerId, refaction: calculateRefaction(harvest) };
    });
  const withRefaction = monthlyHarvests.filter((entry) => entry.refaction !== null);

  const debtByPair = new Map<string, DebtSummary>();
  for (const record of monitoring.loans) {
    if (record.payment !== "utang") continue;
    const { total, direct, deducted, remaining } = saprodiCents(record);
    const key = pairKey(record.farmerId, record.plotId);
    const item = debtByPair.get(key) ?? {
      farmerId: record.farmerId, plotId: record.plotId, count: 0, total: 0, direct: 0, deducted: 0, remaining: 0,
    };
    item.count += 1;
    item.total += total;
    item.direct += direct;
    item.deducted += deducted;
    item.remaining += remaining;
    debtByPair.set(key, item);
  }
  const debt = [...debtByPair.values()].sort(byFarmerAndPlot);

  const yieldByPair = new Map<string, YieldSummary>();
  for (const { harvest, farmerId, refaction } of monthlyHarvests) {
    const key = pairKey(farmerId, harvest.plotId);
    const item = yieldByPair.get(key) ?? { farmerId, plotId: harvest.plotId, count: 0, complete: 0, netKg: 0 };
    item.count += 1;
    if (refaction) {
      item.complete += 1;
      item.netKg += refaction.netKg;
    }
    yieldByPair.set(key, item);
  }

  const sortedPlots = [...registry.plots].sort((a, b) => a.name.localeCompare(b.name, "id"));
  const fieldSummary = new Map(sortedPlots.map((plot) => {
    const { status, season } = plotProgress(plot.id, monitoring);
    const inspection = inspections.get(plot.id);
    return [plot.id, {
      progress: lines(PROGRESS_LABELS[status], season ? STAGE_LABELS[season.stage] : undefined, plantingAge(season, today)),
      inspection: inspection ? lines(
        dateLabel(inspection.date) + " - " + CONDITION_LABELS[inspection.condition],
        inspection.finding ? FINDING_LABELS[inspection.finding] : undefined,
        inspection.notes,
      ) : "Belum ada pengamatan",
    }];
  }));
  const farmerHistory = [...registry.farmers].sort((a, b) => a.name.localeCompare(b.name, "id")).flatMap((farmer) => {
    const label = lines(farmer.name, farmer.code, farmer.status === "aktif" ? "Aktif" : "Nonaktif");
    const related = sortedPlots.filter((plot) => plot.farmerId === farmer.id || plot.ownerId === farmer.id);
    if (!related.length) return [[label, "Belum ada lahan terkait", "-", "-", "-"]];
    return related.map((plot) => {
      const isOwner = plot.ownerId === farmer.id;
      const isManager = plot.farmerId === farmer.id;
      const role = isOwner && isManager ? "Pemilik dan pengelola" : isOwner ? "Pemilik" : "Pengelola";
      return [
        label, plotLabel(plot), lines(role, [plot.village, plot.district].filter(Boolean).join(", "), quantity(plot.area, "ha")),
        fieldSummary.get(plot.id)?.progress ?? "-", fieldSummary.get(plot.id)?.inspection ?? "-",
      ];
    });
  });
  const fieldHistory = byRecentDate([
    ...monitoring.seasons.map((season) => ({
      date: season.startDate, plotId: season.plotId, type: "Musim tanam", status: STAGE_LABELS[season.stage],
      summary: lines(
        season.expectedHarvestDate ? "Perkiraan panen " + dateLabel(season.expectedHarvestDate) : undefined,
        season.expectedKg != null ? "Perkiraan gabah " + quantity(season.expectedKg, "kg") : undefined,
        season.notes,
      ),
    })),
    ...monitoring.inspections.map((inspection) => ({
      date: inspection.date, plotId: inspection.plotId, type: "Pengamatan", status: CONDITION_LABELS[inspection.condition],
      summary: lines(inspection.finding ? FINDING_LABELS[inspection.finding] : undefined, inspection.notes),
    })),
  ]);

  report.cover([
    {
      label: "PETANI TERDAFTAR", value: NUMBER.format(registry.farmers.length),
      detail: quantity(registry.plots.length, "petak terdaftar"),
    },
    {
      label: "SISA PIUTANG SAPRODI", value: money(debt.reduce((sum, row) => sum + row.remaining, 0) / 100),
      detail: "Saldo berjalan per " + dateLabel(today),
    },
    {
      label: "GABAH BERSIH BULANAN", value: withRefaction.length ? quantity(withRefaction.reduce((sum, row) => sum + (row.refaction?.netKg ?? 0), 0), "kg") : "-",
      detail: NUMBER.format(withRefaction.length) + " dari " + quantity(monthlyHarvests.length, "hasil timbang dihitung"),
    },
    {
      label: "UANG DIBAYARKAN", value: money(monthlyDirect / 100),
      detail: "Potongan saprodi " + money(monthlyDeductions / 100),
    },
  ]);

  report.section("Rekam jejak petani dan lahan", "Hubungan petani dan petak, umur tanam, serta pengamatan terakhir per " + dateLabel(today) + ".", [
    { label: "Petani / kode", weight: 140 }, { label: "Nama petak / kode", weight: 125 },
    { label: "Peran / lokasi / luas", weight: 133 }, { label: "Progres dan umur tanam", weight: 132 },
    { label: "Pengamatan terakhir", weight: 239 },
  ], farmerHistory, "Belum ada petani terdaftar.");

  if (fieldHistory.length) {
    report.section("Rekam jejak musim tanam dan pengamatan", "Riwayat per petak dari catatan terbaru.", [
      { label: "Tanggal", weight: 86 }, { label: "Nama petak / kode", weight: 149 },
      { label: "Jenis catatan", weight: 112 }, { label: "Tahap / kondisi", weight: 132 }, { label: "Perkiraan / temuan", weight: 290 },
    ], fieldHistory.map(({ date, plotId, type, status, summary }) => [
      dateLabel(date), plotLabel(plots.get(plotId)), type, status, summary,
    ]), "Belum ada rekam jejak musim tanam atau pengamatan.");
  }

  report.section("Piutang saprodi per petani", "Saldo berjalan per " + dateLabel(today) + ".", [
    { label: "Petani", weight: 138 }, { label: "Petak terkait", weight: 143 },
    { label: "Transaksi", weight: 72, align: "right" }, { label: "Nilai utang", weight: 104, align: "right" },
    { label: "Bayar langsung", weight: 104, align: "right" }, { label: "Potongan panen", weight: 104, align: "right" },
    { label: "Sisa piutang", weight: 104, align: "right" },
  ], debt.map(({ farmerId, plotId, count, total, direct, deducted, remaining }) => [
    farmerLabel(farmerId), pairPlotLabel(plotId), NUMBER.format(count), money(total / 100),
    money(direct / 100), money(deducted / 100), money(remaining / 100),
  ]), "Belum ada transaksi utang saprodi.");

  report.section("Hasil panen bulanan", "Hasil timbang dengan tanggal panen pada " + period + ".", [
    { label: "Tanggal panen", weight: 86 }, { label: "Nama petak / kode", weight: 122 },
    { label: "Petani", weight: 116 }, { label: "Bruto / bersih", weight: 103 },
    { label: "Nomor nota", weight: 94 }, { label: "Harga dan tagihan", weight: 121 },
    { label: "Catatan panen", weight: 127 },
  ], monthlyHarvests.map(({ harvest, farmerId, refaction }) => {
    const settlement = settlements.get(harvest.id);
    const payable = settlement?.payableAmount;
    const remaining = settlement?.remainingAmount;
    return [
      lines(dateLabel(harvest.date), harvest.jam ? harvest.jam + " WIB" : undefined), plotLabel(plots.get(harvest.plotId)),
      farmerLabel(farmerId),
      lines("Bruto " + quantity(harvest.actualKg, "kg"), refaction ? "Bersih " + quantity(refaction.netKg, "kg") : "Rafaksi belum lengkap"),
      harvest.receiptNumber || "-",
      lines(
        harvest.pricePerKg == null ? undefined : money(harvest.pricePerKg) + "/kg",
        payable == null ? undefined : "Tagihan " + money(payable),
        remaining == null ? undefined : "Sisa kini " + money(remaining),
      ),
      harvest.notes || "-",
    ];
  }), "Belum ada hasil timbang pada bulan ini.");

  report.section("Uang hasil panen yang dibayar", "Pada " + period + ", pembayaran aktif mencakup " + money(monthlyDirect / 100) +
    " tunai / transfer dan " + money(monthlyDeductions / 100) + " potongan saprodi.", [
    { label: "Tanggal bayar", weight: 82 }, { label: "Petani / petak", weight: 126 },
    { label: "Rujukan panen", weight: 97 }, { label: "Tunai / transfer", weight: 90, align: "right" },
    { label: "Potongan saprodi", weight: 141 }, { label: "Jumlah", weight: 89, align: "right" },
    { label: "Status / catatan", weight: 144 },
  ], monthlyPayments.map(({ payment, direct, deducted }) => {
    const harvest = harvests.get(payment.harvestId);
    return [
      dateLabel(payment.date), lines(farmerLabel(payment.farmerId), plotLabel(plots.get(payment.plotId))),
      harvest ? lines(dateLabel(harvest.date), harvest.receiptNumber ? "Nota " + harvest.receiptNumber : undefined) : "-",
      money(direct / 100),
      lines(money(deducted / 100), ...payment.deductions.map((deduction) => deduction.item + " " + money(deduction.amount))),
      money((direct + deducted) / 100),
      lines(payment.voidedAt === null ? "Tercatat" : "Dibatalkan " + dateLabel(payment.voidedAt), payment.voidReason, payment.note),
    ];
  }), "Belum ada pembayaran panen pada bulan ini.");

  report.section("Produktivitas petani per hektare per lahan", "Total gabah bersih " + period +
    " dibagi luas masing-masing petak. Perhitungan memakai hasil timbang dengan rafaksi lengkap.", [
    { label: "Petani", weight: 132 }, { label: "Nama petak / kode", weight: 130 },
    { label: "Luas petak", weight: 82, align: "right" }, { label: "Gabah bersih", weight: 103, align: "right" },
    { label: "Produktivitas", weight: 112, align: "right" }, { label: "Kelengkapan hasil timbang", weight: 210 },
  ], [...yieldByPair.values()].sort(byFarmerAndPlot).map(({ farmerId, plotId, count, complete, netKg }) => {
    const area = plots.get(plotId)?.area;
    const productivity = complete > 0 && area != null && area > 0 ? netKg / area : null;
    const completeness = NUMBER.format(complete) + " dari " + quantity(count, "hasil timbang lengkap");
    return [
      farmerLabel(farmerId), plotLabel(plots.get(plotId)), quantity(area, "ha"), quantity(complete ? netKg : null, "kg"),
      quantity(productivity, "kg/ha"),
      lines(completeness, complete < count ? "Rafaksi belum lengkap" : undefined,
        productivity !== null && complete < count ? "Produktivitas sementara" : undefined,
        area == null || area <= 0 ? "Luas petak belum tersedia" : undefined),
    ];
  }), "Belum ada hasil timbang untuk menghitung produktivitas bulan ini.");

  report.footer();
  await document.save((simulation ? "SIMULASI-" : "") + "Laporan-Budidaya-Sirtanio-" + month + ".pdf", { returnPromise: true });
}
