import { addMonths, dateInMonth, monthOf } from '../money/dates.ts';
import type { Priority } from '../money/model.ts';

/**
 * Reads the old app's JSON export. The export leaves out the bills that were built into that app,
 * so an optional bill list file supplies them. Pure: it only describes what would be brought in.
 */
export const BILL_LIST_FORMAT = 'duewright-bill-list';

export type BillListEntry = {
  id: string; name: string; priority: Priority; everyMonths: number | null; dueMonths?: number[]; dueDay?: number;
  expectedCents: number; saveAhead?: boolean; website?: string; phone?: string; notes?: string; category?: string;
};
export type BillList = { format: typeof BILL_LIST_FORMAT; bills: BillListEntry[]; cards?: Array<{ id: string; name: string }> };

export type ImportBill = {
  key: string; name: string; priority: Priority; everyMonths: number | null; nextDue: string; dueDay: number;
  expectedCents: number; saveAhead: boolean; savedCents: number; autopay: boolean;
  website: string | null; phone: string | null; notes: string | null; category: string | null;
  /** The old app did not know the exact due day, so a person must check it. */
  dayUnknown: boolean;
};
export type ImportCard = { key: string; name: string; website: string | null; phone: string | null; dueDay: number | null };
export type ImportPayment = { billKey: string | null; cardKey: string | null; label: string; amountCents: number; note: string | null };
export type ImportSession = {
  month: string; date: string; payer: string; offCycle: boolean;
  payments: ImportPayment[]; skips: Array<{ label: string; reason: string }>;
};
export type ImportProposal = {
  bills: ImportBill[]; cards: ImportCard[]; emergencyCents: number; sessions: ImportSession[];
  audit: Array<{ at: string; who: string; action: string; detail: string }>;
  people: string[]; warnings: string[];
};

type Loose = Record<string, any>;
const list = (value: unknown): Loose[] => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : []);
const object = (value: unknown): Loose => (value && typeof value === 'object' && !Array.isArray(value) ? value as Loose : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const cents = (value: unknown): number => {
  const n = typeof value === 'string' ? parseFloat(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n * 100)) : 0;
};
const day = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
};
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const EVERY: Record<string, number> = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12 };

