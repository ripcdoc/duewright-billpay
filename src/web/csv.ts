type Cell = string | number | null | undefined;

/** A spreadsheet would run text that starts with one of these as a formula, so it gets a leading apostrophe. */
const RISKY = /^[=+\-@\t\r]/;
const cell = (value: Cell): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const text = RISKY.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
/** Excel needs the mark at the start to read accents correctly. */
export const toCsv = (rows: Cell[][]): string => `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

/** Saves text that is already in the browser as a file. */
export function download(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Made in the browser from what is on screen, so it also works, and stays invented, while practicing. */
export const downloadCsv = (name: string, rows: Cell[][]): void => download(name, 'text/csv', toCsv(rows));
