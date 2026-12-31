import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import type { Browser, Locator, Page } from 'playwright-core';
import Database from 'better-sqlite3';
import { addMonths, monthOf } from '../../src/money/index.ts';
import { codeAt, stepOf } from '../../src/server/two-step.ts';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';

/** Uses the Chrome already on the machine, or the one named in CHROME_PATH. */
const launch = () => chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
let port = 8200;
let browser: Browser;
let page: Page;
let server: ChildProcess;
let folder: string;
let problems: string[];

async function startServer() {
  server = spawn(process.execPath, ['dist/server/server/main.js'], { env: { ...process.env, DUEWRIGHT_DATA_DIR: folder, DUEWRIGHT_PORT: String(port), DUEWRIGHT_UPDATE_CHECK: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr!.on('data', (text) => problems.push(`Server: ${text}`));
  await new Promise((ready) => server.stdout!.once('data', ready));
}
const stopServer = () => new Promise((done) => { server.once('exit', done); server.kill(); });

beforeAll(async () => { browser = await launch(); });
afterAll(() => browser.close());
beforeEach(async () => {
  port++;
  folder = mkdtempSync(join(tmpdir(), 'duewright-browser-'));
  problems = [];
  await startServer();
  page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  page.setDefaultTimeout(5_000);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('request', (r) => { if (!r.url().startsWith(`http://127.0.0.1:${port}/`) && !/^(data|blob):/.test(r.url())) problems.push(`Outside request: ${r.url()}`); });
});
afterEach(async (test) => {
  if (test.task.result?.state === 'fail') console.log(`On screen when it failed:\n${await page.locator('body').innerText()}`);
  await page.close();
  await stopServer();
  rmSync(folder, { recursive: true });
  expect(problems).toEqual([]);
});

const open = (path: string) => page.goto(`http://127.0.0.1:${port}/#${path}`);
const heading = (text: string | RegExp) => page.getByRole('heading', { name: text }).first().waitFor();
const press = (name: string | RegExp) => page.getByRole('button', { name }).first().click();
const follow = (name: string | RegExp) => page.getByRole('link', { name }).first().click();
const type = (label: string | RegExp, value: string) => page.getByLabel(label).first().fill(value);
let shots = 0;
/** Nothing may scroll sideways. Set SHOTS to a folder to keep a picture of each screen checked. */
const fits = async () => {
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `s-${String(++shots).padStart(2, '0')}.png`), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth), page.url()).toBeLessThanOrEqual(360);
};
/** How far the text stands out from what is really behind it, as drawn. 4.5 is the least that is easy to read. */
const contrastOf = (place: Locator) => place.evaluate((e) => {
  const numbers = (color: string) => color.match(/[\d.]+/g)!.map(Number);
  let behind: Element = e;
  while (numbers(getComputedStyle(behind).backgroundColor)[3] === 0) behind = behind.parentElement!;
  const [low, high] = [getComputedStyle(e).color, getComputedStyle(behind).backgroundColor].map((color) => {
    const [r, g, b] = numbers(color).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  }).sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
});
const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

async function createAccount() {
  await open('/');
  await heading('Welcome. Who are you?');
  await type('Your name', 'Alex');
  await type('Password', 'correct horse');
  await press('Create my account');
  await page.getByText("I'm Dewey Hoot.").waitFor();
}
/** Answers the balance questions up to the plan. */
async function answerBalances(checking: string) {
  await heading('How much is in checking right now?');
  await fits();
  await type('Checking balance', checking);
  await press('Next');
  // The answer is saved first. Reading the title too early would leave this one screen behind.
  await page.waitForFunction(() => document.querySelector('h1')?.textContent !== 'How much is in checking right now?');
  for (;;) {
    const title = page.locator('h1');
    await title.waitFor();
    const text = await title.innerText();
    if (text.startsWith('Any new')) break;
    await fits();
    // A new account has no balance yet, and the app must be told one.
    const real = page.getByLabel('What does the account show right now?');
    if (await real.count() && await real.inputValue() === '') await real.fill('0');
    await press('Next');
    await page.waitForFunction((t) => document.querySelector('h1')?.textContent !== t, text);
  }
  await press("That's everything");
  await heading("Choose this month's plan");
}

it('keeps the NoBull credit centered at the bottom of the sign-in and About screens, and nowhere else', async () => {
  const credit = page.locator('.credit');
  /** How far the credit is from the bottom of what is above the tabs, and from the middle of its column. */
  const place = () => credit.evaluate((e) => {
    const words = document.createRange();
    words.selectNodeContents(e);
    const [box, text, column] = [e.getBoundingClientRect(), words.getBoundingClientRect(), e.parentElement!.getBoundingClientRect()];
    const tabs = document.querySelector('.tabs');
    const below = tabs && getComputedStyle(tabs).display !== 'none' ? tabs.getBoundingClientRect().height : 0;
    const end = Math.max(document.documentElement.scrollHeight, window.innerHeight);
    return { gap: Math.abs(end - below - (box.bottom + window.scrollY)), off: Math.abs((text.left + text.right) / 2 - (column.left + column.right) / 2) };
  });
  const check = async () => {
    for (const [width, height] of [[360, 740], [360, 1600], [1280, 800], [1280, 1600]] as const) {
      await page.setViewportSize({ width, height });
      await credit.scrollIntoViewIfNeeded();
      const { gap, off } = await place();
      expect(gap, `${width} x ${height}, from the bottom`).toBeLessThanOrEqual(1);
      expect(off, `${width} x ${height}, from the middle`).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 360, height: 740 });
  };
  await open('/');
  await heading('Welcome. Who are you?');
  await check();
  await createAccount();
  expect(await credit.count()).toBe(0);
  await open('/about');
  await heading('About');
  await check();
  // The bull's head is there once, in the version made for the background.
  for (const [colorScheme, file] of [['light', /nobull-mark-(?!on-dark)/], ['dark', /nobull-mark-on-dark/]] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, colorScheme);
    const shown = credit.locator('img:visible');
    expect(await shown.count(), colorScheme).toBe(1);
    expect(await shown.getAttribute('src')).toMatch(file);
    expect(await shown.evaluate((e: HTMLImageElement) => e.decode().then(() => e.naturalWidth))).toBe(176);
  }
  await fits();
});

it('13: an empty install is set up on screen and runs a session', async () => {
  await createAccount();
  expect(await page.getByRole('img', { name: /Dewey Hoot/ }).count()).toBe(1);
  await fits();
  await follow('Paydays and time zone');
  await type('Day of the month', String(Number(day(0).slice(8))));
  await press('Save');
  await page.getByText('✓ Saved.').waitFor();
  await follow('Back');
  await follow('Savings and accounts');
  await type('Account name', 'Rainy day savings');
  await press('Save this account');
  await heading('Set up');
  await follow('Bills and debts');
  await type('Who is it from?', 'Sample power');
  await type('Next due date', day(1));
  await type('Expected amount', '80');
  await press('Save this bill');
  await heading('Set up');
  await follow('Bills and debts');
  await type('Who is it from?', 'Sample insurance');
  await page.getByLabel('How often does it come?').selectOption('12');
  await type('Next due date', `${Number(day(0).slice(0, 4)) + 1}${day(-31).slice(4, 8)}15`);
  await type('Expected amount', '600');
  await page.getByLabel('Save for it a little each month').check();
  await press('Save this bill');
  await follow('Credit cards');
  await type('Card name', 'Blue card');
  await type('Current balance', '300');
  await type('Minimum payment', '25');
  await type('APR', '24.99');
  await press('Save this card');
  await press("That's enough for now");
  await follow(/^Start the/);
  await press('Start for real');
  await answerBalances('1000');
  await fits();
  await press('Use this plan and start paying');

  await heading('Sample power');
  await fits();
  await press("I've paid it");
  await type('How much did you really pay?', '82.50');
  await press('Save this payment');
  await press('Yes, expect $82.50');
  await heading('Blue card');
  // A stop and restart in the middle loses nothing.
  await stopServer();
  await startServer();
  await page.reload();
  await heading('Blue card');
  await press("I've paid it");
  await press('Save this payment');
  await heading('Every bill is dealt with');
  await press('Next');
  await heading(/^Move \$/);
  await fits();
  await press("I've moved it");
  await press('Next');
  await heading(/all together/);
  await fits();
  await press('Finish the session');
  await heading(/is done$/);
  await follow(/^Print this month's report/);
  await heading(/ report$/);
  await page.getByText(/^estimate \$/).first().waitFor();
  await fits();
  // The button opens the print window, and paper gets the report without the menu or buttons.
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = 'yes'; }; });
  await press('Print or save as PDF');
  expect(await page.evaluate(() => document.body.dataset.printed)).toBe('yes');
  await page.emulateMedia({ media: 'print' });
  expect(await page.getByRole('navigation').count()).toBe(0);
  expect(await page.getByRole('button').count()).toBe(0);
  expect(await page.getByRole('heading', { name: / report$/ }).isVisible()).toBe(true);
  if (process.env['SHOTS']) await page.pdf({ path: `${process.env['SHOTS']}/report.pdf`, format: 'Letter' });
  await page.emulateMedia({ media: null });
  await open('/payments');
  await follow('Report to print');
  await heading(/ report$/);
  await open('/bills');
  await page.getByText('$82.50').waitFor();
  // The card is listed here too, so nobody thinks it is missing.
  await page.getByRole('link', { name: /^Blue card/ }).waitFor();
});

