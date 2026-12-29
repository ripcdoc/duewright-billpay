import type { Cents } from './cents.ts';
import type { ISODate } from './dates.ts';
import type { SessionKey } from './paydays.ts';

export type Priority = 'survival' | 'required' | 'flexible';
export type PaidFrom = 'checking' | 'savings' | 'other';

/** A person's decision not to pay, or to pay only part. Different from skipping a bill for one month. */
export type NotPaying = {
  mode: 'none' | 'part' | 'paused';
  /** Only for 'part': what will be paid each time. */
  partCents?: Cents;
  /** Only for 'paused': the first day the bill counts again. */
  until?: ISODate;
  reason?: string;
  reviewDate?: ISODate;
  decidedBy: string;
  decidedOn: ISODate;
};

export type Bill = {
  id: string;
  name: string;
  priority: Priority;
  /** 1 = monthly, 3 = quarterly, 12 = yearly, and so on. null = one time only, unless `everyWeeks` is set. */
  everyMonths: number | null;
  /** For a bill that comes every week or every two weeks, counted from its due date. `everyMonths` is null then. */
  everyWeeks: 1 | 2 | null;
  /** null = nothing scheduled: a finished one-time bill, or a debt with no due date. */
  nextDue: ISODate | null;
  /** The day the biller uses, 1 to 31. Kept apart from nextDue so a 31st survives February. */
  dueDay: number;
  expectedCents: Cents;
  /** Already paid toward `nextDue`, when the rest of that bill is still owed. */
  partPaidCents: Cents;
  paidFrom: PaidFrom;
  saveAhead: boolean;
  startDate: ISODate;
  /** Set when a bill is retired. */
  endDate: ISODate | null;
  /** Days before the due date to remind. */
  leadDays: number[];
  notPaying: NotPaying | null;
};

export type Card = {
  id: string;
  name: string;
  balanceCents: Cents;
  minimumCents: Cents;
  /** Already paid toward the minimum that is due now, when the rest of it is still owed. */
  partPaidCents?: Cents;
  /** Pay this much and no interest is charged on it. null or missing = not given. */
  statementCents?: Cents | null;
  /** Hundredths of a percent: 1999 = 19.99%. null = unknown. */
  aprBasisPoints: number | null;
  /** The day of the month it is due. null = not entered. */
  dueDay: number | null;
  /** The due date still to pay. null until a due day is known. */
  nextDue: ISODate | null;
  notPaying: NotPaying | null;
};

export type FundKind = 'bill' | 'emergency' | 'unexpected' | 'holiday';

/** A labelled portion of the money held in one account. */
export type Fund = {
  id: string;
  label: string;
  kind: FundKind;
  billId: string | null;
  /** "Held in": the account where this money sits. */
  accountId: string;
  balanceCents: Cents;
  targetCents: Cents | null;
  /** The last session already added to. Stops one being counted twice. */
  contributedThrough: SessionKey | null;
};

export type Payment = {
  id: string;
  billId: string | null;
  sessionId: string | null;
  label: string;
  amountCents: Cents;
  fromFundCents: Cents;
  fundId: string | null;
  paidOn: ISODate;
  paidBy: string;
  cleared: boolean;
};

export type Session = {
  id: string;
  /** A month, or a payday when there are several a month. */
  month: SessionKey;
  status: 'active' | 'completed';
  startedBy: string;
};

export type Household = {
  bills: Bill[];
  funds: Fund[];
  sessions: Session[];
  payments: Payment[];
};
