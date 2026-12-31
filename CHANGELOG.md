# Changelog

Versions follow [semantic versioning](https://semver.org). Before any update, back up as the [server notes](docs/server-notes.md) describe.

## 1.0.2

Smaller improvements after a full check of 1.0. The database is not changed from 1.0.1. As with every update, finish or cancel an open bill session first.

- **A backup file is checked more carefully before it is restored.** Duewright now tries to read all of it first. If it cannot, or if nobody in it could sign in, it says so and changes nothing.
- **Fixed: a payment from an untracked account could make a session show too little money left.** This only happened to something unexpected, with two or more checking accounts and no usual one chosen yet.
- **Stored passwords are harder to guess.** Yours keeps working. Duewright saves it the new way the next time you type it. Signing in takes a moment longer.
- **Turning off reminder emails asks for your password.** So does going back to the server's own email settings.
- **"Last good backup" only counts backups that were checked.** A copy made before a database upgrade no longer counts.
- **Releases are built from exact versions** of the build tools and the base image.

## 1.0.1

Update soon: this version fixes security and safety problems. The database is not changed from 1.0.0. As with every update, finish or cancel an open bill session first.

- **Fixed: a date thousands of years away could stop Duewright.** Dates now have to be from 2000 to 2199. A pause that already has a later date no longer causes trouble. To pause a bill for good, choose "Not paying" instead.
- **Downloading or restoring everything now asks for your password.** So does adding an account. A phone left open is no longer enough. The screen also says that the downloaded file holds what is needed to sign in, and the history shows each download.
- **You can turn off someone's account,** under More, Settings, People. They are signed out everywhere, and everything they recorded stays.
- **Reminder emails tell you when an address is refused.** Before, that person got nothing and nobody was told.

## 1.0.0

The first version we call finished. It has been through a real bill session, and the guides were checked against it. The database is not changed from 0.21.2. As with every update, finish or cancel an open bill session first.

- **Reminder emails now say they are from "Duewright",** not only an address, and say why you get them. They also introduce themselves properly to the mail server. If one lands in the spam folder, Settings, Reminders by email shows what to do.
- **Every payment names the account it was paid from.** Under More, Payments, and in the report of a month, that now includes your usual account, an untracked one, and an account you closed since. You can search by account name, and the spreadsheet has a new last column, "Paid from".

## 0.21.2

The database is not changed from 0.21.1. As with every update, finish or cancel an open bill session first.

- **A livelier look.** The sign-in page and Home now show a sunrise over hills and pines, with a starry night in dark mode. Headings, buttons, cards and the menu match it on every screen. Lists and amounts stay plain and easy to read.
- **Plans only ask for savings you have a goal for.** After you remove the holiday or unexpected expenses goal, its box is gone from "Plan a month", the bill session and Monthly plans. Add the goal again, and the box comes back. An amount still saved in a plan without a goal keeps showing, with a note, so it never keeps money back unseen.
- **"by NoBull IT Solutions" is centered at the bottom, with the company logo,** on the sign-in and About screens.
- **Fixed: the update notice in the menu was hard to read on a computer.** In light mode it was white text on a pale background until the mouse was over it.
- **A supporting package was updated** because it had a published security warning.

## 0.21.1

The database is upgraded the first time this version starts. The app copies it first. To go back to an earlier version, restore that copy or a snapshot. As with every update, finish or cancel an open bill session first.

- **Fixed: what is left in checking could be too high after an update.** Payments you had already ticked as having left the account were not taken off, although your last session made them after you typed in the balance. The update puts this right, so you don't need to type anything again.
- **Changing a bill in the middle of a session now counts right away.** The session keeps what the bill needs now before it suggests anything extra for a card. Before, it kept using the amount from when you agreed the plan. A bill you add during a session is shown and counted too.
- **The bill form says when a session is open,** and what to do if you have already paid the bill.
- **Fixed: a due date could move twice.** That happened when a bill was marked as already paid, or got a new date, and was then recorded in the session too. The month in between got no reminder.
- **Fixed: changing which account usually pays the bills during a session** made money that was already paid look free. That change now waits until the session is finished.

## 0.21.0

The database is upgraded the first time this version starts. The app copies it first. To go back to an earlier version, restore that copy or a snapshot.

- **Say where each payment came from.** "Paid from" lists your checking accounts, your savings items, and "An untracked account". It starts with the account you usually use. Each account then shows what should be left in it.
- **Correct it later.** "Paid from" is also on "Correct or remove" under Payments, even after the session is finished.
- **Load a prepaid card from savings.** "Move money here from savings" on the Savings screen counts as moving money, not as a bill.
- **Fixed: with two checking accounts, checking still showed the balance you typed in.** A prepaid card you spend from often counts as the second one. Duewright now knows which account you usually pay bills from, and takes your payments and savings transfers off that one. It works that out from your last session when it can. Otherwise it asks once.
- **Your session now updates that account's balance,** also when you have more than one checking account.

## 0.20.0

The database is upgraded the first time this version starts. The app copies it first. To go back to an earlier version, restore that copy or a snapshot.

- **Checking shows what should be left after your session.** The Savings screen takes the payments and savings transfers you recorded off the balance you typed in, and shows both. The end of a session shows it too. Deposits and everyday spending are not known, so your bank will show something else. The balance you typed in is kept, and each session still starts from a new one.
- **Money you moved to savings is kept back until the bank shows it.** It is now on the list "Which of these have left your account?", next to your payments. Before, a session or "Something came up" could count that money a second time if the bank had not moved it yet. The first session after the update may ask about a transfer you made earlier.
- **Enter the checking balance on any day,** and tick what has left it on the same screen.

## 0.19.0

The database is not changed. A fix and a few small additions.

- **Skipping a bill or card can also put off its reminder.** Choose a day under "Remind me again on", for example when a company cannot take payments. The due date, what is owed and the money kept for it stay as they are. A reminder can be put off to any day too, not only for 3 days.
- **A savings goal you never used can be removed,** such as holiday money. Open it under Savings. If your plans put money into it, that becomes $0.00, and the screen says so first.
- **A livelier sign-in page,** with Dewey Hoot in front of the rising sun from the logo. Signing in works as before.
- **Sign out from the menu.** It is at the bottom of the menu on computers, and at the end of More on phones. It is still under Settings too.
- **Fixed:** a reminder put off before the due date came back early, once the bill was overdue.

## 0.18.0

The database is upgraded the first time this version starts. The app copies it first. To go back to an earlier version, restore that copy or a snapshot.

New:

- **Bills every week or every two weeks,** such as daycare or gas. Each session keeps money for every date before the next one. You pay and record one date at a time, and the money for the others is never offered to a card. Spreadsheets can use "every week" and "every two weeks" too. Bills you already have work as before.
- **The Update button now works with Docker.** It needs a short setup on the server, once: see [Set up the Update button](docs/server-notes.md#set-up-the-update-button). It works from version 0.17.0 on, so 0.18.0 itself can be installed with it. If a new version does not start, the old one and its data are put back.
- **Help inside the app,** under More, Help: the whole user manual, one chapter at a time, readable on a phone, and a one-page quick-start card. Both can be saved to print.
- **The version is at the bottom of every page,** in the menu on computers. When a new version is out, it is shown there. Press it to go to the update.
- **A price that exactly doubles or triples** is noticed after two payments in a row. Before, it was always taken as paying for several months at once.
- **Old backups are cleared out.** Backups made by hand, or before an update, restore, import or database upgrade, are removed when they are more than 90 days old and at least 5 newer ones of the same kind exist. The newest 30 nightly backups stay, as before.
- **Without Docker, old updates are cleared out too,** after an update that worked. The newest 3 stay whole. Older ones keep only their copy of the data, for 90 days. This starts with the update after this one.
- **Reminders by email, set up inside the app,** under Settings. Choose Gmail, Yahoo, iCloud or another provider, enter an app password, and Duewright sends a test. Nothing has to be done on the server. The mail password is never shown again and is not in any Duewright backup. Settings already made on the server keep working until someone changes them in the app.
- **Fixed:** when a bill had missed several dates and only one was paid, the money for the others was offered to a card. It now stays kept for them.

## 0.17.0

The database is upgraded the first time this version starts. The app copies it first. To go back to an earlier version, restore that copy or a snapshot.

New:

- **Dark mode.** Duewright now uses dark colors when your phone or computer does. To always have it light or dark on one device, go to Settings, Light or dark. Printed pages stay light.
- **Dated notes on every bill and card,** such as "called, they waived the fee". Open the bill, or see them while paying. The three newest are on the page for someone who takes over. The notes box on a bill stays as it was.
- **Transfer history,** under Savings: money moved between accounts and bills paid from savings, by account, to compare with your bank. It starts with this version. Earlier transfers are in the History.
- **Filling the emergency fund again.** After emergency money is used, Duewright suggests an amount to put back each month until it is full. Nothing changes unless you accept it, and you can change it in any session.
- **Clearer help with spreadsheets.** The page shows which column titles are needed. If one is missing, it is named, with what your file says instead. Columns that are not used are listed.

From a code review of the whole app:

- **A card paid less than its minimum** is no longer treated as finished. Duewright asks whether the rest is still owed. If it is, that money is kept back, not offered to another card, and the due date stays.
- **A payment can be corrected or removed** under More, Payments, also in a finished session. Savings, balances and the due date go back with it.
- **Savings that change account:** Duewright asks whether the money was really moved, and then changes both balances. Before, only the label moved.
- **Holiday, unexpected or emergency money with no savings item** is kept back in checking, not offered to a card.
- **Fixed:** something paid from living money during a session was taken off twice.
- **Fixed:** emergency money used for a session was forgotten when the checking balance was entered again.
- **Fixed:** a bill retired during a session still got its savings transfer.
- **Fixed:** "Take this back" also undid a balance or due date that someone had corrected since.
- **Fixed:** savings for an earlier month could not be recorded after a later month was finished.
- **A stranger's wrong passwords no longer lock you out.** Wrong tries count for the place they come from. A phone or computer you have signed in on before has its own tries. Your first sign-in after this update sets that up.
- **Failed sign-ins are shown in the History,** with how many and where the last one came from. If you see many that were not you, change your password and turn on two-factor sign-in.
- **A new version is offered only after its own tests have passed.**
- **Fixed:** without Docker, if an update failed and the old data could not be copied back, Duewright started empty and said all was well. Now it stays stopped and says where the records are. This works from the next update on, because each update runs the script that came with the version before it.

## 0.16.0

The database is upgraded the first time this version starts. The app copies it first. To go back to 0.15.1, restore that copy or a snapshot.

- **More than one payday a month.** Under Settings, Paydays, choose twice a month, every two weeks or every week. Each payday gets its own short session, which pays what is due before the next one. Living money and savings are shared out between the paydays. Enter what a paycheck usually brings, and money is kept back when a later payday's bills need more than that. Once a month stays the normal setting, and nothing changes for you if you keep it.
- **Living money is part of setup.** Until an amount is entered, every plan says that nothing is kept back for groceries and gas.
- **Paying part of a bill no longer closes it.** When you record less than the bill, Duewright asks whether the rest is still owed. If it is, the rest stays on your list with the same due date, and you can pay it in as many parts as you need.
- **Unpaid bills come before extra card payments.** When money frees up during a session, cards are still offered their minimum, but nothing extra while bills on the list are not covered.
- **Fixed:** a bill or card whose pause had ended was left out of the session without a word, and could miss its payment.

## 0.15.1

**Security fix. Update as soon as you can.**

- In earlier versions, someone who could reach Duewright could get around the sign-in, read the records and add an account. Every request is now checked, however its address is written.
- After updating, look at the names under Settings, People. If one should not be there, tell whoever looks after the server.
- There is no database change.

## 0.15.0

- **An Update button** under Settings, About, for a Duewright that runs without Docker. Whoever looks after the server turns it on once. It installs only the newest published version, copies the records first, and puts the old version back if the new one does not start.
- A guide for [running Duewright without Docker](docs/without-docker.md), with the script and service files it needs.

## 0.14.1

The database is upgraded the first time this version starts. The app copies it first. To go back to 0.14.0, restore that copy or a snapshot.

- **Subscriptions** lists only the bills you mark as subscriptions, not every regular bill. Tick them on that page, or on the bill itself.
- **An account can be closed,** when you change banks or added one by mistake. You say where its money went, and every savings label keeps its amount. A closed account can be opened again.
- A bill that has gone up is shown under Bills, and the note on the home screen leads there.

## 0.14.0

The database is upgraded the first time this version starts. The app copies it first. To go back to 0.13.0, restore that copy or a snapshot.

- **If something happens to me:** one page to print for someone who has to take over the bills, with room for a note to them. It has no passwords and no full account numbers.
- **Subscriptions:** what every regular bill costs in a year, biggest first, with the ones you could drop at the top.
- The app says when a bill has gone up, on the home screen, on the bill, under Subscriptions and in the plan. It keeps saying so until someone has seen it.
- The plan points out an expected amount that is far from what a bill has cost lately, and the monthly report says how far a payment was from the usual amount.
- **Compare months:** what was paid, saved and owed on cards, month by month.
- **Due dates in your calendar,** off until you turn it on. It shows names and dates, never amounts. There is also a calendar file to download.

## 0.13.0

The database is upgraded the first time this version starts. The app copies it first. To go back to 0.12.1, restore that copy or a snapshot.

To use email reminders, or to turn off the update check, download `docker-compose.yml` again. An older copy does not pass on those settings. Everything else works without it.

- An amount more than 15% and more than $10 away from a bill's usual one is checked before it is saved. If it is right, a short reason is kept with the payment, in the history and in the report. The usual amount is also shown before you pay.
- Each session can ask for a card's statement balance. When the whole of it fits in the month's leftover money, it is paid in full to avoid interest, before other extra card payments. Bills, savings and living money still come first.
- A credit limit for each card, with a note when 25% or more of it is used.
- A report for each year, and what any bill or card was paid each month, with two years side by side.
- Payments can be searched, and saved as a spreadsheet. So can the list of bills.
- Things to look into: set aside a letter or bill nobody is sure about, until someone deals with it.
- Two-factor sign-in, for each person who wants it, with an authenticator app and backup codes. Resetting a password on the server turns it off.
- Reminders by email, through any mail server. Off until it is set up.
- The home screen says when there has been no good backup for two days.
- Settings and About say when a newer version is available. Once a day the server asks GitHub for the newest version number. It sends nothing about you, never installs anything, and can be turned off with `DUEWRIGHT_UPDATE_CHECK=off`.
- A wrong current password while changing it no longer signs you out.
- At most 20 passwords are checked a minute, whatever names are tried. The limit of 5 wrong tries for each name stays.

## 0.12.1

The first public release. Nothing changes in how the app works, and the database does not change.

- The code is licensed under the GNU AGPL, version 3. The About screen links to the source.
- A guide for the people paying the bills, and an install guide that needs no registry sign-in.
- The image is now `ghcr.io/ripcdoc/duewright-billpay`.

## 0.12.0

The database does not change, so going back to 0.11.0 means changing the version number only.

- A report for each finished month, to print or save as a PDF. A month finished on an older version lists its payments only.
- Any screen prints without the menu and buttons.

## 0.11.0

A new look. The database does not change, so going back to 0.10.0 means changing the version number only.

- A menu on every screen: at the bottom on phones, at the side on computers. It stays out of the way during a session.
- Home, Bills, Savings, Credit cards, Pay off my cards and Plan a month are easier to read, with two columns on computers.
- Plan a month and the session show the answer first, then where the money goes, with a subtotal for each group.
- Progress steps while paying, and goals on the home screen.
- Works with very large text.

## 0.10.0

The database is upgraded the first time this version starts. The app copies it first. To go back to 0.9.0, restore that copy or a snapshot.

- Pay off my cards: when each card is done, what the interest costs, and what paying more would change.
- A household can choose smallest balance first for extra card money. Highest APR first stays the default.
- Reminders before a card is due, and a card that was missed shows as overdue.
- Bills from a spreadsheet, with a template and a check before anything is saved.
- Progress bars for savings goals, and cards listed on the Bills and debts screen.
- A server command for a forgotten password.

## 0.9.0

The first version meant for real use.

- Bills, debts, cards, accounts and monthly plans, with every change recorded in the history.
- Saving ahead for big bills, held as named portions of real accounts.
- A guided monthly session, with practice mode, and one-off payments at any time.
- Not paying, on purpose: no reminders or shortfalls for it, and its history is kept.
- Reminders in the app, and optionally on a phone through ntfy.
- Nightly backups, export, restore, and import from the old app.
- Installs on phones and computers from the browser.
- Stops within a few seconds, even while a browser is connected.
