/**
 * Takes the pictures in docs/screenshots with an invented household. Run `npm run build` first.
 * Node 22.18 or newer runs this file as it is: node scripts/screenshots.ts [folder]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import type { Page } from 'playwright-core';
import { addMonths, dateInMonth, monthOf } from '../src/money/index.ts';
import type { AppState, BillInput } from '../src/server/store.ts';

const out = resolve(process.argv[2] ?? 'docs/screenshots');
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });

async function takeAll(size: string, port: number, view: { width: number; height: number }, scale: number, touch: boolean) {
  const data = mkdtempSync(join(tmpdir(), 'duewright-shots-'));
  mkdirSync(join(out, size), { recursive: true });
  const server = spawn(process.execPath, ['dist/server/server/main.js'], { env: { ...process.env, DUEWRIGHT_DATA_DIR: data, DUEWRIGHT_PORT: String(port), DUEWRIGHT_UPDATE_CHECK: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ready) => server.stdout.once('data', ready));
  const context = await browser.newContext({ viewport: view, deviceScaleFactor: scale, isMobile: touch, hasTouch: touch, reducedMotion: 'reduce' });
  const page: Page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const base = `http://127.0.0.1:${port}`;
  let count = 0;
  const shot = async (name: string) => {
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); return document.fonts.ready; });
    await page.screenshot({ path: join(out, size, `${String(++count).padStart(2, '0')}-${name}.png`) });
  };
  const send = async (method: string, path: string, payload?: object): Promise<AppState> => {
    const res = await context.request.fetch(base + path, { method, headers: { 'x-duewright': '1' }, ...(payload && { data: payload }) });
    if (!res.ok()) throw new Error(`${method} ${path}: ${await res.text()}`);
    return res.json();
  };
  const open = async (path: string) => { await page.goto(`${base}/#${path}`); await page.reload(); await page.locator('h1').first().waitFor(); };
  const heading = (name: string | RegExp) => page.getByRole('heading', { name }).first().waitFor();
  const press = (name: string | RegExp) => page.getByRole('button', { name }).first().click();
  const type = (label: string, value: string) => page.getByLabel(label).first().fill(value);

  try {
    await open('/');
    await shot('first-sign-in');
    await type('Your name', 'Alex');
    await type('Password', 'an invented password');
    await press('Create my account');
    await page.getByText("I'm Dewey Hoot.").waitFor();
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await shot('welcome');
    await open('/bills');
    await shot('no-bills-yet');

    // The invented household.
    let state = await send('POST', '/api/people', { name: 'Sam', password: 'another invented password', current: 'an invented password' });
    const { today } = state;
    const month = monthOf(today);
    const due = (ahead: number, day: number) => dateInMonth(addMonths(month, ahead), day);
    await send('PUT', '/api/settings', { billDay: 3, timeZone: 'America/New_York' });
    const account = (name: string, type: string) => send('POST', '/api/accounts', { name, type, lastFour: null, ableFeatures: false });
    await account('Checking', 'checking');
    await account('Big-bill savings', 'savings');
    state = await account('Rainy day vault', 'vault');
    const idOf = (name: string) => state.accounts.find((a) => a.name === name)!.id;
    const bill = (name: string, cents: number, ahead: number, day: number, over: Partial<BillInput> = {}) => send('POST', '/api/bills', {
      name, category: null, website: 'https://example.com', phone: null, notes: null, autopay: false, priority: 'required', everyMonths: 1, nextDue: due(ahead, day), dueDay: day,
      expectedCents: cents, amountIsEstimate: true, balanceCents: null, paidFrom: 'checking', saveAhead: false, heldIn: null, leadDays: [7], consequence: null, ...over,
    } satisfies BillInput);
    const big = { saveAhead: true, heldIn: idOf('Big-bill savings'), leadDays: [60, 30, 7] };
    await bill('Electric', 9_400, 1, 14, { priority: 'survival', consequence: 'shutoff' });
    await bill('Water', 4_800, 1, 20, { priority: 'survival', consequence: 'shutoff', website: null, phone: '555-0100' });
    await bill('Internet', 6_000, 1, 9, { amountIsEstimate: false, autopay: true });
    await bill('Phone', 5_500, 1, 17, { amountIsEstimate: false });
    await bill('Car insurance', 54_000, 4, 12, { everyMonths: 6, ...big });
    await bill('Property tax', 96_000, 8, 31, { everyMonths: 12, ...big });
    const card = (name: string, balanceCents: number, minimumCents: number, aprBasisPoints: number) =>
      send('POST', '/api/cards', { name, lastFour: null, website: null, phone: null, balanceCents, minimumCents, aprBasisPoints, dueDay: null });
    await card('Blue card', 64_000, 3_500, 2_499);
    await send('POST', '/api/funds', { label: 'Emergency fund', kind: 'emergency', accountId: idOf('Rainy day vault'), targetCents: 100_000 });
    state = await send('POST', '/api/funds', { label: 'Unexpected expenses', kind: 'unexpected', accountId: idOf('Rainy day vault'), targetCents: null });
    const saved: Record<string, number> = { 'Car insurance': 18_000, 'Property tax': 40_000, 'Emergency fund': 60_000, 'Unexpected expenses': 15_000 };
    for (const name of ['Big-bill savings', 'Rainy day vault']) {
      const changes = Object.fromEntries(state.funds.filter((f) => f.accountId === idOf(name)).map((f) => [f.id, saved[f.label]! - f.balanceCents]));
      await send('PUT', `/api/accounts/${idOf(name)}/balance`, { realCents: Object.values(changes).reduce((a, b) => a + b, 0), changes });
    }
    const normal = state.plans.find((p) => p.id === 'normal')!;
    await send('PUT', '/api/plans/normal', { name: normal.name, settings: { ...normal.settings, livingCents: 60_000, unexpectedCents: 2_500, emergencyCents: 5_000 } });
    await send('POST', '/api/tasks', { name: 'Send in the property tax rebate form', notes: null, nextDue: due(1, 6), dueDay: 6, everyMonths: 12, leadDays: 30 });
    await send('POST', '/api/setup-done');

    await open('/');
    await shot('home');
    await open('/bills');
    await shot('bills');
    await open('/savings');
    await shot('savings');
    await open('/reminders');
    await shot('reminders');

    await open('/session');
    await shot('session-start');
    await press('Start for real');
    await heading('How much is in checking right now?');
    await type('Checking balance', '1650.00');
    await shot('session-checking');
    await press('Next');
    await heading('Blue card');
    await shot('session-card');
    await press('Next');
    await heading('Big-bill savings');
    await shot('session-savings');
    await press('Next');
    await heading('Rainy day vault');
    await press('Next');
    await heading('Any new or unexpected bills?');
    await shot('session-new-bills');
    await press("That's everything");
    await heading("Choose this month's plan");
    await shot('session-plan');
    await page.getByRole('heading', { name: / with Normal$/ }).evaluate((e) => e.scrollIntoView());
    await page.screenshot({ path: join(out, size, `${String(++count).padStart(2, '0')}-session-plan-result.png`) });
    await press('Use this plan and start paying');
    await page.getByText('This month\'s list').waitFor();
    await shot('pay-a-bill');
    const paid: Record<string, string> = { Electric: '91.27', Water: '46.10' };
    let shown = false;
    for (;;) {
      const title = page.locator('h1');
      const name = await title.innerText();
      if (name === 'Every bill is dealt with') break;
      if (!shown && name === 'Electric') {
        // example.com is not opened: only the app's own question is needed.
        await page.getByRole('link', { name: 'Pay on their website' }).evaluate((a) => { a.addEventListener('click', (e) => e.preventDefault()); (a as HTMLElement).click(); });
        await heading('Did the payment go through?');
        await shot('did-it-go-through');
        await press('Yes, it went through');
        await type('How much did you really pay?', '91.27');
        await type('Confirmation number (optional)', '4417-208');
        await shot('record-the-payment');
        shown = true;
      } else {
        await press("I've paid it");
        if (paid[name]) await type('How much did you really pay?', paid[name]);
      }
      await press('Save this payment');
      const keep = page.getByRole('button', { name: /^No, keep/ });
      await page.waitForFunction((n) => { const h = document.querySelector('h1'); return !h || h.textContent !== n; }, name);
      if (await keep.count()) {
        if (name === 'Electric') await shot('update-the-amount');
        await keep.click();
      }
      await title.waitFor();
    }
    await press('Next');
    await heading(/^Move \$/);
    await shot('one-transfer');
    while (await page.getByRole('button', { name: "I've moved it" }).count()) {
      const before = await page.locator('h1').innerText();
      await press("I've moved it");
      await page.waitForFunction((t) => document.querySelector('h1')?.textContent !== t, before);
    }
    await press('Next');
    await heading(/all together/);
    await shot('session-summary');
    await press('Finish the session');
    await heading(/is done$/);
    await shot('session-done');

    await open('/one-off');
    await type('What is it?', 'Tow truck');
    await type('How much?', '95.00');
    await press('Next');
    await heading(/^Can Tow truck wait/);
    await shot('something-came-up');
    await press('No, pay it now');
    await type('How much is in checking right now?', '700.00');
    await page.getByLabel('Money set aside for unexpected expenses').check();
    await shot('where-the-money-comes-from');
    await open('/payments');
    await shot('payments');

    // A tight month, shown in practice so the finished session above stays as it is.
    await open('/session');
    await press('Practice first');
    await heading('How much is in checking right now?');
    await shot('practice');
    await type('Checking balance', '420.00');
    await press('Next');
    if (await page.getByRole('heading', { name: 'Which of these have left your account?' }).waitFor({ timeout: 2_000 }).then(() => true, () => false)) {
      await press('All of them have');
      await press('Next');
    }
    for (const name of ['Blue card', 'Big-bill savings', 'Rainy day vault']) { await heading(name); await press('Next'); }
    await press("That's everything");
    await heading(/ with Normal$/);
    await page.getByRole('heading', { name: / with Normal$/ }).evaluate((e) => e.scrollIntoView());
    await page.screenshot({ path: join(out, size, `${String(++count).padStart(2, '0')}-short-month.png`) });

    // More screens, for the user manual.
    await press('Stop practicing');
    await page.getByText('Nothing here changes your real records.').waitFor({ state: 'hidden' });
    await bill('Movie streaming', 1_599, 2, 11, { priority: 'flexible', subscription: true, amountIsEstimate: false });
    await bill('Music app', 1_099, 2, 21, { priority: 'flexible', subscription: true, amountIsEstimate: false });
    await card('Green card', 120_000, 4_000, 1_999);
    await open('/more');
    await shot('more');
    await open('/accounts/new');
    await shot('add-an-account');
    await open('/bills/new');
    await type('Who is it from?', 'Water');
    await type('Expected amount', '48.00');
    await shot('add-a-bill');
    await open('/cards/new');
    await shot('add-a-card');
    await open('/cards');
    await shot('cards');
    await open('/payoff');
    await type('Extra to pay each month', '50.00');
    await shot('pay-off-my-cards');
    await open('/plans/normal');
    await shot('monthly-plan');
    await open('/subscriptions');
    await shot('subscriptions');
    await open('/settings');
    await shot('settings');
    await open('/two-step');
    await shot('two-factor');
    await open('/handover');
    await shot('if-something-happens');
    await page.route('**/api/state', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...await res.json(), update: { checkedAt: null, newer: '9.9.9' }, selfUpdate: { last: null } } });
    });
    await open('/about');
    await shot('update');
    await page.unroute('**/api/state');
    const water = state.bills.find((b) => b.name === 'Water')!.id;
    await send('POST', '/api/bill-notes', { key: `bill:${water}`, note: 'Called about the late fee. They took it off.', notedOn: today });
    await open(`/notes/bill/${water}`);
    await shot('dated-notes');
    console.log(`${size}: ${count} pictures`);
  } finally {
    await context.close();
    server.kill();
    await new Promise((done) => server.once('exit', done));
    rmSync(data, { recursive: true });
  }
}

try {
  await Promise.all([
    takeAll('phone', 8301, { width: 390, height: 844 }, 3, true),
    takeAll('desktop', 8302, { width: 1280, height: 800 }, 2, false),
  ]);
} finally {
  await browser.close();
}