it('practices on sample data, handles a one-off, and leaves real records alone', async () => {
  await createAccount();
  await press('Look around with sample data');
  await page.getByText('Sample data.').waitFor();
  await fits();
  await follow(/^Start the/);
  await press('Practice first');
  await page.getByText('Nothing here changes your real records.').waitFor();
  await answerBalances('150');
  await page.getByText(/^Short by/).first().waitFor();
  expect(await page.getByRole('button', { name: 'Use this plan' }).isDisabled()).toBe(true);
  expect(await page.locator('img[alt=""], img[alt*="Dewey"]').count()).toBe(0);
  await fits();
  await page.getByLabel("I've seen what is short").check();
  await press('Use this plan and start paying');
  await page.getByText('Stop or finish early').click();
  await press('Finish early');
  await page.getByLabel('Skip these this month').check();
  await press('Finish the session');
  await heading(/is done$/);
  // A practice report can be printed too, and says what it is, even on paper.
  await follow(/^Print this month's report/);
  await heading(/ report$/);
  await page.emulateMedia({ media: 'print' });
  // The screen has a title ending in "report" while it loads, so wait for the report itself.
  await page.getByText('These are not real records.').waitFor();
  await page.emulateMedia({ media: null });
  await page.getByText('Session finished early').first().waitFor();
  await fits();
  await press('Stop practicing');
  await page.getByRole('link', { name: /^Start the/ }).waitFor();

  await follow('Something came up');
  await type('What is it?', 'Sample tow truck');
  await type('How much?', '60');
  await press('Next');
  await press('No, pay it now');
  await page.getByLabel('Money set aside for unexpected expenses').check();
  await page.getByText('$60.00 would be left.').waitFor();
  await fits();
  await press('Record it as paid');
  await follow('Yes, make it a regular bill');
  expect(await page.getByLabel('Who is it from?').inputValue()).toBe('Sample tow truck');
  await open('/payments');
  await page.getByText('Sample tow truck').waitFor();
  await fits();
  // Sample insurance has $250 of $600, rounded down so a bar is only full when the goal is met.
  await open('/savings');
  const insurance = page.getByRole('link', { name: /^Sample car insurance/ });
  expect(await insurance.locator('.progress > span').getAttribute('style')).toBe('width: 41%;');
  await open('/payoff');
  await type('Extra to pay each month', '50');
  await page.getByText(/^Paid off in/).waitFor();
  await page.getByText(/less interest\.$/).waitFor();
  await page.getByLabel(/^Smallest balance first/).check();
  await press('Use smallest balance first from now on');
  await press('Measure my progress from today');
  await page.getByText(/^The same as on/).waitFor();
  await fits();
  await open('/cards');
  await follow(/^Sample blue card/);
  await page.getByText('Extra payments go to the smallest balance first.').waitFor();
  for (const path of ['/reminders', '/catch-up', '/savings', '/tasks/new', '/reminder-days', '/settings', '/about', '/bills', '/cards', '/month', '/plans', '/history', '/more', '/payoff', '/']) {
    await open(path);
    await page.locator('h1').first().waitFor();
    await fits();
  }
  await press('Remove the sample data');
  await press('Yes, remove it all');
  await heading('Welcome');
  expect(readdirSync(join(folder, 'backups')).some((f) => f.startsWith('before-sample-removal'))).toBe(true);
});

it('has a menu everywhere except inside a session, and choosing from it leaves setup behind', async () => {
  await createAccount();
  await press('Look around with sample data');
  await page.getByText('Sample data.').waitFor();
  const menu = page.getByRole('navigation', { name: 'Main' });
  const at = () => menu.locator('[aria-current]').innerText();
  // From setup, a form leads back to setup, unless the person has gone somewhere else with the menu.
  await open('/setup');
  await follow('Bills and debts');
  await heading('Add a bill or debt');
  await menu.getByRole('link', { name: 'Cards' }).click();
  await heading('Credit cards');
  expect(await at()).toBe('Cards');
  await follow('Add a card');
  await follow('Back');
  await heading('Credit cards');
  await follow('Pay off my cards');
  await heading('Pay off my cards');
  expect(await at()).toBe('Cards');
  await menu.getByRole('link', { name: 'More' }).click();
  await fits();
  await follow('Settings');
  await heading('Settings');
  expect(await at()).toBe('More');
  expect(await page.getByRole('link', { name: 'Back', exact: true }).count()).toBe(0);
  await menu.getByRole('link', { name: 'Home' }).click();
  await follow(/^Start the/);
  await press('Start for real');
  await heading('How much is in checking right now?');
  expect(await menu.count()).toBe(0);
  // The top bar is still a way out, and the session waits.
  await page.getByRole('link', { name: 'Duewright Billpay home' }).click();
  await page.getByRole('link', { name: /^Carry on with/ }).waitFor();
  expect(await menu.count()).toBe(1);

  // Every goal is easy to tap, with or without a progress bar.
  await open('/savings');
  await page.locator('a.goal').first().waitFor();
  const heights = await page.locator('a.goal').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(1);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(48);

  // With text twice as large, nothing runs off the side and the menu stops covering the page.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32 } });
  for (const path of ['/', '/bills', '/savings', '/cards', '/payoff', '/month', '/more', '/settings', '/reminders', '/plans', '/session']) {
    await open(path);
    await page.locator('h1, .hint').first().waitFor();
    await fits();
  }
  await open('/');
  expect(await menu.evaluate((e) => getComputedStyle(e).position)).toBe('static');
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: 16 } });

  // A computer gets the side menu, with everything in it, and no bar at the bottom.
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [name, title] of [['Bills', 'Bills and debts'], ['Savings', 'Savings and accounts'], ['Plan a month', 'Plan a month'], ['Payments', 'Payments'], ['Settings', 'Settings']] as const) {
    await menu.getByRole('link', { name, exact: true }).click();
    await heading(title);
    expect(await at()).toBe(name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
  }
  expect(await menu.count()).toBe(1);
});

it('adds bills from a spreadsheet, more than once, without making doubles', async () => {
  await createAccount();
  const choose = (rows: string[]) => page.getByLabel('Your CSV file').setInputFiles({ name: 'bills.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\r\n')) });
  await open('/import-bills');
  await fits();
  expect((await page.request.get(`http://127.0.0.1:${port}/duewright-bills-template.csv`)).status()).toBe(200);
  await choose(['Bill of sale', 'x']);
  await page.getByText(/^Please check:/).waitFor();
  const rows = ['Name,Amount,Next due date', `Sample power,"$1,085.00",${day(9)}`, `Sample gym,20,${day(12)}`, 'Sample mystery,lots,soon'];
  await choose(rows);
  await page.getByText('1 row cannot be added.').waitFor();
  await fits();
  await page.getByLabel(/^Sample gym/).uncheck();
  await press('Add 1 bill');
  await page.getByRole('link', { name: /^Sample power/ }).waitFor();
  await open('/import-bills');
  await choose(rows);
  await page.getByText('1 bill in the file is already here and will not be added again.').waitFor();
  await press('Add 1 bill');
  await page.getByRole('link', { name: /^Sample gym/ }).waitFor();
  expect(await page.getByRole('link', { name: /^Sample power/ }).count()).toBe(1);
});

it('asks again when an amount is far from the usual one, and keeps the reason', async () => {
  await createAccount();
  await open('/bills/new');
  await type('Who is it from?', 'Sample power');
  await type('Next due date', day(3));
  await type('Expected amount', '80');
  await press('Save this bill');
  await heading('Set up');
  await open('/reminders');
  await follow('Pay it');
  await page.getByText('Usually $80.00. If they ask for more than $92.00, find out why before you pay.').waitFor();
  await fits();
  await press("I've paid it");
  await type('How much did you really pay?', '800');
  await press('Save this payment');
  await page.getByText('You entered $800.00. Sample power is usually $80.00.').waitFor();
  await fits();
  await press('Let me check the amount');
  await type('How much did you really pay?', '95');
  await press('Save this payment');
  await press("It's right, save $95.00");
  await page.getByText('Enter a short reason').waitFor();
  await type('Why is it different?', 'Cold month');
  await press("It's right, save $95.00");
  await press('No, keep $80.00');
  await open('/payments');
  await page.getByText('not the usual amount: Cold month').waitFor();
  await fits();
});

