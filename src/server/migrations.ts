/**
 * Database changes, oldest first. Never edit one that has been released: add another.
 * STRICT tables make SQLite refuse money that is not a whole number of cents.
 */
export const migrations: ReadonlyArray<{ version: number; name: string; sql: string }> = [
  {
    version: 1,
    name: 'initial',
    sql: `
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('checking', 'vault', 'savings')),
  last_four TEXT CHECK (last_four IS NULL OR last_four GLOB '[0-9][0-9][0-9][0-9]'),
  able_features INTEGER NOT NULL DEFAULT 0 CHECK (able_features IN (0, 1)),
  balance_cents INTEGER NOT NULL DEFAULT 0,
  balance_on TEXT
) STRICT;

CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  last_four TEXT CHECK (last_four IS NULL OR last_four GLOB '[0-9][0-9][0-9][0-9]'),
  website TEXT,
  phone TEXT,
  balance_cents INTEGER NOT NULL DEFAULT 0,
  minimum_cents INTEGER NOT NULL DEFAULT 0 CHECK (minimum_cents >= 0),
  apr_basis_points INTEGER CHECK (apr_basis_points IS NULL OR apr_basis_points >= 0),
  due_day INTEGER CHECK (due_day IS NULL OR due_day BETWEEN 1 AND 31),
  end_date TEXT
) STRICT;

-- A debt with no due date is a one-time bill whose next_due is null and balance_cents is set.
CREATE TABLE bills (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT,
  website TEXT,
  phone TEXT,
  notes TEXT,
  autopay INTEGER NOT NULL DEFAULT 0 CHECK (autopay IN (0, 1)),
  priority TEXT NOT NULL CHECK (priority IN ('survival', 'required', 'flexible')),
  every_months INTEGER CHECK (every_months IS NULL OR every_months >= 1),
  next_due TEXT,
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  expected_cents INTEGER NOT NULL CHECK (expected_cents >= 0),
  amount_is_estimate INTEGER NOT NULL DEFAULT 1 CHECK (amount_is_estimate IN (0, 1)),
  balance_cents INTEGER CHECK (balance_cents IS NULL OR balance_cents >= 0),
  paid_from TEXT NOT NULL CHECK (paid_from IN ('checking', 'savings', 'other')),
  save_ahead INTEGER NOT NULL DEFAULT 0 CHECK (save_ahead IN (0, 1)),
  lead_days TEXT NOT NULL DEFAULT '[60,30,7]' CHECK (json_valid(lead_days)),
  -- Shown once if someone chooses not to pay, such as a utility shutoff.
  consequence TEXT,
  start_date TEXT NOT NULL,
  end_date TEXT
) STRICT;

-- One row per decision, so the history of who decided what is kept. The current one has no ended_on.
CREATE TABLE not_paying (
  id TEXT PRIMARY KEY,
  bill_id TEXT REFERENCES bills(id),
  card_id TEXT REFERENCES cards(id),
  mode TEXT NOT NULL CHECK (mode IN ('none', 'part', 'paused')),
  part_cents INTEGER CHECK (part_cents IS NULL OR part_cents >= 0),
  until TEXT,
  reason TEXT,
  review_date TEXT,
  decided_by TEXT NOT NULL REFERENCES people(id),
  decided_on TEXT NOT NULL,
  ended_by TEXT REFERENCES people(id),
  ended_on TEXT,
  CHECK ((bill_id IS NULL) <> (card_id IS NULL)),
  CHECK (mode <> 'part' OR part_cents IS NOT NULL),
  CHECK (mode <> 'paused' OR until IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX one_current_choice_per_bill ON not_paying(bill_id) WHERE ended_on IS NULL AND bill_id IS NOT NULL;
CREATE UNIQUE INDEX one_current_choice_per_card ON not_paying(card_id) WHERE ended_on IS NULL AND card_id IS NOT NULL;

CREATE TABLE debt_items (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL REFERENCES bills(id),
  title TEXT NOT NULL,
  deadline TEXT NOT NULL,
  notes TEXT,
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1))
) STRICT;

CREATE TABLE funds (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bill', 'emergency', 'unexpected', 'holiday')),
  bill_id TEXT UNIQUE REFERENCES bills(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  target_cents INTEGER CHECK (target_cents IS NULL OR target_cents >= 0),
  contributed_through TEXT,
  CHECK ((kind = 'bill') = (bill_id IS NOT NULL))
) STRICT;

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  living_cents INTEGER NOT NULL DEFAULT 0 CHECK (living_cents >= 0),
  holiday_cents INTEGER NOT NULL DEFAULT 0 CHECK (holiday_cents >= 0),
  unexpected_cents INTEGER NOT NULL DEFAULT 0 CHECK (unexpected_cents >= 0),
  emergency_cents INTEGER NOT NULL DEFAULT 0 CHECK (emergency_cents >= 0),
  extra_card_mode TEXT NOT NULL DEFAULT 'fixed' CHECK (extra_card_mode IN ('fixed', 'rest')),
  extra_card_cents INTEGER NOT NULL DEFAULT 0 CHECK (extra_card_cents >= 0)
) STRICT;
-- Amounts are entered on screen. Only Normal pays whatever is left to cards.
INSERT INTO plans (id, name, extra_card_mode) VALUES
  ('normal', 'Normal', 'rest'), ('december', 'December', 'fixed'), ('tight', 'Tight Month', 'fixed');

CREATE TABLE month_plans (
  month TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES plans(id),
  overrides TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(overrides))
) STRICT;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('active', 'completed')),
  started_by TEXT NOT NULL REFERENCES people(id),
  started_at TEXT NOT NULL,
  completed_at TEXT,
  progress TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(progress))
) STRICT;
CREATE UNIQUE INDEX one_active_session ON sessions(status) WHERE status = 'active';

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  bill_id TEXT REFERENCES bills(id),
  card_id TEXT REFERENCES cards(id),
  session_id TEXT REFERENCES sessions(id),
  label TEXT NOT NULL,
  due_date TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  from_fund_cents INTEGER NOT NULL DEFAULT 0 CHECK (from_fund_cents BETWEEN 0 AND amount_cents),
  fund_id TEXT REFERENCES funds(id),
  source TEXT NOT NULL CHECK (source IN ('checking', 'living', 'unexpected', 'emergency', 'savings', 'other')),
  paid_on TEXT NOT NULL,
  paid_by TEXT NOT NULL REFERENCES people(id),
  confirmation TEXT,
  cleared INTEGER NOT NULL DEFAULT 0 CHECK (cleared IN (0, 1)),
  note TEXT
) STRICT;
CREATE INDEX payments_by_bill ON payments(bill_id, paid_on);

CREATE TABLE skips (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  bill_id TEXT REFERENCES bills(id),
  card_id TEXT REFERENCES cards(id),
  reason TEXT NOT NULL,
  skipped_by TEXT NOT NULL REFERENCES people(id)
) STRICT;

-- Every change to a portion, so its balance can always be explained.
CREATE TABLE fund_movements (
  id TEXT PRIMARY KEY,
  fund_id TEXT NOT NULL REFERENCES funds(id),
  amount_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  session_id TEXT REFERENCES sessions(id),
  payment_id TEXT REFERENCES payments(id),
  moved_on TEXT NOT NULL,
  moved_by TEXT NOT NULL REFERENCES people(id)
) STRICT;

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  person_id TEXT REFERENCES people(id),
  action TEXT NOT NULL,
  detail TEXT NOT NULL
) STRICT;
`,
  },
  {
    version: 2,
    name: 'sign-in',
    sql: `
CREATE TABLE login_sessions (
  token_hash TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE login_failures (name TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX login_failures_by_name ON login_failures(name, at);
`,
  },
  {
    version: 3,
    name: 'reminders',
    sql: `
-- Yearly or one-time jobs that are not bills, such as an application to send in.
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  notes TEXT,
  next_due TEXT,
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  every_months INTEGER CHECK (every_months IS NULL OR every_months >= 1),
  lead_days INTEGER NOT NULL DEFAULT 14 CHECK (lead_days >= 0),
  end_date TEXT
) STRICT;

-- The twice-a-year savings account checkup, and its limited number of investment changes per year.
CREATE TABLE account_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL CHECK (kind IN ('checkup', 'exchange')),
  done_on TEXT NOT NULL,
  done_by TEXT NOT NULL REFERENCES people(id)
) STRICT;

CREATE TABLE snoozes (
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  date TEXT NOT NULL,
  until TEXT NOT NULL,
  PRIMARY KEY (kind, ref_id, date)
) STRICT;
`,
  },
  {
    version: 4,
    name: 'phone reminders',
    sql: `
-- Each phone reminder goes out once. -1 means it has no lead time.
CREATE TABLE pushes_sent (
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  date TEXT NOT NULL,
  lead_days INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref_id, date, lead_days)
) STRICT;
`,
  },
  {
    version: 5,
    name: 'card due dates',
    sql: `
ALTER TABLE cards ADD COLUMN next_due TEXT;
-- Cards that already have a due day start with the first one from today on, never overdue.
UPDATE cards SET next_due = strftime('%Y-%m-', 'now') || printf('%02d', min(due_day, CAST(strftime('%d', 'now', 'start of month', '+1 month', '-1 day') AS INTEGER)))
  WHERE due_day IS NOT NULL;
UPDATE cards SET next_due = strftime('%Y-%m-', 'now', 'start of month', '+1 month')
    || printf('%02d', min(due_day, CAST(strftime('%d', 'now', 'start of month', '+2 months', '-1 day') AS INTEGER)))
  WHERE next_due < date('now');
`,
  },
  {
    version: 6,
    name: 'email reminders and two-step sign-in',
    sql: `
-- The same as pushes_sent, for reminders sent by email.
CREATE TABLE emails_sent (
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  date TEXT NOT NULL,
  lead_days INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref_id, date, lead_days)
) STRICT;

-- One row for each person who has it on. last_step stops a code from being used twice.
CREATE TABLE two_step (
  person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  last_step INTEGER NOT NULL
) STRICT;

CREATE TABLE backup_codes (
  code_hash TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE
) STRICT;
`,
  },
  {
    version: 7,
    name: 'card statements and limits, and things to look into',
    sql: `
-- What to pay to avoid interest, as last read from the card's site and lowered by payments. null means it was not given.
ALTER TABLE cards ADD COLUMN statement_cents INTEGER CHECK (statement_cents IS NULL OR statement_cents >= 0);
ALTER TABLE cards ADD COLUMN limit_cents INTEGER CHECK (limit_cents IS NULL OR limit_cents >= 0);

-- Letters or bills nobody was sure about.
CREATE TABLE follow_ups (
  id TEXT PRIMARY KEY,
  note TEXT NOT NULL,
  added_on TEXT NOT NULL,
  added_by TEXT NOT NULL REFERENCES people(id),
  done_on TEXT
) STRICT;
`,
  },
  {
    version: 8,
    name: 'price increases already seen',
    sql: `
-- The higher price someone has seen. The app speaks up again only if it goes above this.
ALTER TABLE bills ADD COLUMN price_seen_cents INTEGER;
`,
  },
  {
    version: 9,
    name: 'which bills are subscriptions',
    sql: `
ALTER TABLE bills ADD COLUMN is_subscription INTEGER NOT NULL DEFAULT 0 CHECK (is_subscription IN (0, 1));
`,
  },
  {
    version: 10,
    name: 'closing accounts',
    sql: `
-- A closed account stays, because old records point to it. It is no longer shown or used.
ALTER TABLE accounts ADD COLUMN closed_on TEXT;
`,
  },
  {
    version: 11,
    name: 'part payments',
    sql: `
-- Already paid toward next_due, when the rest of that bill is still owed.
ALTER TABLE bills ADD COLUMN part_paid_cents INTEGER NOT NULL DEFAULT 0 CHECK (part_paid_cents >= 0);
`,
  },
  {
    version: 12,
    name: 'part payments on cards, and correcting payments',
    sql: `
-- Already paid toward a card's minimum, when the rest of that minimum is still owed.
ALTER TABLE cards ADD COLUMN part_paid_cents INTEGER NOT NULL DEFAULT 0 CHECK (part_paid_cents >= 0);
-- What recording this payment changed, as JSON, so that it can be taken back without touching later corrections. null for older payments.
ALTER TABLE payments ADD COLUMN changed TEXT;
`,
  },
  {
    version: 13,
    name: 'dated notes and transfers',
    sql: `
-- What happened with a bill or card and when. The notes on the bill itself are for things that are always true.
CREATE TABLE bill_notes (
  id TEXT PRIMARY KEY,
  bill_id TEXT REFERENCES bills(id),
  card_id TEXT REFERENCES cards(id),
  note TEXT NOT NULL,
  noted_on TEXT NOT NULL,
  noted_by TEXT NOT NULL REFERENCES people(id),
  CHECK ((bill_id IS NULL) <> (card_id IS NULL))
) STRICT;

-- Money moved from one account to another. null means checking, where there is not exactly one checking account.
CREATE TABLE transfers (
  id TEXT PRIMARY KEY,
  from_account_id TEXT REFERENCES accounts(id),
  to_account_id TEXT REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason TEXT NOT NULL,
  moved_on TEXT NOT NULL,
  moved_by TEXT NOT NULL REFERENCES people(id)
) STRICT;

-- The account that from_fund_cents came out of. null for payments recorded before this.
ALTER TABLE payments ADD COLUMN from_account_id TEXT REFERENCES accounts(id);
`,
  },
  {
    version: 14,
    name: 'bills that come every week or two',
    sql: `
-- Set instead of every_months. The next date is counted in weeks from the one before.
ALTER TABLE bills ADD COLUMN every_weeks INTEGER CHECK (every_weeks IS NULL OR (every_weeks IN (1, 2) AND every_months IS NULL));
`,
  },
  {
    version: 15,
    name: 'what has left checking',
    sql: `
-- As for payments: 0 until someone says it has left checking. Transfers from before this are asked about once.
ALTER TABLE transfers ADD COLUMN cleared INTEGER NOT NULL DEFAULT 0 CHECK (cleared IN (0, 1));
-- 1 when the checking balance that was entered last already has it taken off.
ALTER TABLE transfers ADD COLUMN in_balance INTEGER NOT NULL DEFAULT 0 CHECK (in_balance IN (0, 1));
ALTER TABLE payments ADD COLUMN in_balance INTEGER NOT NULL DEFAULT 0 CHECK (in_balance IN (0, 1));
UPDATE payments SET in_balance = cleared;
-- A checking balance entered by hand since the last session began may or may not have them. Nothing is claimed about it.
CREATE TEMP TABLE by_hand AS SELECT 1 FROM audit_log l JOIN accounts a ON a.type = 'checking' AND l.detail LIKE '% as the balance of "' || a.name || '"'
  WHERE l.action = 'balance' AND l.at > (SELECT coalesce(max(started_at), '') FROM sessions);
UPDATE payments SET in_balance = 1 WHERE EXISTS (SELECT 1 FROM by_hand);
UPDATE transfers SET in_balance = 1 WHERE EXISTS (SELECT 1 FROM by_hand);
DROP TABLE by_hand;
`,
  },
  {
    version: 16,
    name: 'which account pays the bills',
    sql: `
-- The balance the last session started from says which account it was, when only one checking account holds it.
CREATE TEMP TABLE bill_account AS SELECT a.id FROM accounts a
  WHERE a.type = 'checking' AND a.closed_on IS NULL AND a.balance_on IS NOT NULL
    AND a.balance_cents = (SELECT json_extract(progress, '$.checkingCents') FROM sessions WHERE json_extract(progress, '$.checkingCents') IS NOT NULL ORDER BY started_at DESC LIMIT 1);
INSERT OR IGNORE INTO settings (key, value) SELECT 'billsFrom', min(id) FROM bill_account HAVING count(*) = 1;
-- Version 15 claimed nothing about a balance entered by hand. The balance the session started from has none of its payments taken off.
UPDATE payments SET in_balance = 0 WHERE cleared = 0 AND (SELECT count(*) FROM bill_account) = 1;
UPDATE transfers SET in_balance = 0 WHERE cleared = 0 AND (SELECT count(*) FROM bill_account) = 1;
DROP TABLE bill_account;
`,
  },
  {
    version: 17,
    name: 'which account each payment came from',
    sql: `
-- The checking account. NULL is the one that usually pays the bills, for payments from before this. Not used when source is 'other'.
ALTER TABLE payments ADD COLUMN account_id TEXT REFERENCES accounts(id);
-- 1 for money moved into a checking account after its balance was entered.
ALTER TABLE transfers ADD COLUMN loads INTEGER NOT NULL DEFAULT 0 CHECK (loads IN (0, 1));
`,
  },
  {
    version: 18,
    name: 'ticked payments that the balance does not have yet',
    sql: `
-- Versions 15 and 16 took a tick to mean that the balance already had the payment off it. But a session's payments all come after its starting balance.
-- So while that balance is still the one in use, they are not off it, ticked or not. A newer balance is left alone.
CREATE TEMP TABLE start AS SELECT a.id AS account_id, s.id AS session_id, s.started_at, s.progress
  FROM accounts a JOIN (SELECT * FROM sessions WHERE json_extract(progress, '$.checkingCents') IS NOT NULL ORDER BY started_at DESC LIMIT 1) s
  WHERE a.type = 'checking' AND a.closed_on IS NULL AND a.balance_on IS NOT NULL AND a.balance_cents = json_extract(s.progress, '$.checkingCents')
    AND (a.id = (SELECT value FROM settings WHERE key = 'billsFrom') OR (SELECT count(*) FROM accounts WHERE type = 'checking' AND closed_on IS NULL) = 1);
UPDATE payments SET in_balance = 0 WHERE EXISTS (SELECT 1 FROM start s WHERE coalesce(payments.account_id, s.account_id) = s.account_id
  AND (payments.session_id = s.session_id OR (payments.session_id IS NULL AND payments.paid_on > date(s.started_at))));
UPDATE transfers SET in_balance = 0 WHERE EXISTS (SELECT 1 FROM start s WHERE coalesce(transfers.from_account_id, s.account_id) = s.account_id
  AND transfers.reason LIKE 'Set aside for %' AND transfers.moved_on >= date(s.started_at, '-1 day')
  AND EXISTS (SELECT 1 FROM json_each(s.progress, '$.transfers') d WHERE d.key = transfers.to_account_id AND d.value = 'done'));
DROP TABLE start;
`,
  },
];
