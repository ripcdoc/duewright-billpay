import { formatMoney } from '../../money/index.ts';
import type { AppState } from '../../server/store.ts';
import { Select, useApp } from '../ui.tsx';

export const UNTRACKED = "An untracked account";
const checkingOf = (state: AppState) => state.accounts.filter((a) => a.type === 'checking');
/** With one checking account the usual answer is nearly always right, so it is not asked in plain sight. */
export const asksPaidFrom = (state: AppState) => checkingOf(state).length > 1;
export const usualAccount = (state: AppState) => (state.billsFrom ? `account:${state.billsFrom}` : '');

/** Where a payment came from. `usual` is a first choice that is not one place, such as savings first and then checking. */
export function PaidFromSelect({ value, onValue, usual }: { value: string; onValue: (v: string) => void; usual?: string | undefined }) {
  const { state } = useApp();
  const accountName = (id: string) => state.accounts.find((a) => a.id === id)?.name ?? 'Savings';
  const options: Array<[string, string]> = [
    ...(usual ? [['', usual] as [string, string]] : []),
    ...checkingOf(state).map((a): [string, string] => [`account:${a.id}`, a.name]),
    ...state.funds.filter((f) => f.balanceCents > 0 || value === `fund:${f.id}`).map((f): [string, string] => [`fund:${f.id}`, `${accountName(f.accountId)}: ${f.label}, ${formatMoney(f.balanceCents)} there`]),
    ['untracked', UNTRACKED],
  ];
  // Recorded from an account that is closed now.
  if (!options.some(([v]) => v === value)) options.unshift([value, value === 'mixed' ? 'Savings and an account together' : value ? 'A closed account' : 'Checking']);
  return (
    <Select label="Paid from" value={value} onValue={onValue} options={options}
      hint={value === 'untracked' ? 'It counts as paid. No balance in Duewright changes.' : value.startsWith('fund:') ? 'It comes out of that savings item, not out of checking.' : undefined} />
  );
}
