/** Money is always a whole number of cents. */
export type Cents = number;

export function assertCents(value: number, what: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${what} must be a whole number of cents, got ${value}`);
  }
}

export function assertNotNegative(value: number, what: string): void {
  assertCents(value, what);
  if (value < 0) throw new RangeError(`${what} cannot be negative, got ${value}`);
}

export const sum = (values: Iterable<Cents>): Cents => {
  let total = 0;
  for (const v of values) total += v;
  return total;
};

/** Reads what a person types, such as "1,234.5" or "$12". Returns null if it is not a clear amount. */
export function parseMoney(text: string): Cents | null {
  const m = /^(-?)\$?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!m || (!m[2] && !m[3])) return null;
  const cents = Number(m[2]!.replaceAll(',', '') || 0) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? (m[1] && cents !== 0 ? -cents : cents) : null;
}

export function formatMoney(cents: Cents): string {
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${cents < 0 ? '-' : ''}$${whole}.${String(abs % 100).padStart(2, '0')}`;
}
