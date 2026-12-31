import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readLegacy } from '../src/import/legacy.ts';
import type { BillList, ImportProposal } from '../src/import/legacy.ts';
import { testServer } from './server.ts';

/** The shape of the old app's export, with invented names and figures. */
const legacy = {
  sessions: [
    { month: 'May 2030', date: '2030-05-03', year: 2030, payer: 'Alex', paid: [
      { name: 'Sample water', billId: 'water', kind: 'bill', actual: 31.1 },
      { name: 'Blue Card (pay statement in full)', billId: 'card-blue', kind: 'card', actual: 80.07 },
      { name: 'Checkup', billId: 'audit', kind: 'ableAudit', actual: 0 },
    ], skipped: [{ name: 'Sample phone', reason: 'Wrong amount' }] },
    { month: 'May 2030', date: '2030-05-12', year: 2030, payer: 'Sam', offcycle: true, paid: [{ name: 'Tow truck', actual: 120 }], skipped: [] },
  ],
  lastActuals: { water: 31.1 },
  able: { emergencySaved: 250.5, funds: { tax: 90, gone: 12.25 } },
  billDetails: { water: { url: 'https://example.com', dueDay: '20', autopay: 'yes', method: 'debit card', notes: 'Meter outside' }, 'cardacct-blue': { dueDay: '9' } },
  customMonthly: [{ id: 'custom-1', name: 'Sample gym', ref: 15.5, survival: false }],
  customFunds: [{ id: 'custom-2', name: 'Sample insurance', amount: 200, freq: 'semiannual', dueMonths: [3, 9] }],
  removedIds: ['old-bill'],
  auditLog: [{ ts: '2030-05-03T14:00:00.000Z', who: 'Alex', action: 'bill_added', detail: 'Added a bill' }],
};
const billList: BillList = {
  format: 'duewright-bill-list',
  bills: [
    { id: 'water', name: 'Sample water', priority: 'survival', everyMonths: 1, expectedCents: 3_000 },
    { id: 'tax', name: 'Sample tax', priority: 'required', everyMonths: 12, dueMonths: [3], dueDay: 31, expectedCents: 40_000, saveAhead: true },
    { id: 'old-bill', name: 'Cancelled', priority: 'flexible', everyMonths: 1, expectedCents: 100 },
  ],
};
const choicesFor = (p: ImportProposal) =>
  Object.fromEntries(p.bills.map((b) => [b.key, { include: true, nextDue: b.nextDue, dueDay: b.dueDay, expectedCents: b.expectedCents, priority: b.priority }]));

describe('reading the old export', () => {
  const p = readLegacy(legacy, billList, '2030-05-15');
  const find = (key: string) => p.bills.find((b) => b.key === key)!;
  it('works out bills, amounts and next due dates', () => {
    expect(p.bills.map((b) => b.key)).toEqual(['water', 'tax', 'custom-1', 'custom-2']);
    expect(find('water')).toMatchObject({ expectedCents: 3_110, nextDue: '2030-06-20', autopay: true, dayUnknown: false, website: 'https://example.com' });
    expect(find('tax')).toMatchObject({ nextDue: '2031-03-31', savedCents: 9_000, saveAhead: true });
    expect(find('custom-1')).toMatchObject({ expectedCents: 1_550, dayUnknown: true });
    expect(find('custom-2')).toMatchObject({ everyMonths: 6, nextDue: '2030-09-01', expectedCents: 20_000 });
  });
  it('keeps every cent of savings, even for bills that are gone', () => {
    expect(p.emergencyCents).toBe(25_050 + 1_225);
    expect(p.warnings.join(' ')).toMatch(/emergency fund/);
  });
  it('keeps history, cards and people', () => {
    expect(p.cards).toEqual([{ key: 'blue', name: 'Blue Card', website: null, phone: null, dueDay: 9 }]);
    expect(p.sessions[0]!.payments.map((x) => x.amountCents)).toEqual([3_110, 8_007]);
    expect(p.people).toEqual(['Alex', 'Sam']);
  });
  it('says when the built-in bills are missing, and refuses other files', () => {
    expect(readLegacy(legacy, null, '2030-05-15').warnings.join(' ')).toMatch(/built-in bills/);
    for (const wrong of [null, [], 'text', { hello: 1 }]) expect(() => readLegacy(wrong, null, '2030-05-15')).toThrow(/does not look like/);
  });
});

describe('importing', () => {
  let s: ReturnType<typeof testServer>;
  beforeEach(async () => {
    s = testServer();
    await s.setup();
  });
  afterEach(() => s.close());

  it('saves nothing on preview, then brings everything in once', async () => {
    const p: ImportProposal = (await s.send('POST', '/api/import/preview', { legacy, billList })).json();
    expect((await s.ok('GET', '/api/state')).bills).toEqual([]);
    const choices = choicesFor(p);
    choices['custom-1']!.include = false;
    choices.tax!.expectedCents = 41_000;
    const state = await s.ok('POST', '/api/import/commit', { legacy, billList, choices });
    expect(state.bills.map((b) => b.name)).toEqual(['Sample insurance', 'Sample tax', 'Sample water']);
    expect(state.bills[1]).toMatchObject({ expectedCents: 41_000, dueDay: 31 });
    expect(state.accounts).toMatchObject([{ type: 'savings', balanceCents: 9_000 + 26_275 }]);
    expect(state.funds.reduce((n, f) => n + f.balanceCents, 0)).toBe(35_275);
    expect(state.completedMonths).toEqual(['2030-05']);
    expect(state.people).toMatchObject([{ name: 'Alex', canSignIn: true }, { name: 'Sam', canSignIn: false }]);
    expect(s.db.prepare('SELECT label, session_id IS NULL AS oneOff, cleared FROM payments ORDER BY rowid').all()).toEqual([
      { label: 'Sample water', oneOff: 0, cleared: 1 }, { label: 'Blue Card (pay statement in full)', oneOff: 0, cleared: 1 }, { label: 'Tow truck', oneOff: 1, cleared: 1 },
    ]);
    expect(state.lastBackup).not.toBeNull();
    expect((await s.send('POST', '/api/import/commit', { legacy, billList, choices })).json().message).toMatch(/already imported/);
    expect((await s.ok('POST', '/api/people', { name: 'Sam', password: 'sam has a secret', current: 'correct horse' })).people).toHaveLength(2);
  });
  it('undoes everything if one part fails', async () => {
    const choices = choicesFor((await s.send('POST', '/api/import/preview', { legacy, billList })).json());
    choices.tax!.nextDue = '2031-02-31';
    expect((await s.send('POST', '/api/import/commit', { legacy, billList, choices })).statusCode).toBe(400);
    const state = await s.ok('GET', '/api/state');
    expect([state.bills.length, state.accounts.length, state.people.length, state.settings.legacyImported]).toEqual([0, 0, 1, false]);
  });
});