it('puts a reminder off to a chosen day, from a skipped bill or from the reminder', async () => {
  await createAccount();
  await page.evaluate(async (nextDue) => {
    const send = (method: string, url: string, body: object) => fetch(url, { method, headers: { 'content-type': 'application/json', 'x-duewright': '1' }, body: JSON.stringify(body) });
    const bill = (name: string) => send('POST', '/api/bills', { name, category: null, website: null, phone: null, notes: null, autopay: false, priority: 'required', everyMonths: 1, everyWeeks: null,
      nextDue, dueDay: Number(nextDue.slice(8)), expectedCents: 5_000, amountIsEstimate: false, balanceCents: null, paidFrom: 'checking', saveAhead: false, heldIn: null, leadDays: [7], consequence: null });
    await send('PUT', '/api/settings', { billDay: 1, timeZone: 'America/New_York' });
    for (const name of ['Sample cable', 'Sample water']) await bill(name);
    await send('POST', '/api/setup-done', {});
  }, day(1));
  await open('/session');
  await page.reload();
  await press('Start for real');
  await answerBalances('1000');
  await press('Use this plan and start paying');
  await heading('Sample cable');
  await page.getByText('Not paying it now').click();
  await type('Why skip it?', 'They cannot take payments');
  await type('Remind me again on', day(30));
  await page.getByText('The due date stays the same.').waitFor();
  await fits();
  await press('Skip it this month');
  await heading('Sample water');
  await open('/reminders');
  await heading('Sample water');
  expect(await page.getByRole('heading', { name: 'Sample cable' }).count()).toBe(0);
  await page.getByText('Remind me on another day').click();
  await press('Remind me then');
  await page.getByText('Choose a later day.').waitFor();
  await type('Remind me again on', day(30));
  await fits();
  await press('Remind me then');
  await page.getByRole('heading', { name: 'Sample water' }).waitFor({ state: 'detached' });
});

