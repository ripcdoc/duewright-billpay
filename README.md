<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo/duewright-white.svg">
    <img src="assets/brand/logo/duewright-full.svg" alt="Duewright Billpay" width="480">
  </picture>
</p>

<p align="center"><strong>You pay what's due. It sees what's coming.</strong></p>

<p align="center">
  <a href="https://duewright.nobull-it.com/#video"><img src="docs/video-poster.jpg" alt="Watch the one-minute video on the Duewright website" width="640"></a>
  <br><a href="https://duewright.nobull-it.com/#video">Watch the one-minute video</a>
</p>

Duewright is a bill-pay planner for a household, on a server you run yourself. Once a month, or on each payday, it walks you through your bills one at a time. In between, it saves a little toward the big ones, so a yearly bill is not a surprise.

<p align="center">
  <img src="docs/screenshots/phone/04-home.png" alt="Home screen with a button to start the monthly session" width="240">
  <img src="docs/screenshots/phone/14-session-plan-result.png" alt="The month's plan, listing each bill and what it gets" width="240">
  <img src="docs/screenshots/phone/19-one-transfer.png" alt="One savings transfer, split between two big bills" width="240">
</p>

## What it does

- **Guides each session.** It asks for your balances, shows where the money goes, then takes you through each bill. It saves after every step, so you can stop and carry on later.
- **Works with your paydays:** once a month, twice a month, every two weeks or every week. When a later payday's bills need more than that paycheck brings, it keeps some money back.
- **Handles any rhythm:** bills every week, every two weeks, every month, every few months or once a year.
- **Saves ahead.** Bills that come once or twice a year are split into monthly amounts, moved in one transfer.
- **Plans the way out of card debt.** See when each card is done, what the interest costs, and what a little extra would change.
- **Keeps clear records.** Print a report for a month or a year, search every payment, compare a bill month by month, or save a spreadsheet. Compare months side by side.
- **Remembers the details.** Add dated notes to a bill, correct a payment later, and compare your savings transfers with the bank.
- **Points out what costs more.** It says when a bill has gone up, and what each subscription costs in a year.
- **Prints a page for someone else,** so they could take over the bills if something happened to you.
- **Tells you exactly what is short.** Nothing is dropped quietly when money is tight.
- **Handles surprises.** A one-off can wait for the next session or be paid now, and you see what each choice would leave.
- **Asks again when an amount looks wrong.** A bill far from its usual amount is checked before it is saved.
- **Reminds you** on the home screen, and by email or phone message if you turn them on. Your calendar app can show the due dates too.
- **Lets two people share it,** each with their own sign-in and optional two-factor codes, and a practice mode that changes nothing real. Light or dark, as each device prefers.

## What it does not do

Duewright never moves money, never connects to a bank and never stores a biller's password. You pay at the biller's own site or by phone, then record it.

## What's coming

These are plans, not promises, and there are no dates. Each links to its issue, where you can follow along or say what would help you.

**Next**

- **Fixes from real use.** Whatever gets in the way in the first months of paying real bills, and anything unclear in the install guide. ([#1](https://github.com/ripcdoc/duewright-billpay/issues/1))

**After that**

- **Add bills straight from an Excel file.** Today a spreadsheet has to be saved as CSV first, with set column titles. You would upload the Excel file as it is and say which column is which. ([#56](https://github.com/ripcdoc/duewright-billpay/issues/56))
- **See which payments have cleared.** You would download a file from your bank and upload it, and Duewright would match it to the payments you recorded. It still would not connect to your bank. ([#57](https://github.com/ripcdoc/duewright-billpay/issues/57))
- **Version 1.0.** The first version we call finished, once it has been through real monthly sessions and every guide has been checked against it. ([#2](https://github.com/ripcdoc/duewright-billpay/issues/2))

**Only an idea so far**

- **A way to use Duewright without running your own server.** Nothing is chosen or being built. ([#30](https://github.com/ripcdoc/duewright-billpay/issues/30))

Have an idea? [Suggest it](CONTRIBUTING.md), with made-up amounts only. What is already done is in the [changelog](CHANGELOG.md).

## Install

It is one container with one data folder.

| Guide | For |
|---|---|
| [Install guide](docs/install.md) | Putting it on a server, starting from an empty machine |
| [Quick-start card](docs/quick-start/duewright-quick-start.png) | The whole month on one page, to print. Also in the app |
| [User manual (PDF)](docs/duewright-user-manual.pdf) | How to use it, with pictures and a monthly checklist. Also inside the app, under **More, Help** |
| [Getting started](docs/getting-started.md) | The people paying the bills |
| [Server notes](docs/server-notes.md) | Backups, restoring, updates, the Update button and problems |
| [Without Docker](docs/without-docker.md) | Running it as an ordinary user, with its own Update button |

Want to look around first? A new install offers sample data that is removed in one step.

## Before you rely on it

This is an early version, first used for real in January 2027. Keep backups on other hardware, and test restoring one. Keep it off the public internet: the install guide uses Tailscale, so only the people you choose can reach it. It is a planning tool, not financial advice.

Found a problem? See [how to report it](CONTRIBUTING.md), with made-up amounts only. Report security problems [privately](SECURITY.md). What has and has not been checked for people who need large text, strong contrast or a screen reader is under [accessibility](ACCESSIBILITY.md).

## Develop

Needs Node 22.18 or newer. Run these in two terminals, then open the address Vite prints:

```bash
npm ci
npm run dev:server
```

```bash
npm run dev
```

| Check | Command |
|---|---|
| Types | `npm run typecheck` |
| Money rules, server and backups | `npm test` |
| The built app in Chrome (run `npm run build` first) | `npm run test:browser` |
| Retake the screenshots | `npm run screenshots` |

How money is assigned is written down in [docs/decisions.md](docs/decisions.md). What changed is in [CHANGELOG.md](CHANGELOG.md).

## License

The code is free software under the [GNU Affero General Public License, version 3](LICENSE). You may use, change and share it. If you change it and let others use your version, over a network too, you must offer them its source under the same license. It comes with no warranty.

The Duewright name, logo and Dewey Hoot are not included. See [their terms](assets/brand/LICENSE.md).

Copyright © 2026 NoBull IT Solutions.

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo/nobull-mark-on-dark.png">
    <img src="assets/brand/logo/nobull-mark.png" width="36" alt="">
  </picture>
  <br><sub>by NoBull IT Solutions</sub>
</p>
