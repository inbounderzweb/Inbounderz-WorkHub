import "server-only";
import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import { autoTable, type CellDef, type RowInput } from "jspdf-autotable";

/**
 * A report laid out for download: a dark title band, a block of details, then one or more tables with a
 * dark header and an optional dark total row. The same layout is written to Excel and to PDF.
 */
export type ExportCell = string | number | null;
export type ExportColumn = {
  header: string;
  /** Relative width (shares of the page / Excel character widths are derived from it). */
  width: number;
  align?: "left" | "center" | "right";
  /** Hours: shown with two decimals in Excel and trimmed in PDF. */
  hours?: boolean;
  /** PDF: size the column to its content and never break its lines (short codes, dates, figures). */
  noWrap?: boolean;
};
export type ExportTable = {
  heading?: string;
  columns: ExportColumn[];
  rows: ExportCell[][];
  /** A dark band under the table: the label fills the left columns, the values the last `values.length` columns. */
  total?: { label: string; values: ExportCell[] };
};
export type ExportDoc = {
  /** File name without the extension. */
  name: string;
  title: string;
  /** Label / value lines under the title. `right` puts the value at the right edge, as for figures. */
  meta: { label: string; value: ExportCell; right?: boolean }[];
  tables: ExportTable[];
};

const BAND = "263442";
const HEAD = "3D5266";
const LINE = "D9DEE4";
const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];

/** 12.5 → "12.5", 3 → "3", null → "—". */
export const hoursText = (h: number | null | undefined) => (h == null ? "—" : String(Math.round(h * 100) / 100));
const text = (v: ExportCell, col?: ExportColumn) => (v == null || v === "" ? (col?.hours ? "—" : "") : col?.hours && typeof v === "number" ? hoursText(v) : String(v));

/* ------------------------------------------------------------------ */
/* Excel                                                               */
/* ------------------------------------------------------------------ */

/** One worksheet per table (each has its own column widths), every sheet headed by the title band. */
export async function toXlsx(doc: ExportDoc): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Inbounderz WorkHub";
  wb.created = new Date();
  const thin = { style: "thin" as const, color: { argb: `FF${LINE}` } };
  const fill = (hex: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: `FF${hex}` } });
  const used = new Set<string>();

  doc.tables.forEach((table, ti) => {
    let sheetName = (table.heading || (ti ? `Table ${ti + 1}` : "Report")).replace(/[\\/?*[\]:]/g, " ").slice(0, 31);
    while (used.has(sheetName)) sheetName = `${sheetName.slice(0, 28)} ${ti + 1}`;
    used.add(sheetName);
    const ws = wb.addWorksheet(sheetName, { pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
    const n = Math.max(table.columns.length, 2);
    ws.columns = table.columns.map((c) => ({ width: Math.max(6, Math.round(c.width)) }));

    // Title band.
    const title = ws.addRow([doc.title]);
    ws.mergeCells(title.number, 1, title.number, n);
    title.height = 30;
    title.getCell(1).font = { bold: true, size: 14, color: { argb: "FFFFFFFF" } };
    title.getCell(1).alignment = { horizontal: "center", vertical: "middle" };
    title.getCell(1).fill = fill(BAND);
    ws.addRow([]);

    // Details, on the first sheet only.
    if (ti === 0) {
      const labelSpan = n > 2 ? 2 : 1;
      for (const m of doc.meta) {
        const row = ws.addRow([]);
        row.getCell(1).value = m.label;
        row.getCell(1).font = { bold: true };
        row.getCell(labelSpan + 1).value = m.value ?? "—";
        row.getCell(labelSpan + 1).alignment = { horizontal: m.right ? "right" : "left", wrapText: true };
        if (labelSpan > 1) ws.mergeCells(row.number, 1, row.number, labelSpan);
        if (labelSpan + 1 < n) ws.mergeCells(row.number, labelSpan + 1, row.number, n);
      }
      ws.addRow([]);
    }

    if (ti === 0 && table.heading && doc.tables.length > 1) {
      const h = ws.addRow([table.heading]);
      h.getCell(1).font = { bold: true, size: 12 };
    }

    const head = ws.addRow(table.columns.map((c) => c.header));
    head.height = 22;
    head.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = fill(HEAD);
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });
    const firstData = head.number + 1;

    for (const r of table.rows) {
      const row = ws.addRow(r.map((v, i) => (table.columns[i]?.hours && typeof v === "number" ? v : v ?? "")));
      row.eachCell({ includeEmpty: true }, (cell, i) => {
        const col = table.columns[i - 1];
        if (!col) return;
        cell.alignment = { horizontal: col.align ?? (col.hours ? "right" : "left"), vertical: "top", wrapText: true };
        cell.border = { bottom: thin };
        if (col.hours) cell.numFmt = "0.00";
      });
    }
    // Keep the header in view while scrolling, except under the tall details block of the first sheet.
    if (ti > 0) ws.views = [{ state: "frozen", ySplit: head.number }];

    if (table.total) {
      const k = table.total.values.length;
      const row = ws.addRow([table.total.label, ...Array(Math.max(0, n - k - 1)).fill(null), ...table.total.values]);
      if (n - k > 1) ws.mergeCells(row.number, 1, row.number, n - k);
      row.height = 22;
      for (let i = 1; i <= n; i++) {
        const cell = row.getCell(i);
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = fill(BAND);
        cell.alignment = { horizontal: "right", vertical: "middle" };
        if (table.columns[i - 1]?.hours) cell.numFmt = "0.00";
      }
    }
    ws.autoFilter = table.rows.length ? { from: { row: head.number, column: 1 }, to: { row: firstData + table.rows.length - 1, column: table.columns.length } } : undefined;
  });

  return new Uint8Array(await wb.xlsx.writeBuffer());
}

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */

/** Landscape A4 (A3 for very wide tables), the title band on every page, page numbers at the foot. */
export function toPdf(doc: ExportDoc, generatedOn: string): Uint8Array {
  const widest = Math.max(...doc.tables.map((t) => t.columns.length), 1);
  const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: widest > 12 ? "a3" : "a4" });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 28;
  const inner = W - M * 2;
  const fontSize = widest > 16 ? 6.5 : widest > 10 ? 7.5 : 8.5;

  const banded = new Set<number>();
  const band = () => {
    banded.add(pdf.getCurrentPageInfo().pageNumber);
    pdf.setFillColor(...rgb(BAND));
    pdf.rect(M, M, inner, 26, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(12);
    pdf.setTextColor(255, 255, 255);
    pdf.text(doc.title, W / 2, M + 17, { align: "center", maxWidth: inner - 20 });
  };

  // Details block (first page).
  band();
  let y = M + 26 + 18;
  pdf.setFontSize(8.5);
  for (const m of doc.meta) {
    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(17, 24, 39);
    pdf.text(m.label, M, y);
    pdf.setFont("helvetica", "normal");
    const v = m.value == null || m.value === "" ? "—" : String(m.value);
    if (m.right) pdf.text(v, W - M, y, { align: "right" });
    else {
      const lines = pdf.splitTextToSize(v, inner - 140);
      pdf.text(lines, M + 140, y);
      y += (lines.length - 1) * 10.5;
    }
    y += 12.5;
  }
  y += 8;

  for (const table of doc.tables) {
    const total = table.columns.reduce((n, c) => n + c.width, 0);
    // Fixed shares of the width, unless some columns size to their content: then the rest share what is left.
    const fitted = table.columns.some((c) => c.noWrap);
    const columnStyles = Object.fromEntries(table.columns.map((c, i) => [i, {
      cellWidth: fitted ? (c.noWrap ? ("wrap" as const) : ("auto" as const)) : (c.width / total) * inner,
      halign: c.align ?? (c.hours ? "right" : "left"),
    }]));
    if (table.heading && doc.tables.length > 1) {
      if (y > H - 90) { pdf.addPage(); band(); y = M + 26 + 18; }
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(10);
      pdf.setTextColor(17, 24, 39);
      pdf.text(table.heading, M, y);
      y += 6;
    }
    const foot: RowInput[] = [];
    if (table.total) {
      const k = table.total.values.length;
      const n = table.columns.length;
      const cells: CellDef[] = [{ content: table.total.label, colSpan: Math.max(1, n - k), styles: { halign: "right" } }];
      table.total.values.forEach((v, i) => cells.push({ content: text(v, table.columns[n - k + i]), styles: { halign: "right" } }));
      foot.push(cells);
    }
    autoTable(pdf, {
      startY: y,
      margin: { top: M + 26 + 10, left: M, right: M, bottom: 30 },
      head: [table.columns.map((c) => c.header)],
      body: table.rows.length ? table.rows.map((r) => r.map((v, i) => text(v, table.columns[i]))) : [[{ content: "Nothing to show", colSpan: table.columns.length, styles: { halign: "center", textColor: 120 } }]],
      foot,
      showFoot: "lastPage",
      showHead: "everyPage",
      theme: "plain",
      tableWidth: inner,
      styles: { font: "helvetica", fontSize, cellPadding: { top: 5, bottom: 7, left: 5, right: 5 }, valign: "top", textColor: [17, 24, 39], overflow: "linebreak", lineColor: rgb(LINE) },
      headStyles: { fillColor: rgb(HEAD), textColor: 255, fontStyle: "bold", halign: "center", valign: "middle", cellPadding: 4 },
      footStyles: { fillColor: rgb(BAND), textColor: 255, fontStyle: "bold", valign: "middle", cellPadding: 5 },
      bodyStyles: { lineWidth: { bottom: 0.5 } },
      columnStyles,
      didDrawPage: () => { if (!banded.has(pdf.getCurrentPageInfo().pageNumber)) band(); },
    });
    y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;
  }

  // Page numbers and the generated-on line on every page.
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.5);
    pdf.setTextColor(120, 128, 140);
    pdf.text(`Generated ${generatedOn} · Inbounderz WorkHub`, M, H - 14);
    pdf.text(`Page ${i} of ${pages}`, W - M, H - 14, { align: "right" });
  }
  return new Uint8Array(pdf.output("arraybuffer"));
}

/** Builds a download from a plain header + rows table (the CSV reports): numeric columns become figures. */
export function tableDoc(name: string, title: string, meta: ExportDoc["meta"], header: string[], rows: unknown[][]): ExportDoc {
  const isNum = (v: unknown) => typeof v === "number" || (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v));
  const numeric = header.map((_, i) => rows.length > 0 && rows.every((r) => r[i] === "" || r[i] == null || isNum(r[i])) && rows.some((r) => isNum(r[i])));
  const columns: ExportColumn[] = header.map((h, i) => {
    const longest = Math.max(h.length, ...rows.slice(0, 500).map((r) => String(r[i] ?? "").length));
    return { header: h, width: Math.min(46, Math.max(8, longest + 2)), align: numeric[i] ? "right" : "left", hours: numeric[i] && /\bh\b|hours/i.test(h), noWrap: longest <= 12 };
  });
  return {
    name, title, meta,
    tables: [{ columns, rows: rows.map((r) => r.map((v, i) => (numeric[i] && v !== "" && v != null ? Number(v) : v == null ? "" : String(v)))) }],
  };
}