it('shows what is left in checking after a session, and asks if a savings transfer has left it', async () => {
  await createAccount();
  await page.evaluate(async (nextDue) => {
    const send = async (method: string, url: string, body: object) => {
      const reply = await fetch(url, { method, headers: { 'content-type': 'application/json', 'x-duewright': '1' }, body: JSON.stringify(body) });
      if (!reply.ok) throw new Error(`${url}: ${await reply.text()}`);
      return reply.json();
    };
    await send('PUT', '/api/settings', { billDay: 1, timeZone: 'America/New_York' });
    await send('POST', '/api/accounts', { name: 'Sample checking', type: 'checking', lastFour: null, ableFeatures: false });
    const { accounts } = await send('POST', '/api/accounts', { name: 'Sample vault', type: 'vault', lastFour: null, ableFeatures: false });
    await send('POST', '/api/funds', { kind: 'emergency', label: 'Rainy day', accountId: accounts.find((a: { type: string }) => a.type === 'vault').id, targetCents: null });
    await send('POST', '/api/bills', { name: 'Sample power', category: null, website: null, phone: null, notes: null, autopay: false, priority: 'required', everyMonths: 12, everyWeeks: null,
      nextDue, dueDay: Number(nextDue.slice(8)), expectedCents: 8_000, amountIsEstimate: false, balanceCents: null, paidFrom: 'checking', saveAhead: false, heldIn: null, leadDays: [7], consequence: null });
    await send('POST', '/api/setup-done', {});
  }, day(1));
  await open('/session');
  await page.reload();
  await press('Start for real');
  await answerBalances('1000');
  await type('Emergency fund', '50');
  await press('Use this plan and start paying');
  await heading('Sample power');
  await press("I've paid it");
  await press('Save this payment');
  await heading('Every bill is dealt with');
  await press('Next');
  await press("I've moved it");
  await heading('Savings are dealt with');
  await press('Next');
  await page.getByText('In checking, after what you recorded: about $870.00.').waitFor();
  await fits();
  await press('Finish the session');
  await page.waitForURL(/#\/done/);

  const card = page.locator('section', { hasText: 'Sample checking' });
  await open('/savings');
  await card.getByText('less $80.00 in payments and $50.00 moved to savings.').waitFor();
  expect(await card.locator('.figure').innerText()).toBe('$870.00');
  await fits();
  await page.emulateMedia({ colorScheme: 'dark' });
  await fits();
  await page.emulateMedia({ colorScheme: 'light' });

  await open('/transfers');
  expect(await page.getByLabel('It has left checking').isChecked()).toBe(false);
  await fits();
  await open('/savings');
  await card.getByRole('link', { name: 'Enter the real balance' }).click();
  expect(await page.getByLabel('What does the account show right now?').inputValue()).toBe('1000.00');
  await type('What does the account show right now?', '950');
  await page.getByLabel('Moved to Sample vault, $50.00').check();
  await fits();
  await press('Save');
  await card.getByText('less $80.00 in payments.').waitFor();
  expect(await card.locator('.figure').innerText()).toBe('$870.00');
  await open('/transfers');
  expect(await page.getByLabel('It has left checking').isChecked()).toBe(true);

  // A second checking account, from before anyone could say which one pays the bills.
  const db = new Database(join(folder, 'duewright.db'));
  db.exec("INSERT INTO accounts (id, name, type, last_four, balance_cents, balance_on) VALUES ('prepaid', 'Sample prepaid', 'checking', '1234', 3000, '2026-12-26'); DELETE FROM settings WHERE key = 'billsFrom'");
  db.close();
  await open('/savings');
  await page.reload();
  await heading('Which account do you usually pay bills from?');
  await fits();
  await open('/session');
  await press('Start for real');
  await heading('Which account do you usually pay bills from?');
  await press('Sample checking');
  await heading('How much is in checking right now?');
  await page.getByText('This is Sample checking, the account you usually pay bills from.').waitFor();
  await fits();
  await page.getByText('Stop or go back').click();
  await press('Cancel this session');
  await heading('Hello, Alex');
  await open('/savings');
  await card.getByText('usually pays the bills').waitFor();
  expect(await page.locator('section', { hasText: 'Sample prepaid' }).locator('.figure').innerText()).toBe('$30.00');
  await fits();
  await open('/accounts/prepaid');
  await page.getByLabel('I usually pay bills from this account').waitFor();
  await fits();

  // Money goes onto the prepaid card, a bill is paid with it, and a finished payment is corrected.
  const prepaid = page.locator('section', { hasText: 'Sample prepaid' });
  await open('/savings');
  await prepaid.getByRole('link', { name: 'Move money here from savings' }).click();
  await heading('Move money to Sample prepaid');
  await type('How much?', '20');
  await fits();
  await press("I've moved it");
  await prepaid.getByText('plus $20.00 moved in from savings.').waitFor();
  expect(await prepaid.locator('.figure').innerText()).toBe('$50.00');
  await open('/bills');
  await follow('Sample power');
  await follow('Pay or record a payment');
  await press("I've paid it");
  const from = page.getByLabel('Paid from');
  expect(await from.locator('option').allInnerTexts()).toEqual(['Sample checking', 'Sample prepaid', 'Sample vault: Rainy day, $30.00 there', "An untracked account"]);
  await from.selectOption({ label: 'Sample prepaid' });
  await type('How much did you really pay?', '45');
  await fits();
  await press('Save this payment');
  await press(/was the whole bill/);
  await type('Why is it different?', 'Made up');
  await press(/^It's right/);
  await heading('✓ Sample power is recorded');
  await open('/savings');
  await prepaid.getByText('less $45.00 in payments').waitFor();
  expect(await prepaid.locator('.figure').innerText()).toBe('$5.00');
  await fits();
  await open('/payments');
  await type('Find a payment', 'power');
  await page.locator('.payment', { hasText: 'paid from Sample prepaid' }).waitFor();
  await page.locator('.payment', { hasText: '$80.00' }).getByText('paid from Sample checking').waitFor();
  await page.locator('.payment', { hasText: '$80.00' }).getByRole('link', { name: /^Correct or remove/ }).click();
  await page.getByLabel('Paid from').selectOption({ label: "An untracked account" });
  await page.getByText('No balance in Duewright changes.').waitFor();
  await fits();
  await press('Save the correction');
  await page.locator('.payment', { hasText: "paid from an untracked account" }).waitFor();
  await fits();
  await open('/savings');
  expect(await card.locator('.figure').innerText()).toBe('$950.00');
  await open('/one-off');
  await type('What is it?', 'Tow truck');
  await type('How much?', '5');
  await press('Next');
  await press('No, pay it now');
  await page.getByLabel(/^Sample prepaid/).check();
  await fits();
});

it('removes a savings goal that was never used, after saying what the plans put into it', async () => {
  await createAccount();
  await page.evaluate(async () => {
    const send = (method: string, url: string, body: object) => fetch(url, { method, headers: { 'content-type': 'application/json', 'x-duewright': '1' }, body: JSON.stringify(body) }).then((r) => r.json());
    const state = await send('POST', '/api/accounts', { name: 'Sample vault', type: 'vault', lastFour: null, ableFeatures: false });
    for (const [kind, label] of [['emergency', 'Emergency fund'], ['holiday', 'Holidays and gifts']]) await send('POST', '/api/funds', { kind, label, accountId: state.accounts[0].id, targetCents: 50_000 });
    await send('PUT', '/api/plans/normal', { name: 'Normal', settings: { livingCents: 40_000, holidayCents: 2_500, unexpectedCents: 0, emergencyCents: 0, extraCard: { mode: 'rest' } } });
  });
  await open('/savings');
  await page.reload();
  await follow(/Holidays and gifts/);
  await page.getByText('Remove Holidays and gifts').click();
  await page.getByText('Normal $25.00').waitFor();
  await fits();
  await press('Remove it');
  await heading('Savings and accounts');
  await page.getByText('Emergency fund').waitFor();
  expect(await page.getByText('Holidays and gifts').count()).toBe(0);
});

it('asks only for set-aside amounts that have a savings goal, and never hides one that is still in a plan', async () => {
  await createAccount();
  const send = (method: string, url: string, body?: object) => page.evaluate(async ([m, u, b]) => {
    const reply = await fetch(u!, { method: m!, headers: { 'x-duewright': '1', ...(b && { 'content-type': 'application/json' }) }, ...(b && { body: b }) });
    if (!reply.ok) throw new Error(`${u}: ${await reply.text()}`);
    return reply.json();
  }, [method, url, body && JSON.stringify(body)] as const);
  const vault = (await send('POST', '/api/accounts', { name: 'Sample vault', type: 'vault', lastFour: null, ableFeatures: false })).accounts[0].id;
  const addGoal = (kind: string, label: string) => send('POST', '/api/funds', { kind, label, accountId: vault, targetCents: 50_000 });
  const plan = (over: object) => send('PUT', '/api/plans/normal', { name: 'Normal', settings: { livingCents: 40_000, holidayCents: 0, unexpectedCents: 0, emergencyCents: 10_000, extraCard: { mode: 'rest' }, ...over } });
  const all = ['Holiday or special set-aside', 'Unexpected expenses', 'Emergency fund'];
  const shown = async () => {
    await page.getByLabel('Living money to keep back').waitFor({ state: 'attached' });
    const there = await Promise.all(all.map((name) => page.getByLabel(name).count()));
    return all.filter((_, i) => there[i]! > 0);
  };
  const visit = async (path: string) => { await open(path); await page.reload(); };

  // Nothing to put money in yet.
  await plan({ emergencyCents: 0 });
  await visit('/plans/normal');
  expect(await shown()).toEqual([]);
  await page.getByText('first add a goal for it').waitFor();
  await fits();

  await addGoal('emergency', 'Rainy day');
  for (const [kind, label] of [['unexpected', 'Surprises'], ['holiday', 'Gifts']] as const) await addGoal(kind, label);
  await plan({ holidayCents: 2_500, unexpectedCents: 3_000 });
  await visit('/month');
  expect(await shown()).toEqual(all);
  await type('Money in checking on bill day', '1000');
  await heading('Unexpected expenses and emergency fund');

  for (const label of ['Surprises', 'Gifts']) {
    const { funds } = await send('GET', '/api/state');
    await send('POST', `/api/funds/${funds.find((f: { label: string }) => f.label === label).id}/remove`);
  }
  for (const path of ['/plans/normal', '/plans/new', '/month']) {
    await visit(path);
    expect(await shown(), path).toEqual(['Emergency fund']);
    expect(await page.getByText('first add a goal for it').count()).toBe(0);
  }
  await page.getByText('Change amounts for this month only').click();
  await type('Money in checking on bill day', '1000');
  await page.getByRole('heading', { name: 'Emergency fund', exact: true }).waitFor();
  expect(await page.getByText('Unexpected expenses').count()).toBe(0);
  // 1000 less 400 living money and 100 for the emergency fund.
  await page.locator('.panel', { hasText: 'Left over' }).getByText('$500.00').waitFor();
  await fits();

  // An amount saved without a goal, such as from a phone that still had the old form open, is in plain sight.
  await plan({ holidayCents: 2_500 });
  await visit('/month');
  expect(await shown()).toEqual(['Holiday or special set-aside', 'Emergency fund']);
  await page.getByText('Change amounts for this month only').click();
  await page.getByText('There is no savings goal for this').waitFor();
  await type('Money in checking on bill day', '1000');
  await page.locator('.panel', { hasText: 'Left over' }).getByText('$475.00').waitFor();
  await fits();
  // It does not disappear while someone empties it.
  await type('Holiday or special set-aside', '0');
  await page.locator('.panel', { hasText: 'Left over' }).getByText('$500.00').waitFor();
  expect(await shown()).toEqual(['Holiday or special set-aside', 'Emergency fund']);
  await plan({});

  // In a session too, and it comes back with the goal.
  await open('/session');
  await page.reload();
  await press('Start for real');
  await answerBalances('1000');
  expect(await shown()).toEqual(['Emergency fund']);
  await addGoal('unexpected', 'Surprises');
  await page.reload();
  await heading("Choose this month's plan");
  expect(await shown()).toEqual(['Unexpected expenses', 'Emergency fund']);
});

it('signs in with a second step, and warns when backups stop', async () => {
  await createAccount();
  await open('/settings');
  await follow(/^Two-factor sign-in/);
  await fits();
  await press('Set it up');
  await page.getByRole('img', { name: 'QR code for your authenticator app' }).waitFor();
  await fits();
  const secret = /secret=(\w+)/.exec((await page.getByRole('link', { name: 'The app is on this device' }).getAttribute('href'))!)![1]!;
  await type('Six-digit code from the app', codeAt(secret, stepOf(Date.now())));
  await type('Your password', 'wrong password');
  await press('Turn it on');
  await page.getByText('That is not your password').waitFor();
  await type('Your password', 'correct horse');
  await press('Turn it on');
  await heading('Save your backup codes now');
  await fits();
  const backupCode = await page.locator('ul.code li').first().innerText();
  await press("I've saved them");
  await page.getByText('You have 8 backup codes left.').waitFor();
  await open('/about');
  await page.getByText('Looking for updates is turned off on the server.').waitFor();
  await open('/settings');
  // From the menu: under More on phones, at the bottom of the side menu on computers.
  await open('/more');
  await press('Sign out');
  await heading('Welcome back');
  await fits();
  // Strangers can open this page.
  expect(await page.locator('body').innerText()).not.toMatch(/Alex|version/i);
  await type('Your name', 'Alex');
  await type('Password', 'correct horse');
  await press('Sign in');
  await heading('Enter your code');
  await page.setViewportSize({ width: 1280, height: 720 });
  await type('Code', codeAt(secret, stepOf(Date.now()) + 1));
  await press('Sign in');
  const signOut = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Sign out' });
  await signOut.waitFor();
  expect(await signOut.evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
  await signOut.click();
  await heading('Welcome back');
  await page.setViewportSize({ width: 360, height: 740 });
  await open('/settings');
  await type('Your name', 'Alex');
  await type('Password', 'correct horse');
  await press('Sign in');
  await heading('Enter your code');
  await fits();
  await type('Code', '000000');
  await press('Sign in');
  await page.getByText('That code is not right.').waitFor();
  await type('Code', backupCode);
  await press('Sign in');
  await heading('Settings');

  await open('/setup');
  await press('Look around with sample data');
  await page.getByText('Sample data.').waitFor();
  await open('/');
  await heading('Hello, Alex');
  expect(await page.getByText('Backups have stopped.').count()).toBe(0);
  const old = new Date(Date.now() - 3 * 86_400_000);
  for (const file of readdirSync(join(folder, 'backups'))) utimesSync(join(folder, 'backups', file), old, old);
  await page.reload();
  await page.getByText('Backups have stopped.').waitFor();
  await fits();
  await follow('Make one now');
  // The old date is on screen until the new backup is saved.
  const before = await page.getByText('Last good backup:').innerText();
  await press('Make a backup now');
  await page.getByText(before).waitFor({ state: 'detached' });
  await open('/');
  await heading('Hello, Alex');
  expect(await page.getByText('Backups have stopped.').count()).toBe(0);
});

it('finds payments, reports a year, compares months, and keeps things to look into', async () => {
  await createAccount();
  await open('/cards/new');
  await type('Card name', 'Blue card');
  await type('Current balance', '300');
  await type('Minimum payment due', '25');
  await type('Credit limit', '900');
  await press('Save this card');
  await heading('Set up');
  await open('/cards');
  await page.getByText('Blue card is at 33% of its limit.').waitFor();
  await fits();
  await open('/bills/new');
  await type('Who is it from?', 'Sample power');
  await type('Next due date', day(0));
  await type('Expected amount', '80');
  await press('Save this bill');
  await heading('Set up');
  await open('/reminders');
  await follow('Pay it');
  await press("I've paid it");
  await type('How much did you really pay?', '80');
  await press('Save this payment');
  await page.getByText('✓ Recorded.').waitFor();

  await open('/payments');
  await type('Find a payment', 'nothing like this');
  await heading('Nothing found');
  await type('Find a payment', 'power 80');
  await heading('1 payment, $80.00');
  await page.getByText('Choose dates or save a spreadsheet').click();
  await fits();
  const [file] = await Promise.all([page.waitForEvent('download'), press('Save 1 payment as a spreadsheet')]);
  expect(readFileSync(await file.path(), 'utf8')).toContain('Sample power,80,Alex');
  await type('Find a payment', '');
  await follow(/^Year report for/);
  await heading(/^\d{4} report$/);
  await fits();
  await follow(/^Sample power/);
  await page.getByRole('cell', { name: '$80.00' }).first().waitFor();
  await fits();

  await open('/reminders');
  await type('A letter or bill you are not sure about', 'Letter from the county');
  await press('Set it aside');
  await page.getByRole('button', { name: 'Done' }).waitFor();
  await fits();
  await open('/');
  await page.getByRole('link', { name: /^1 thing to look into/ }).waitFor();
  await fits();

  // The session asks for the statement, and says when the whole of it is being paid.
  await open('/session');
  await press('Start for real');
  await heading('How much is in checking right now?');
  await type('Checking balance', '1000');
  await press('Next');
  await heading('Which of these have left your account?');
  await press('Next');
  await heading('Blue card');
  await type('Statement balance', '120');
  await fits();
  await press('Next');
  await heading('Any new or unexpected bills?');
  await press("That's everything");
  await heading("Choose this month's plan");
  await page.getByText('Blue card is at 33% of its limit.').waitFor();
  await fits();
  await press('Use this plan and start paying');
  await heading('Sample power');
  await press("I've paid it");
  await type('How much did you really pay?', '80');
  await press('Save this payment');
  await heading('Blue card');
  await page.getByText('This pays the whole statement.').waitFor();
  await fits();
});

it('points out a price increase, compares months, prints the page for someone else, and shares due dates', async () => {
  await createAccount();
  for (const [name, amount, often] of [['Sample music', '12', 'flexible'], ['Sample power', '200', 'survival']] as const) {
    await open('/bills/new');
    await type('Who is it from?', name);
    await type('Next due date', day(5));
    await type('Expected amount', amount);
    await page.getByLabel('How important is it?').selectOption(often);
    await press('Save this bill');
    await heading('Set up');
  }
  // A year of history, written straight into this throwaway database.
  const db = new Database(join(folder, 'duewright.db'));
  const who = (db.prepare('SELECT id FROM people').get() as { id: string }).id;
  const id = (name: string) => (db.prepare('SELECT id FROM bills WHERE name = ?').get(name) as { id: string }).id;
  const [music, power] = [id('Sample music'), id('Sample power')];
  for (let ago = 14; ago >= 1; ago--) {
    const month = addMonths(monthOf(day(0)), -ago);
    db.prepare(`INSERT INTO sessions (id, month, status, started_by, started_at, completed_at, progress) VALUES (?, ?, 'completed', ?, ?, ?, ?)`).run(month, month, who, `${month}-03`, `${month}-03`,
      ago > 12 ? '{}' : JSON.stringify({ finished: { goals: [{ balanceCents: 100_000 - ago * 5_000 }], cards: [{ balanceCents: 60_000 + ago * 7_000 }] } }));
    const pay = db.prepare(`INSERT INTO payments (id, bill_id, session_id, label, amount_cents, from_fund_cents, source, paid_on, paid_by, cleared) VALUES (?, ?, ?, 'Sample', ?, 0, 'checking', ?, ?, 1)`);
    pay.run(`m${month}`, music, month, ago > 2 ? 1_000 : 1_200, `${month}-03`, who);
    pay.run(`p${month}`, power, month, 8_000 + (ago % 5) * 300, `${month}-03`, who);
  }
  db.close();

  await open('/');
  await page.reload();
  await follow(/^Sample music has gone up/);
  await heading('Sample music');
  await page.getByText('from $10.00 to $12.00 since').waitFor();
  await open('/subscriptions');
  await heading('Subscriptions');
  // Nothing is a subscription until someone says so.
  expect(await page.getByText('for a year').count()).toBe(0);
  await fits();
  await page.getByLabel('Sample music').check();
  await press('Save');
  await page.getByText('All of them, for a year').waitFor();
  expect(await page.locator('.row.total .amount').innerText()).toBe('$144.00');
  expect(await page.getByRole('link', { name: /Sample power/ }).count()).toBe(0);
  await page.getByText('from $10.00 to $12.00 since').waitFor();
  await fits();
  await open('/compare');
  await heading('Owed on cards');
  await page.getByText('not kept').first().waitFor();
  await fits();

  await open('/session');
  await press('Start for real');
  await heading('How much is in checking right now?');
  await type('Checking balance', '1000');
  await press('Next');
  await press("That's everything");
  await heading("Choose this month's plan");
  await page.getByText('planned at $200.00, but lately it has been about').waitFor();
  await fits();

  await open('/subscriptions');
  await press("OK, I've seen it");
  await page.getByText('has gone up').waitFor({ state: 'detached' });

  await open('/handover');
  await page.getByText('Add a note for them').click();
  await type('What else should they know?', 'Call Sam first.\nThe papers are in the blue box.');
  await fits();
  await press('Save this note');
  await heading('Read this first');
  await page.getByText('✓ Saved.').waitFor();
  await page.emulateMedia({ media: 'print' });
  expect(await page.getByText('Change your note').isVisible()).toBe(false);
  expect(await page.getByRole('button').count()).toBe(0);
  await page.getByText('The papers are in the blue box.').last().waitFor();
  await fits();
  await page.emulateMedia({ media: 'screen' });

  await open('/calendar');
  await press('Turn it on');
  await page.getByText('Your calendar address is ready.').waitFor();
  const address = await page.getByLabel('Calendar address').inputValue();
  await fits();
  const feed = await fetch(address);
  expect(await feed.text()).toContain('SUMMARY:Sample music due');
  await open('/settings');
  await follow(/^Due dates in your calendar/);
  await press('Turn it off');
  await page.getByRole('button', { name: 'Turn it on' }).waitFor();
  expect((await fetch(address)).status).toBe(404);
});

it('sets up reminders by email without touching the server, and sends a test', async () => {
  await createAccount();
  await open('/settings');
  await follow(/^Reminders by email/);
  await heading('Get an app password');
  await fits();
  const provider = page.getByLabel('Who provides the email account that sends them?');
  await provider.selectOption({ label: 'Outlook.com or Hotmail' });
  await page.getByText('This one cannot send them.').waitFor();
  await provider.selectOption({ label: 'Another provider' });
  await type('Email address that sends them', 'bills@example.com');
  // A name that can never exist, so nothing leaves this machine.
  await type('Outgoing mail server', 'smtp.nowhere.invalid');
  await type('App password', 'made-up-password');
  await press('Send a test and turn it on');
  await page.getByText('Enter your Duewright password.').waitFor();
  await type('Your Duewright password', 'correct horse');
  await press('Send a test and turn it on');
  await page.getByText(/No mail server was found with that name|could not be reached/).waitFor({ timeout: 30_000 });
  await fits();
  expect(problems.every((p) => p.includes('The test email was not sent') && !p.includes('made-up-password'))).toBe(true);
  problems = [];
  expect(readdirSync(folder)).not.toContain('email.json');

  // The app refuses a mail server on its own machine, so this one is put in place by hand.
  const heard: string[] = [];
  const mail = createServer((socket) => {
    let inBody = false;
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      for (const line of String(chunk).split('\r\n').filter(Boolean)) {
        heard.push(line);
        if (inBody && line !== '.') continue;
        inBody = line === 'DATA';
        socket.write(inBody ? '354 go\r\n' : '250 ok\r\n');
      }
    });
  });
  await new Promise<void>((ready) => mail.listen(0, '127.0.0.1', ready));
  writeFileSync(join(folder, 'email.json'), JSON.stringify({ host: '127.0.0.1', port: (mail.address() as AddressInfo).port, user: null, password: null, from: 'bills@example.com', to: ['alex@example.com', 'sam@example.com'] }));
  await page.reload();
  await page.getByText('✓ It is on.').waitFor();
  await press('Send test');
  await page.getByText('✓ Sent.').waitFor();
  await page.getByText('It went to the spam folder').click();
  await page.getByText('Add bills@example.com to your contacts.').waitFor();
  expect(heard).toContain('RCPT TO:<sam@example.com>');
  await fits();
  mail.close();
  await press('Change the settings');
  expect(await page.getByLabel('Who gets the reminders?').inputValue()).toBe('alex@example.com, sam@example.com');
  await press('Go back');
  await page.getByText('Turn off reminders by email').click();
  await type('Your own password', 'wrong wrong');
  await press('Turn it off');
  await page.getByText('That is not your password').waitFor();
  await fits();
  await type('Your own password', 'correct horse');
  await press('Turn it off');
  await heading('Get an app password');
  expect(readdirSync(folder)).not.toContain('email.json');
});

it('closes an account when someone changes banks, and opens it again', async () => {
  await createAccount();
  for (const name of ['Old bank', 'New bank']) {
    await open('/accounts/new');
    await type('Account name', name);
    await press('Save this account');
    await heading('Set up');
  }
  await open('/funds/new');
  await page.getByLabel('Where is it held?').selectOption({ label: 'Old bank' });
  await press('Save');
  await heading('Savings and accounts');
  await follow('Enter the real balance');
  await type('What does the account show right now?', '500');
  await type('Emergency fund', '500');
  await press('Save');
  await heading('Savings and accounts');
  await follow('Edit this account');
  await follow('Close this account');
  await heading('Close Old bank?');
  await page.getByText('Emergency fund, $500.00').waitFor();
  expect(await page.getByLabel(/What does New bank hold/).inputValue()).toBe('500.00');
  await fits();
  await press('Close this account');
  await heading('Savings and accounts');
  await page.getByText('Closed accounts (1)').click();
  expect(await page.getByRole('heading', { name: 'Old bank' }).count()).toBe(0);
  expect(await page.locator('.figure').allInnerTexts()).toEqual(['$500.00']);
  await fits();
  await press('Open Old bank again');
  await heading('Old bank');
});

it('offers the update as a button only where the server is set up for it, and says how it goes', async () => {
  await createAccount();
  let selfUpdate: object | null = null;
  let version = '';
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const state = await res.json();
    await route.fulfill({ response: res, json: { ...state, ...(version && { version }), update: { checkedAt: '2030-01-01T00:00:00Z', newer: version ? null : '99.0.0' }, selfUpdate } });
  });
  await page.route('**/api/update', async (route) => {
    selfUpdate = { last: { version: '99.0.0', state: 'waiting', at: new Date().toISOString() } };
    await route.fulfill({ json: { ...await (await page.request.get(`http://127.0.0.1:${port}/api/state`)).json(), update: { checkedAt: null, newer: '99.0.0' }, selfUpdate } });
  });
  await open('/about');
  await page.reload();
  await page.getByText('Whoever looks after the server can install it.').waitFor();
  expect(await page.getByRole('button', { name: /Update to/ }).count()).toBe(0);
  selfUpdate = { last: null };
  await page.reload();
  await page.getByRole('button', { name: 'Update to 99.0.0' }).waitFor();
  await fits();
  await press('Update to 99.0.0');
  await page.getByText('Updating to 99.0.0.').waitFor();
  await fits();
  selfUpdate = { last: { version: '99.0.0', state: 'failed', at: new Date().toISOString() } };
  await page.getByText('The update did not work.').waitFor();
  await fits();
  await press('Update to 99.0.0');
  await page.getByText('Updating to 99.0.0.').waitFor();
  version = '99.0.0';
  await page.getByRole('main').getByText('Version 99.0.0', { exact: true }).waitFor();
  await page.getByText('This is the newest version.').waitFor();
});