/** "July 2026" to "2026-07". Falls back to the session's date. */
function sessionMonth(s: Loose): string | null {
  const m = /^([a-z]+) (\d{4})$/i.exec(String(s.month ?? '').trim());
  const index = m ? MONTHS.indexOf(m[1]!.toLowerCase()) : -1;
  if (index >= 0) return `${m![2]}-${String(index + 1).padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s.date)) ? monthOf(s.date) : null;
}

export function isBillList(value: unknown): value is BillList {
  const v = object(value);
  return v.format === BILL_LIST_FORMAT && Array.isArray(v.bills) && v.bills.every((b: Loose) =>
    b && text(b.id) && text(b.name) && ['survival', 'required', 'flexible'].includes(b.priority)
    && (b.everyMonths === null || (Number.isInteger(b.everyMonths) && b.everyMonths >= 1))
    && Number.isSafeInteger(b.expectedCents) && b.expectedCents >= 0);
}

export function readLegacy(exported: unknown, billList: BillList | null, today: string): ImportProposal {
  const old = object(exported);
  if (!Array.isArray(old.sessions) && !Array.isArray(old.customMonthly) && !old.able && !old.lastActuals) {
    throw new Error("That file does not look like the old app's backup");
  }
  const warnings: string[] = [];
  const removed: string[] = Array.isArray(old.removedIds) ? old.removedIds : [];
  const resolved: string[] = Array.isArray(old.resolvedArrears) ? old.resolvedArrears : [];
  const details = object(old.billDetails);
  const actuals = object(old.lastActuals);
  const saved = object(object(old.able).funds);

  const entries: BillListEntry[] = [
    ...(billList?.bills ?? []),
    ...list(old.customMonthly).map((b): BillListEntry => ({
      id: String(b.id), name: text(b.name) ?? 'Unnamed bill', priority: b.survival ? 'survival' : 'required', everyMonths: 1, expectedCents: cents(b.ref),
    })),
    ...list(old.customFunds).map((f): BillListEntry => ({
      id: String(f.id), name: text(f.name) ?? 'Unnamed bill', priority: 'required', everyMonths: EVERY[f.freq] ?? 12,
      dueMonths: Array.isArray(f.dueMonths) ? f.dueMonths : f.dueMonth ? [f.dueMonth] : [], expectedCents: cents(f.amount), saveAhead: !f.noSinking,
    })),
  ].filter((e, i, all) => !removed.includes(e.id) && !resolved.includes(e.id) && all.findIndex((x) => x.id === e.id) === i);

  const thisMonth = monthOf(today);
  const paidThisMonth = new Set(list(old.sessions).filter((s) => sessionMonth(s) === thisMonth).flatMap((s) => list(s.paid).map((p) => p.billId)));

  const bills = entries.map((e): ImportBill => {
    const d = object(details[e.id]);
    const knownDay = day(d.dueDay) ?? day(e.dueDay);
    const dueDay = knownDay ?? 1;
    const inMonths = (e.dueMonths ?? []).filter((m) => Number.isInteger(m) && m >= 1 && m <= 12);
    // If it was already paid this month, or its day has passed, the next one is later.
    let month = paidThisMonth.has(e.id) || dateInMonth(thisMonth, dueDay) < today ? addMonths(thisMonth, 1) : thisMonth;
    if (e.everyMonths !== 1 && inMonths.length) while (!inMonths.includes(Number(month.slice(5)))) month = addMonths(month, 1);
    return {
      key: e.id, name: e.name, priority: e.priority, everyMonths: e.everyMonths, nextDue: dateInMonth(month, dueDay), dueDay,
      expectedCents: actuals[e.id] != null ? cents(actuals[e.id]) : e.expectedCents,
      saveAhead: e.everyMonths !== 1 && (e.saveAhead ?? false), savedCents: cents(saved[e.id]), autopay: d.autopay === 'yes',
      website: text(d.url) ?? text(e.website), phone: text(d.phone) ?? text(e.phone), category: text(e.category),
      notes: [text(d.notes) ?? text(e.notes), text(d.method) && `Paid by: ${text(d.method)}`].filter(Boolean).join('\n') || null,
      dayUnknown: knownDay === null || (e.everyMonths !== 1 && !inMonths.length),
    };
  });
  const billKeys = new Set(bills.map((b) => b.key));

  const cardNames = new Map((billList?.cards ?? []).map((c) => [String(c.id), c.name]));
  for (const p of list(old.sessions).flatMap((s) => list(s.paid))) {
    const id = /^card-(.+)$/.exec(String(p.billId))?.[1];
    if (id && !cardNames.has(id)) cardNames.set(id, String(p.name).replace(/ \(pay .*$/, ''));
  }
  const cards = [...cardNames].map(([key, name]): ImportCard => {
    const d = object(details[`cardacct-${key}`]);
    return { key, name, website: text(d.url), phone: text(d.phone), dueDay: day(d.dueDay) };
  });

  const sessions = list(old.sessions).flatMap((s): ImportSession[] => {
    const month = sessionMonth(s);
    if (!month) {
      warnings.push('One old session has no readable month and will be left out.');
      return [];
    }
    return [{
      month, date: /^\d{4}-\d{2}-\d{2}$/.test(String(s.date)) ? s.date : `${month}-01`,
      payer: text(s.payer) ?? 'Unknown', offCycle: s.offcycle === true,
      payments: list(s.paid).filter((p) => p.kind !== 'ableAudit').map((p) => {
        const cardKey = /^card-(.+)$/.exec(String(p.billId))?.[1] ?? null;
        return {
          billKey: billKeys.has(p.billId) ? p.billId : null, cardKey, label: text(p.name) ?? 'Payment',
          amountCents: cents(p.actual), note: text(p.note),
        };
      }),
      skips: list(s.skipped).map((k) => ({ label: text(k.name) ?? 'Item', reason: text(k.reason) ?? 'No reason given' })),
    }];
  });

  const lost = Object.entries(saved).filter(([id, amount]) => !billKeys.has(id) && cents(amount) > 0);
  const lostCents = lost.reduce((n, [, amount]) => n + cents(amount), 0);
  if (lost.length) {
    warnings.push('Some savings belong to bills that are not in this import. That money is added to the emergency fund so nothing is lost.');
  }
  if (!billList) warnings.push("The old app's built-in bills are not in its backup. Add the bill list file too, or enter those bills by hand.");
  if (cards.length) warnings.push('Card balances, minimums and APRs are not imported. Enter them on the Cards screen.');

  const auditLog = list(old.auditLog).map((a) => ({
    at: text(a.ts) ?? `${today}T00:00:00.000Z`, who: text(a.who) ?? 'Unknown', action: text(a.action) ?? 'note', detail: text(a.detail) ?? '',
  }));
  return {
    bills, cards, emergencyCents: cents(object(old.able).emergencySaved) + lostCents, sessions, audit: auditLog, warnings,
    people: [...new Set([...sessions.map((s) => s.payer), ...auditLog.map((a) => a.who)])],
  };
}
