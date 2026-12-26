import { assertDate, parseMoney } from '../money/index.ts';
import type { ISODate, Priority } from '../money/index.ts';

/** Reads bills from a spreadsheet saved as CSV. Pure: it only describes what is in the file. */
export type SheetBill = {
  name: string; expectedCents: number; nextDue: ISODate; everyMonths: number | null; priority: Priority; saveAhead: boolean; autopay: boolean;
  website: string | null; phone: string | null; notes: string | null;
};
export type SheetRow = { line: number; name: string; bill: SheetBill; problems: [] } | { line: number; name: string; bill: null; problems: string[] };

const MAX_ROWS = 500;

/** Rows with the line each starts on. Quoted cells may hold commas, quotes and line breaks. */
export function readCsv(text: string): Array<{ line: number; cells: string[] }> {
  const rows: Array<{ line: number; cells: string[] }> = [];
  let [cell, quoted, line] = ['', false, 1];
  let row = { line: 1, cells: [] as string[] };
  const endRow = () => {
    row.cells.push(cell.trim());
    if (row.cells.some((c) => c !== '')) rows.push(row);
    cell = '';
  };
  const chars = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (c === '\n') line += 1;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (chars[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (c === '"' && cell.trim() === '') [cell, quoted] = ['', true];
    else if (c === ',') { row.cells.push(cell.trim()); cell = ''; } else if (c === '\n') {
      endRow();
      row = { line, cells: [] };
    } else cell += c;
  }
  if (quoted) throw new Error('A quotation mark in that file is never closed. Save it from the spreadsheet again.');
  endRow();
  return rows;
}

const COLUMNS = {
  name: ['name', 'bill', 'bill name', 'who is it from'], amount: ['amount', 'expected amount', 'cost'], due: ['next due date', 'due date', 'next due', 'due'],
  often: ['how often', 'frequency'], importance: ['importance', 'priority'], saveAhead: ['save ahead'], autopay: ['autopay'],
  website: ['website', 'url', 'web site'], phone: ['phone', 'phone number'], notes: ['notes', 'note'],
};
type Column = keyof typeof COLUMNS;

/** YYYY-MM-DD, or month/day/year as spreadsheets in the United States write it. */
function readDate(text: string): ISODate | null {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text);
  const date = us ? `${us[3]!.length === 2 ? '20' : ''}${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}` : text;
  try {
    assertDate(date);
    return date;
  } catch {
    return null;
  }
}

const OFTEN: Record<string, number | null> = {
  '': 1, monthly: 1, 'every month': 1, quarterly: 3, 'twice a year': 6, semiannual: 6, 'semi-annual': 6, 'semi-annually': 6, yearly: 12, annual: 12, annually: 12,
  'once a year': 12, 'every year': 12, once: null, 'one time': null, 'one time only': null,
};
function readOften(text: string): number | null | undefined {
  const key = text.toLowerCase();
  if (Object.hasOwn(OFTEN, key)) return OFTEN[key];
  const n = Number(/^(?:every )?(\d{1,3})(?: months?)?$/.exec(key)?.[1]);
  return n >= 1 && n <= 120 ? n : undefined;
}
const IMPORTANCE: Record<string, Priority> = { '': 'required', first: 'survival', 'must be paid first': 'survival', survival: 'survival', required: 'required', flexible: 'flexible' };
const YES_NO: Record<string, boolean> = { '': false, no: false, n: false, false: false, yes: true, y: true, true: true, x: true };

export function readSheet(text: string): SheetRow[] {
  if (text.startsWith('PK')) throw new Error('That is a spreadsheet file. In the spreadsheet, choose Save as or Download, then CSV, and use that file.');
  const [head, ...rows] = readCsv(text);
  const titles = (head?.cells ?? []).map((c) => c.toLowerCase());
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, titles.findIndex((t) => names.includes(t))])) as Record<Column, number>;
  const missing = ([['name', 'Name'], ['amount', 'Amount'], ['due', 'Next due date']] as const).filter(([k]) => at[k] < 0).map(([, title]) => title);
  if (missing.length) throw new Error(`The first row needs these column titles: ${missing.join(', ')}. The template has them all.`);
  const real = rows.filter((r) => !/^example:/i.test(r.cells[at.name] ?? ''));
  if (real.length === 0) throw new Error('There are no bills in that file yet. Rows that start with "Example:" are not imported.');
  if (real.length > MAX_ROWS) throw new Error(`That file has more than ${MAX_ROWS} rows. Split it into smaller files.`);
  const seen = new Set<string>();
  return real.map(({ line, cells }): SheetRow => {
    const get = (k: Column) => (at[k] < 0 ? '' : cells[at[k]] ?? '');
    const problems: string[] = [];
    const check = <T>(value: T | null | undefined, ok: boolean, problem: string): T => {
      if (!ok) problems.push(problem);
      return value as T;
    };
    const name = get('name');
    check(name, name !== '' && name.length <= 200, name ? 'The name is too long.' : 'There is no name.');
    const key = name.toLowerCase();
    if (name) check(name, !seen.has(key), 'This name is in the file twice.');
    seen.add(key);
    const cents = parseMoney(get('amount').replaceAll(' ', ''));
    const nextDue = readDate(get('due'));
    const everyMonths = readOften(get('often'));
    const priority = IMPORTANCE[get('importance').toLowerCase()];
    const [saveAhead, autopay] = [YES_NO[get('saveAhead').toLowerCase()], YES_NO[get('autopay').toLowerCase()]];
    const site = get('website');
    const website = site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : null;
    const bill: SheetBill = {
      name, expectedCents: check(cents, cents !== null && cents >= 0 && cents <= 100_000_000_00, `The amount "${get('amount')}" is not clear. Write it like 45.00.`),
      nextDue: check(nextDue, nextDue !== null, `The date "${get('due')}" is not clear. Write it like 2027-02-18 or 2/18/2027.`),
      everyMonths: check(everyMonths, everyMonths !== undefined, `"${get('often')}" is not a known "How often". Write monthly, quarterly, every 6 months, yearly or once.`),
      priority: check(priority, priority !== undefined, `"${get('importance')}" is not a known "Importance". Write first, required or flexible.`),
      saveAhead: check(saveAhead, saveAhead !== undefined, '"Save ahead" must be yes or no.') && everyMonths !== 1,
      autopay: check(autopay, autopay !== undefined, '"Autopay" must be yes or no.'),
      website: check(website, website === null || (website.length <= 500 && !/\s/.test(website)), 'The website has a space in it or is too long.'),
      phone: check(get('phone') || null, get('phone').length <= 50, 'The phone number is too long.'),
      notes: check(get('notes') || null, get('notes').length <= 5_000, 'The notes are too long.'),
    };
    return problems.length ? { line, name, bill: null, problems } : { line, name, bill, problems: [] };
  });
}