it('14: can be installed, stores no household data, and says when the server is stopped', async () => {
  await createAccount();
  await press('Look around with sample data');
  await page.getByText('Sample data.').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await page.context().newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors') as { installabilityErrors: Array<{ errorId: string }> };
  expect(installabilityErrors.filter((e) => e.errorId !== 'in-incognito')).toEqual([]);
  const stored = await page.evaluate(async () => ({
    cached: (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat().sort(),
    local: Object.keys(localStorage), session: Object.keys(sessionStorage),
  }));
  expect(stored).toEqual({ cached: ['/fonts/fraunces-latin-300-normal.woff2', '/fonts/fraunces-latin-700-normal.woff2', '/offline.html', '/theme.js'], local: [], session: [] });
  await stopServer();
  await page.reload();
  await heading("Can't reach your server");
  expect(await page.locator('body').innerText()).not.toContain('Sample');
  await startServer();
  await press('Try again');
  await page.getByText('Sample data.').waitFor();
  expect(readFileSync('dist/web/sw.js', 'utf8')).toContain('offline.html');
});

it('warns about missing living money, and keeps the rest of a part payment on the list', async () => {
  await createAccount();
  await open('/setup');
  await page.getByText('Kept back for groceries, gas and everyday spending').waitFor();
  await open('/bills/new');
  await type('Who is it from?', 'Rent');
  await page.getByLabel('How often does it come?').selectOption('once');
  await type('Next due date', day(2));
  await type('Expected amount', '900');
  await page.getByLabel('This is an estimate').uncheck();
  await press('Save this bill');
  await heading('Set up');
  await open('/session');
  await press('Start for real');
  await type('Checking balance', '2000');
  await press('Next');
  await press("That's everything");
  await page.getByText('No living money is kept back.').waitFor();
  await fits();
  await follow('set it for every month');
  await heading('Plan: Normal');
  await fits();
  await type('Living money to keep back', '400');
  await press('Save this plan');
  // Saving goes back to the session, where the warning is gone.
  await heading("Choose this month's plan");
  expect(await page.getByText('No living money is kept back.').count()).toBe(0);
  await press('Use this plan and start paying');
  await heading('Rent');
  await press("I've paid it");
  await type('How much did you really pay?', '200');
  await press('Save this payment');
  await heading('Is the rest still owed?');
  await fits();
  await press('Yes, $700.00 is still owed');
  await heading('Every bill is dealt with');
  await page.getByText("This month's list").click();
  await page.getByText('$200.00 of $900.00').waitFor();
  await fits();
  await follow('Pay more of it');
  await heading('Pay Rent');
  await page.getByText('$200.00 of $900.00 paid.').waitFor();
  await fits();
  await open('/');
  await page.getByText('$200.00 of $900.00 paid').waitFor();
  await fits();
  await open('/bills');
  await page.getByText('$200.00 of $900.00 paid').waitFor();
  await fits();
});

it('runs a session for one of two paydays and shows what is kept for later ones', async () => {
  await createAccount();
  await open('/settings');
  await page.getByLabel('How often does money come in?').selectOption('2');
  await type('Date of your last or next payday', day(0));
  await type(/What one paycheck usually brings/, '500');
  await press('Save');
  await page.getByText('✓ Saved.').waitFor();
  await fits();
  await open('/bills/new');
  await type('Who is it from?', 'Rent');
  await page.getByLabel('How often does it come?').selectOption('once');
  await type('Next due date', day(16));
  await type('Expected amount', '900');
  await press('Save this bill');
  await heading('Set up');
  await open('/session');
  await page.getByLabel('Which payday is it for?').waitFor();
  await press('Start for real');
  await type('Checking balance', '1000');
  await press('Next');
  await press("That's everything");
  await heading("Choose this payday's plan");
  // The rent is due on the next payday, which brings $500 of the $900.
  await page.getByText('Stays in checking.').waitFor();
  await page.getByText('$400.00').first().waitFor();
  await fits();
  await press('Use this plan and start paying');
  await heading('No bills are due');
  await press('Next');
  await page.getByText('Kept in checking for later paydays:').waitFor();
  await press('Finish the session');
  await page.getByText('Everything is saved.').waitFor();
  await open('/');
  await page.getByText('$400.00 in checking is kept for later paydays.').waitFor();
  await fits();
});

it('pays a weekly bill one date at a time, and keeps the money for the others', async () => {
  await createAccount();
  await open('/settings');
  await page.getByLabel('How often does money come in?').selectOption('2');
  await type('Date of your last or next payday', day(0));
  await press('Save');
  await page.getByText('✓ Saved.').waitFor();
  await open('/bills/new');
  await type('Who is it from?', 'Gas');
  await page.getByLabel('How often does it come?').selectOption({ label: 'Every week' });
  await type('Next due date', day(0));
  await type('Expected amount', '50');
  await page.getByText('lower your living money by about $216.67 a month').waitFor();
  expect(await page.getByLabel('Save for it a little each month').count()).toBe(0);
  await fits();
  await press('Save this bill');
  await heading('Set up');
  await open('/bills');
  await page.getByText('Every week · next').waitFor();
  await fits();
  // Today and the next four weeks.
  await open('/');
  await heading('Due in the next 30 days (5)');
  await page.getByText('$250.00').waitFor();
  await fits();
  await open('/session');
  await press('Start for real');
  await type('Checking balance', '1000');
  await press('Next');
  await press("That's everything");
  await heading("Choose this payday's plan");
  await page.getByText('2 due dates').waitFor();
  await fits();
  await press('Use this plan and start paying');
  await heading('Gas');
  await page.getByText('$50.00 for each date.').waitFor();
  await fits();
  await press("I've paid it");
  await page.getByText('The estimate was $50.00.').waitFor();
  expect(await page.getByLabel('What does this payment cover?').inputValue()).toBe('1');
  await fits();
  await type('How much did you really pay?', '47');
  await press('Save this payment');
  await heading('Every bill is dealt with');
  await page.getByText("This payday's list").click();
  await page.getByText('$47.00 paid so far.').waitFor();
  await fits();
  // Taken back, it can also be left whole for its own dates.
  await press('Take this back');
  await heading('Gas');
  await press('Pay it later, on each date');
  await heading('Every bill is dealt with');
  await press('Next');
  await heading('Still to pay on later dates');
  await page.getByText('Keep $100.00 in checking for it').waitFor();
  await fits();
  await press('Finish the session');
  await page.getByText('Everything is saved.').waitFor();
  await follow("Print this payday's report");
  await heading('Still to pay on later dates');
  await fits();
  await open('/bills');
  await follow(/Gas/);
  await follow('Pay or record a payment');
  await press("I've paid it");
  await type('How much did you really pay?', '52');
  await press('Save this payment');
  await page.getByText('✓ Recorded.').waitFor();
  await open('/bills');
  await page.getByText('Every week · next').waitFor();
});

it('follows the device into the dark, unless this device is told otherwise, and always prints light', async () => {
  const back = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const [light, dark] = ['rgb(249, 245, 240)', 'rgb(26, 18, 28)'];
  await page.emulateMedia({ colorScheme: 'dark' });
  await open('/');
  await heading('Welcome. Who are you?');
  expect(await back()).toBe(dark);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  expect(await back()).toBe(light);

  await createAccount();
  // The logo is never recolored: the plum one with its tagline on light, the white one on dark.
  await open('/about');
  await page.getByRole('img', { name: /You pay what's due/ }).waitFor();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('img', { name: 'Duewright Billpay', exact: true }).waitFor();
  await page.emulateMedia({ colorScheme: 'light' });
  await open('/settings');
  await page.getByLabel('Colors on this device').selectOption('Always dark');
  expect(await back()).toBe(dark);
  await fits();
  await page.reload();
  await heading('Settings');
  expect(await back()).toBe(dark);
  expect(await page.getByLabel('Colors on this device').inputValue()).toBe('dark');
  await page.emulateMedia({ media: 'print' });
  expect(await back()).toBe('rgb(255, 255, 255)');
  expect(await page.evaluate(() => getComputedStyle(document.body).color)).toBe('rgb(74, 46, 79)');

  await page.emulateMedia({ media: 'screen', colorScheme: 'dark' });
  await page.getByLabel('Colors on this device').selectOption('Always light');
  expect(await back()).toBe(light);
  await page.getByLabel('Colors on this device').selectOption('Same as this device');
  expect(await back()).toBe(dark);
});

it('keeps the rest of a card minimum back, asks where moved money is, and corrects a payment', async () => {
  await createAccount();
  const add = async (path: string, name: string, more: () => Promise<unknown> = async () => {}) => {
    await open(path);
    await more();
    await type(/^(Card name|Account name|Name \(optional\))$/, name);
    await page.locator('form button.primary').click();
    await page.waitForFunction(() => !document.querySelector('form'));
  };
  const accountType = (label: string) => () => page.getByLabel('What is it for?').selectOption({ label });
  await add('/accounts/new', 'Savings');
  await add('/accounts/new', 'Vault', accountType('A vault or other savings, such as holiday money'));
  await add('/funds/new', 'Rainy day');
  await add('/cards/new', 'Red card', async () => {
    await type('Current balance', '500');
    await type('Minimum payment due', '100');
  });

  await open('/savings');
  await page.locator('section', { hasText: 'Rainy day' }).getByRole('link', { name: 'Enter the real balance' }).click();
  await type('What does the account show right now?', '300');
  await type('Rainy day', '300');
  await press('Save');
  await heading('Savings and accounts');
  await page.locator('section', { hasText: 'Vault or other savings' }).getByRole('link', { name: 'Enter the real balance' }).click();
  await type('What does the account show right now?', '0');
  await press('Save');
  await heading('Savings and accounts');
  await follow(/^Rainy day/);
  await page.getByLabel('Where is it held?').selectOption({ label: 'Vault' });
  await fits();
  await press('Save');
  await page.getByText('Say whether the money has been moved.').waitFor();
  await page.getByLabel('Have you moved the $300.00 from Savings to Vault?').selectOption('moved');
  await press('Save');
  await heading('Savings and accounts');
  expect(await page.locator('.figure').allInnerTexts()).toEqual(['$0.00', '$300.00']);
  await fits();

  // Not enough, so emergency money helps, and the checking balance is then entered a second time.
  await open('/session');
  await press('Start for real');
  await answerBalances('50');
  await type('Move from the emergency fund', '100');
  await press('Use this much');
  await page.getByText('Checking $50.00 + $100.00 emergency money').waitFor();
  await page.getByText('Stop or go back').click();
  while (await page.locator('h1').innerText() !== 'How much is in checking right now?') {
    const text = await page.locator('h1').innerText();
    if (!await page.getByRole('button', { name: 'Back to the last question' }).isVisible()) await page.getByText('Stop or go back').click();
    await press('Back to the last question');
    await page.waitForFunction((t) => document.querySelector('h1')?.textContent !== t, text);
  }
  await page.getByLabel('Is the $100.00 of emergency money in that balance?').selectOption('no');
  await answerBalances('50');
  await page.getByText('Checking $50.00 + $100.00 emergency money').waitFor();
  await press('Use this plan and start paying');

  await heading('Red card');
  await press("I've paid it");
  await type('How much did you really pay?', '40');
  await press('Save this payment');
  await heading('Is the rest of the minimum still owed?');
  await fits();
  await press('Yes, $60.00 is still owed');
  await heading('Every bill is dealt with');
  await page.getByText("This month's list").click();
  await page.getByText('$40.00 of $100.00. The rest is still owed').waitFor();
  await follow('Pay more of it');
  await page.getByText('$40.00 of the $100.00 minimum paid.').waitFor();
  await fits();
  await open('/cards');
  await page.getByText('$40.00 of the $100.00 minimum paid').waitFor();
  await open('/payments');
  await follow('Correct or remove Red card');
  await page.getByText('This payment is in the session that is open now.').waitFor();
  await fits();
  await follow('Go to the session');
  await press('Next');
  await heading(/all together/);
  await press('Finish the session');
  await page.getByText("Print this month's report").waitFor();

  await open('/payments');
  await heading('Payments');
  await fits();
  await follow('Correct or remove Red card');
  await heading('Correct Red card');
  await fits();
  await type('How much was really paid?', '45');
  await press('Save the correction');
  await page.locator('.payment .amount', { hasText: '$45.00' }).waitFor();
  await follow('Correct or remove Red card');
  await page.getByText('This payment was never made').click();
  await fits();
  await press('Remove this payment');
  await heading('Payment removed');
  await fits();
  await open('/cards');
  await page.getByText('$500.00').first().waitFor();
});

it('keeps dated notes, lists transfers, offers to fill the emergency fund, and explains spreadsheet titles', async () => {
  await open('/');
  await type('Your name', 'Alex');
  await type('Password', 'correct horse');
  await press('Create my account');
  await press('Look around with sample data');
  await heading('Hello, Alex');

  await open('/bills');
  await follow('Sample power');
  await follow('Add a dated note');
  await heading('Notes on Sample power');
  await fits();
  await press('Add this note');
  await page.getByText('Write the note first.').waitFor();
  await type('What happened?', 'Called, they waived the fee');
  await press('Add this note');
  await page.locator('article', { hasText: 'Called, they waived the fee' }).waitFor();
  expect(await page.getByLabel('What happened?').first().inputValue()).toBe('');
  await fits();
  await page.getByText('Correct or remove').click();
  await fits();
  await page.locator('article').getByLabel('What happened?').fill('Called, they waived half the fee');
  await press('Save the correction');
  await page.locator('article .notes', { hasText: 'half the fee' }).waitFor();
  await follow('Back');
  await page.getByRole('link', { name: /1 dated note.*waived half the fee/ }).waitFor();
  await fits();
  await follow('Pay or record a payment');
  await page.getByRole('link', { name: /1 dated note/ }).waitFor();
  await fits();
  await open('/handover');
  await page.getByText('Called, they waived half the fee').waitFor();

  await open('/savings');
  await follow('Transfer history');
  await page.getByText('Nothing has moved yet.').waitFor();
  await fits();
  await open('/one-off');
  await type('What is it?', 'Tow truck');
  await type('How much?', '120');
  await press('Next');
  await press('No, pay it now');
  await page.getByLabel(/^Emergency fund/).check();
  await press('Record it as paid');
  await heading('Will it come back?');
  await open('/transfers');
  await page.getByText('Paid from Sample savings').waitFor();
  await page.getByLabel('Which account?').selectOption({ label: 'Sample savings' });
  await page.getByText('−$120.00').waitFor();
  await fits();

  await open('/');
  await follow('Fill the emergency fund again?');
  await page.getByText('Full again in about 6 months.').waitFor();
  expect(await page.getByLabel('How much a month?').inputValue()).toBe('20.00');
  await fits();
  await type('How much a month?', '40');
  await page.getByText('Full again in about 3 months.').waitFor();
  await press('Put this much back each month');
  await page.getByRole('link', { name: /Putting back \$40\.00 a month/ }).waitFor();
  await fits();
  await open('/month');
  await type('Money in checking on bill day', '3000');
  await page.getByText('$40.00 is planned for the emergency fund this month.').waitFor();
  await page.locator('.row', { hasText: 'Emergency fund' }).getByText('$40.00').waitFor();
  await fits();
  await open('/session');
  await press('Start for real');
  await answerBalances('3000');
  await page.getByText('$40.00 is planned for the emergency fund this month.').waitFor();
  await fits();
  await press('Use this plan and start paying');
  await page.getByText("This month's list").waitFor();
  const { session } = await page.evaluate(() => fetch('/api/state').then((r) => r.json()));
  expect(session.transfers.flatMap((t: { lines: Array<{ label: string; cents: number }> }) => t.lines).find((l: { label: string }) => l.label === 'Emergency fund').cents).toBe(4_000);

  await open('/import-bills');
  await heading('The first row must have these titles');
  await fits();
  const choose = (text: string) => page.getByLabel('Your CSV file').setInputFiles({ name: 'bills.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await choose('Bill,Cost,When\nSample gym,20,2030-01-05');
  await page.getByText('This column is missing: "Next due date".').waitFor();
  await fits();
  await choose('Bill,Cost,Due,Color\nSample gym,20,2030-01-05,red');
  await page.getByText('Not used from your file:').waitFor();
  await fits();
});

it('shows the version on every page but not in a session, and the manual inside the app', async () => {
  await createAccount();
  await open('/settings');
  await heading('Settings');
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  await page.getByRole('link', { name: `Version ${version}`, exact: true }).first().click();
  await heading('About');

  // A newer version, first where the server has no Update button.
  let selfUpdate: object | null = null;
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...await res.json(), update: { checkedAt: null, newer: '9.9.9' }, selfUpdate } });
  });
  await open('/bills');
  await page.reload();
  await page.getByRole('link', { name: /Version 9\.9\.9 is available.*See how to update/ }).click();
  // Exact, or it also finds "See how to update" while the page before is still there.
  await page.getByRole('link', { name: 'How to update', exact: true }).waitFor();
  await fits();
  selfUpdate = { last: null };
  await open('/savings');
  await page.reload();
  await page.getByRole('link', { name: /Version 9\.9\.9 is available.*Update from/ }).click();
  // Nothing has started yet: that takes this second button.
  await page.getByRole('button', { name: 'Update to 9.9.9' }).waitFor();
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.locator('nav.side').getByRole('link', { name: /Version 9\.9\.9/ }).waitFor();
  expect(await page.locator('nav.side .version').evaluate((e) => e.getBoundingClientRect().bottom)).toBeLessThanOrEqual(600);
  // It has to be readable before anyone points at it, not only then, in light and dark and in both layouts.
  for (const [width, place] of [[1280, 'nav.side'], [360, 'footer']] as const) {
    await page.setViewportSize({ width, height: 740 });
    const notice = page.locator(`${place} .version.newer`);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, colorScheme);
      await page.mouse.move(width / 2, 5);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      expect(await contrastOf(notice), `${place}, ${colorScheme}`).toBeGreaterThanOrEqual(4.5);
      await notice.focus();
      expect(await contrastOf(notice), `${place}, ${colorScheme}, keyboard focus`).toBeGreaterThanOrEqual(4.5);
      await notice.hover();
      expect(await contrastOf(notice), `${place}, ${colorScheme}, mouse over it`).toBeGreaterThanOrEqual(4.5);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });

  await open('/more');
  await follow('Help');
  await heading('User manual');
  await fits();
  const chapters = await page.getByRole('navigation', { name: 'User manual' }).getByRole('link').count();
  expect(chapters).toBeGreaterThan(8);
  for (let n = 1; n <= chapters; n++) {
    await open(`/help/${n}`);
    await page.locator('.manual').waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.manual img')].every((i) => i.complete && i.naturalWidth > 0));
    await fits();
  }
  await open('/help');
  await follow('Quick-start card');
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img.quick-start')?.naturalWidth === 2550);
  await fits();
  const card = page.waitForEvent('download');
  await follow('Save the card to print it');
  expect((await card).suggestedFilename()).toBe('Duewright quick-start card.png');
  await open('/help');
  const saved = page.waitForEvent('download');
  await follow('Save the whole manual as a PDF');
  expect((await saved).suggestedFilename()).toBe('Duewright user manual.pdf');

  await page.unroute('**/api/state');
  await open('/');
  await page.reload();
  await heading('Hello, Alex');
  await page.request.post(`http://127.0.0.1:${port}/api/sample`, { headers: { 'x-duewright': '1' } });
  await open('/session');
  await page.reload();
  await press('Start for real');
  await heading('How much is in checking right now?');
  expect(await page.locator('.version').count()).toBe(0);
});
it('a bill changed or added during a session counts right away', async () => {
  await createAccount();
  await page.evaluate(async (today) => {
    const send = (method: string, url: string, body: object) => fetch(url, { method, headers: { 'x-duewright': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    const dueDay = Number(today.slice(8));
    await send('PUT', '/api/settings', { billDay: dueDay, timeZone: 'America/New_York' });
    const state = await send('POST', '/api/bills', { name: 'Sample power', category: null, website: null, phone: null, notes: null, autopay: false, priority: 'survival', everyMonths: 1, nextDue: today, dueDay, expectedCents: 8_000, amountIsEstimate: true, balanceCents: null, paidFrom: 'checking', saveAhead: false, heldIn: null, leadDays: [7], consequence: null });
    await send('POST', '/api/session', { month: today.slice(0, 7), payerId: state.me.id });
    await send('PUT', '/api/session/step', { step: 'plan', checkingCents: 90_000 });
    await send('POST', '/api/session/plan', { planId: 'normal', overrides: {}, saveAhead: {}, acceptShort: false });
  }, day(0));
  await open('/bills');
  await page.reload();
  await heading('Bills and debts');
  await page.locator('main').getByRole('link', { name: /Sample power/ }).first().click();
  await page.getByText('A bill session is open').waitFor();
  await fits();
  await type('Expected amount', '300');
  await press('Save changes');
  await heading('Bills and debts');
  await open('/bills/new');
  await type('Who is it from?', 'Sample water');
  await type('Next due date', day(0));
  await type('Expected amount', '60');
  await press('Save this bill');
  await heading('Bills and debts');
  await open('/session');
  await page.getByText('The plan had $80.00 for it.').waitFor();
  await heading('Added after the plan');
  await fits();
  await follow(/Sample water/);
  await press("I've paid it");
  await type('How much did you really pay?', '60');
  await press('Save this payment');
  await page.getByText('✓ Recorded.').waitFor();
  await open('/session');
  await heading('Sample power');
  expect(await page.getByText('Added after the plan').count()).toBe(0);
});

it('asks for the password for a download, a restore and a new account, and turns an account off', async () => {
  await createAccount();
  await open('/settings');
  await heading('Settings');
  await page.getByText('Add an account for the other person').click();
  await type('Their name', 'Sam');
  await type('Their password', 'sam has a secret');
  await type('Your own password', 'wrong wrong');
  await press('Add this person');
  await page.getByText('That is not your password').waitFor();
  await fits();
  await type('Your own password', 'correct horse');
  await press('Add this person');
  await page.getByText('✓ Added.').waitFor();
  await page.getByText('Add an account for the other person').click();

  await open('/backup');
  await heading('Download everything');
  await type('Your Duewright password', 'correct horse');
  const [file] = await Promise.all([page.waitForEvent('download'), press('Download everything as a file')]);
  expect(file.suggestedFilename()).toMatch(/^duewright-backup-\d{4}-\d\d-\d\d\.json$/);
  const path = join(folder, 'downloaded.json');
  await file.saveAs(path);
  await page.getByText('✓ The file is in your downloads.').waitFor();
  await fits();

  await open('/settings');
  await page.getByText("Turn off Sam's account").first().click();
  await fits();
  await page.locator('details[open]').getByLabel('Your own password').fill('correct horse');
  await page.getByRole('button', { name: "Turn off Sam's account" }).click();
  await page.getByText('Sam (no account)').waitFor();
  expect(await page.getByText("Turn off Sam's account").count()).toBe(0);
  await fits();

  // The file is from before that, so restoring it brings Sam's account back.
  await open('/backup');
  await page.getByLabel('Backup file').setInputFiles(path);
  await page.getByText('Replace everything with this file?').waitFor();
  await press('Yes, replace everything');
  await page.getByText('That is not your password').waitFor();
  await fits();
  await type('Your password now', 'correct horse');
  await press('Yes, replace everything');
  await type('Your name', 'Sam');
  await type('Password', 'sam has a secret');
  await press('Sign in');
  await page.getByRole('navigation').first().waitFor();
});

it('does not offer a date so far away that nothing could be counted to it', async () => {
  await createAccount();
  await open('/bills/new');
  const date = page.getByLabel('Next due date');
  expect([await date.getAttribute('min'), await date.getAttribute('max')]).toEqual(['2000-01-01', '2199-12-31']);
});
