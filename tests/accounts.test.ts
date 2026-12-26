import { afterEach, beforeEach, expect, it } from 'vitest';
import { sum } from '../src/money/index.ts';
import type { AppState } from '../src/server/store.ts';
import { billInput, testServer } from './server.ts';

let s: ReturnType<typeof testServer>;
beforeEach(async () => { s = testServer(); await s.setup(); });
afterEach(() => s.close());

const account = async (name: string, type: 'savings' | 'vault' | 'checking') =>
  (await s.ok('POST', '/api/accounts', { name, type, lastFour: null, ableFeatures: false })).accounts.find((a) => a.name === name)!.id;
const close = (id: string, moveTo: string | null, newBalanceCents: number | null) => s.send('POST', `/api/accounts/${id}/close`, { moveTo, newBalanceCents });
const labels = (state: AppState) => Object.fromEntries(state.funds.map((f) => [f.label, f.balanceCents]));

it('closes an account and keeps every savings label and its amount', async () => {
  const [old, next, checking] = [await account('Old bank', 'savings'), await account('New bank', 'savings'), await account('Checking', 'checking')];
  await s.ok('POST', '/api/bills', billInput({ name: 'Tax', everyMonths: 12, saveAhead: true, heldIn: old }));
  let state = await s.ok('POST', '/api/funds', { kind: 'emergency', label: 'Emergency', accountId: old, targetCents: null });
  const id = (label: string) => state.funds.find((f) => f.label === label)!.id;
  state = await s.ok('PUT', `/api/accounts/${old}/balance`, { realCents: 70_000, changes: { [id('Tax')]: 20_000, [id('Emergency')]: 50_000 } });
  const before = labels(state);

  for (const [to, cents] of [[null, null], [checking, 70_000], [old, 70_000], [next, null]] as const) expect((await close(old, to, cents)).statusCode, String(to)).toBe(400);
  expect((await s.ok('GET', '/api/state')).accounts).toHaveLength(3);

  state = (await close(old, next, 70_000)).json();
  expect(labels(state)).toEqual(before);
  expect(state.accounts.map((a) => a.name)).toEqual(['New bank', 'Checking']);
  expect(state.accounts[0]).toMatchObject({ balanceCents: 70_000, balanceOn: state.today });
  expect(sum(state.funds.filter((f) => f.accountId === next).map((f) => f.balanceCents))).toBe(70_000);
  expect(state.closedAccounts).toEqual([{ id: old, name: 'Old bank', closedOn: state.today }]);
  // A closed account cannot be used by mistake.
  expect((await s.send('POST', '/api/bills', billInput({ everyMonths: 12, saveAhead: true, heldIn: old }))).statusCode).toBe(400);

  state = await s.ok('POST', `/api/accounts/${old}/reopen`);
  await s.ok('POST', `/api/accounts/${old}/reopen`);
  expect(state.accounts.find((a) => a.id === old)).toMatchObject({ balanceCents: 0, balanceOn: null });
  expect(state.closedAccounts).toEqual([]);
});

it('closes an empty account added by mistake without asking about money', async () => {
  const id = await account('Oops', 'vault');
  expect((await close(id, null, null)).json()).toMatchObject({ accounts: [], closedAccounts: [{ name: 'Oops' }] });
});

it('keeps holiday money out of the big-bill savings account', async () => {
  const [vault, savings] = [await account('Vault', 'vault'), await account('Savings', 'savings')];
  await s.ok('POST', '/api/funds', { kind: 'holiday', label: 'Holiday', accountId: vault, targetCents: null });
  expect((await close(vault, savings, 0)).statusCode).toBe(400);
  expect((await s.ok('GET', '/api/state')).accounts).toHaveLength(2);
});

it('waits until an open session is finished', async () => {
  const id = await account('Vault', 'vault');
  const { nextSession, me } = await s.ok('GET', '/api/state');
  await s.ok('POST', '/api/session', { month: nextSession, payerId: me.id });
  expect((await close(id, null, null)).json().message).toContain('session');
  await s.ok('POST', '/api/session/cancel');
  expect((await close(id, null, null)).statusCode).toBe(200);
});
