/**
 * One CSV cell. Quoted, and a leading = + - @ (or tab / carriage return) is defused with an apostrophe, so
 * a value typed into the app can never run as a formula when the file is opened in a spreadsheet.
 */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** A whole CSV file (CRLF line ends, as spreadsheets expect), with a byte-order mark so Excel reads UTF-8 (₹, names). */
export const toCsv = (header: string[], rows: unknown[][]) => "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
