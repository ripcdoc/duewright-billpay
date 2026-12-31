# Decisions

How Duewright handles money and why, and what is still waiting for the owner's answer.

## Confirmed by the owner, 2026-12-31

The owner was asked about these 26 choices and agreed with all of them. Where a section below still says "Assumed, please confirm" about one of them, this list counts. The finer points in those sections stay assumed.

Paying bills:

1. If a bill missed several due dates, each one counts as owed.
2. A skipped bill stays owed, and its money is kept for it, not sent to a card.
3. If an estimated bill comes in within 15% or $10, it counts as fully paid. A fixed bill paid short always asks about the rest.
4. A warning comes when an amount is more than 15% and more than $10 off the usual.
5. A price increase means at least 5% and at least $1 more.
6. A bill or card can be changed during a session, and it counts right away.
7. During a session, "Take this back" is the only way to undo a payment.
8. Weekly bills: money is kept for every date before the next session.

Cards and savings:

9. Extra card money goes to the highest APR first, unless someone chooses otherwise.
10. A full statement is paid only if all of it fits. Otherwise the card gets its minimum, plus any extra money when it is that card's turn.
11. The suggested emergency fund refill is spread over six months, and only starts if someone accepts it.
12. A savings goal that ever held money cannot be removed.
13. "Paid from" starts with the usual account, but a bill's own savings are used first.
14. A closed account is hidden, not erased.

People and security:

15. Everyone with an account has equal rights, including pressing Update and turning off someone else's account.
16. Two-factor sign-in is each person's choice, and a sign-in lasts 30 days.
17. Five wrong passwords lock that name for 15 minutes.
18. Resetting a password on the server also turns off that person's two-factor sign-in.
19. The page for someone else shows amounts, balances, last four digits and notes, but never passwords.
20. The calendar link shows names and dates, but no amounts.

Reminders and backups:

21. Phone reminders come as one message a day, from 9 a.m.
22. Bills due every one or two weeks remind one day before.
23. A reminder that was put off stays quiet until the chosen day, even if the bill becomes overdue.
24. Home warns after two days without a good backup.
25. The newest 30 nightly backups are kept. Other backups go after 90 days, but only if 5 newer ones of the same kind exist.

Look:

26. Light or dark is remembered per device, and the menu is hidden during a session.

## Assumed, please confirm (milestone 3)

1. If a bill has missed several due dates, each one counts as owed. The payment form asks how many the payment covers.
2. When a bill is skipped, its money stays reserved for it. It is not sent to the cards instead.
3. After emergency money is used, the plan step points out that the plan puts nothing back. It does not add a refill by itself. Since 0.17 someone can choose a monthly amount, see below.
4. The session offered is for the nearest bill day, and never for a month that is already finished. Another month can be chosen at the start.
5. Recording a card payment lowers that card's recorded balance. The real balance is still asked for at each session.
6. Replaced on 2026-12-26: the owner asked for card due-date reminders. A card uses the usual reminder days for monthly bills. Recording at least the minimum, or marking it already paid, moves it to the next month. After several missed months it asks once, not once per month.
7. Practice runs on a separate copy kept in the server's memory. It disappears when someone stops practising or the server restarts.

## Assumed, please confirm (milestone 4)

1. The first version for real use is 0.9.0. Version 1.0 follows the first real session.
2. Phone reminders go out once a day from 9 a.m., as one message. A deadline on a debt names the debt, not what was typed about it.
3. The backup copied to other hardware is pulled by that machine, so the server holds no key to it.

## Assumed, please confirm (card payoff planner)

1. Highest APR first stays the default. One choice covers the whole household, and it applies from the next plan agreed.
2. The estimate keeps paying the same monthly total, so a finished card's money moves to the next one.
3. The estimate uses today's minimums for the whole time, and assumes no new purchases or fees.
4. Progress compares everything owed on cards now with the day someone pressed the button. New purchases count against it.

## Assumed, please confirm (checks, sign-in and reminders)

1. An amount counts as unusual when it is more than 15% and more than $10 away from the usual one, higher or lower, as in the old app. Credit cards, and debts with no due date, have no usual amount, so they are not checked.
2. The check is about recording. Nothing about how money is assigned changes.
3. The home screen warns after two days without a good backup.
4. Looking for updates is on unless the server turns it off. It asks GitHub once a day for the newest version number, and whether that version passed its tests, and sends nothing about the household.
5. Two-factor sign-in is each person's own choice. A code is asked for at every sign-in, and a sign-in lasts 30 days.
6. Resetting a password on the server also turns off that person's two-factor sign-in, because whoever can run that command can already read the database.
7. A backup file includes the two-factor keys, so restoring brings back the setting as it was that day.

## Assumed, please confirm (sign-in and updates, after the code review)

1. Five wrong tries from one address lock that name for that address for 15 minutes. Twenty from all addresses together lock it for every device that has not signed in before.
2. A device that has signed in before keeps a second cookie for up to 400 days. It opens nothing. It only gives that device its own five tries.
3. So someone with many addresses can still keep a person from signing in on a new device for a while, but not on one they already use.
4. The address is the last one in `X-Forwarded-For`, which our own web server adds. It is used only when the request comes from the same machine or a private network.
5. Failed sign-ins within an hour add up in one line of the history. A name that nobody has is not written down, because it could be a password typed in the wrong box.
6. A release whose tests have not passed is not offered. The app asks again every hour.

## Assumed, please confirm (records and card statements)

1. A statement is paid only when all of it fits. Otherwise the card gets its minimum, and the extra money goes to one card at a time as before.
2. If several statements do not all fit, they are tried in the household's usual card order.
3. In a plan with a fixed extra amount for cards, statements stay within that amount.
4. The year report and the monthly comparison go by the date paid. Savings and card balances in the year report are today's.
5. Card limits are information only. They never change a plan.

## Assumed, please confirm (part payments)

1. An estimated bill that comes in within 15% or $10 of the estimate counts as the whole bill, so nothing is asked. A fixed amount always asks.
2. A part payment belongs to the due date it was made for. It is forgotten when that date is changed or marked already paid.
3. Money saved for a bill is used first for a part payment, as for a whole one.
4. "Take this back" in a session takes back every part paid in that session.
5. A bill paid in parts counts once when the app looks for price increases.
6. Bills still to do in a session count as unpaid too, not only the skipped ones, so an extra card payment is never offered ahead of them.
7. When a bill has missed several dates and only some are paid, the money for the others stays kept for them. The owner asked for this fix on 2026-12-28.

## Assumed, please confirm (corrections, after the code review)

1. "Nothing more is due now", for a card paid less than its minimum, moves its due date on as if the minimum was paid.
2. A part payment on a card counts toward the minimum that is due now. Entering a new minimum starts again.
3. The question is asked only when the payment would count toward the minimum. Extra paid early is just extra.
4. When savings go to another account, there are two answers: the money was moved, so both balances change, or it was there all along, so only the label changes. An account cannot be changed while an agreed session is open.
5. More spent from living money than there is comes out of what is left.
6. Set-aside money with no savings item is kept back in the session it was planned in. The next session starts again from the checking balance.
7. A bill that is retired, paused or no longer saved for during a session drops out of the savings transfer. The money is then free. What was already moved stays moved.
8. Correcting an amount changes balances and savings by the difference. It never moves a due date. Removing a payment puts the date back only when nothing has moved it since.
9. Payments cannot be removed, nor their amounts changed, while an agreed session is open, because it has already counted them. In the session, "Take this back" does it.
10. Removing a payment from a finished session changes its report: the item is listed as skipped, with the date it was removed. The totals saved with the report stay as they were.

## Assumed, please confirm (notes, transfers and filling the emergency fund)

The owner asked for all four on 2026-12-26: dated notes on every bill, a transfer history, a suggested refill that someone accepts, and clearer spreadsheet help. Receipts are left out on purpose. The smaller choices:

1. Cards get dated notes too. Anyone can correct or remove a note, and the old words go to the History.
2. The transfer history shows what Duewright was told. It has no form for adding a transfer by hand, and balances entered by hand are not transfers. It starts with version 0.17.
3. Bills paid from savings are listed too, because that money leaves the savings account at the bank.
4. The suggested refill is what is missing divided by six months, in $5 steps. "Missing" is what was used and not put back, and never more than the goal has room for.
5. An accepted refill fills in the emergency amount of each session's plan. The order money is assigned in does not change: it comes after living money and before extra card payments, and gets less when money is short. A plan that already adds more is left alone.
6. A refill holds for every plan, also a tight month's, and can be changed in the session. It ends when the money is back. The next emergency asks again.

## Assumed, please confirm (several paydays)

1. Money is held back after bills, savings and living money, and before holiday money and extra card payments. If it cannot all be held, the plan says so but does not count the payday itself as short.
2. What later paydays need counts their bills, card minimums, saving ahead and living money. The app looks 31 days ahead, because with weekly pay the rent can need more than one paycheck.
3. Plan amounts stay amounts for a whole month. Twice a month, each payday gets half. Every two weeks, it gets 12/26, and every week 12/52.
4. A card's minimum is paid on the last payday on or before its due date. A card with no due day is paid on the first payday of the month.
5. Extra money can go to a card on any payday. On a payday before the one that pays its minimum, it does not count as the minimum.
6. The paydays cannot be changed while a session is open.
7. Sessions finished before a change stay as they were. "Compare months" adds up all paydays in a month.
8. Two paydays a month must be at least 4 days apart.

## Assumed, please confirm (bills every week or two)

The owner asked for these on 2026-12-28, for example for gas. They follow the rules already approved, and nothing changes for other bills.

1. A session keeps money for every date before the next session, so with one session a month some months need five payments and others four. The amounts are not evened out.
2. Paying one date leaves the others owed. Their money stays in checking and is never offered to a card.
3. When a payment is more or less than expected, only that difference changes what is left. The other dates keep their expected amount.
4. Dates that nobody recorded count as owed, as with other bills. "Catch up" clears them.
5. There is no saving ahead for them.
6. Gas and groceries are usually part of living money. The bill form says to keep them in one place, and does not change the plan by itself.
7. Only a steady price that jumps counts as a price increase, because what people buy every week goes up and down.
8. Recording a different amount for an estimate does not ask to change the expected amount each time. The plan points it out when it is far off.
9. The reminder comes one day before, unless the bill says otherwise.

## Subscriptions

The owner found it wrong that every regular bill counted as a subscription. A bill is a subscription only when someone marks it as one. Assumed, please confirm: nothing is marked to begin with, and the app does not guess.

## Assumed, please confirm (the Update button)

1. Anyone with an account may press it. It installs only the newest published release, so the worst a stolen sign-in can do with it is update Duewright.
2. The app never installs anything itself. It leaves a version number in a folder, and a separate service on the server does the work.
3. It is off until whoever looks after the server turns it on.
4. Without Docker, old versions and data copies are cleared out by the rule under "Clearing out old backups".
5. With Docker (the owner asked for the button there too), the app gets no access to Docker, because that would give it control of the whole server. The service outside it does the work as root, but touches the app's data folder only as the app's own user.
6. With Docker, a copy of the database is kept from every update. After an update that worked, copies more than 90 days old are cleared out, but never the newest five. Downloaded versions older than the previous one are removed, because they can be downloaded again.
7. With Docker, the updater does not replace itself. A person downloads a new one when `CHANGELOG.md` says so.

## Assumed, please confirm (closing an account)

1. A closed account is hidden, not erased, because old records point to it. It can be opened again, with no balance.
2. Savings held in it must move to another account first. Each label keeps its amount, so how money is assigned does not change.
3. The person confirms what the other account holds afterwards. The sum of the two balances is filled in for them.
4. An account cannot be closed while a session is open, because the session has already worked out what goes to each account.

## Assumed, please confirm (prices, comparing, handing over and the calendar)

1. A bill has gone up when it costs at least 5% and at least $1 more, in one of three ways: a steady price jumped, the last three payments are higher than at the same time a year ago, or four payments in a row each went up.
2. One payment of exactly double or triple a steady price is taken as paying for several months at once. The owner asked for real doublings to be noticed, so a second payment in a row at that price counts as an increase. Assumed, please confirm: payments that also come further apart, such as double every other month, do not.
3. The message goes away once someone has seen it, for both people. It comes back only for a still higher price.
4. In the plan, a monthly bill is pointed out when its expected amount is more than 15% and more than $10 from the middle one of its last three payments. This is information only. It changes no amounts.
5. The cost for a year uses each bill's expected amount.
6. "Compare months" shows finished sessions only. Savings are everything held in savings when the session was finished.
7. The page for someone else includes amounts, balances, last four digits and the notes on each bill. It never has passwords.
8. The calendar has one secret address for the household, with names and dates but no amounts. Only its hash is stored, so it is shown once.

## Reminders by email

The owner decided (2026-12-28) that email reminders are offered only because they can be set up entirely inside the app.

Assumed, please confirm:

1. Anyone with an account may set it up, change it or turn it off. Each of these asks for their own Duewright password, and the History names who did it and where the reminders go.
2. What is chosen in the app wins over email settings made on the server, also after turning it off in the app.
3. The mail password is in a file beside the database, not in it. No backup, download or practice copy has it. It is not encrypted there.
4. New settings are kept only if a test message was sent with them.
5. A failed reminder shows on the home screen for everyone.

## Interface refresh

The owner chose the design, accepted a "Total" line under the due bills, and accepted reusing the session's introduction on the home screen.

## Assumed, please confirm (interface refresh)

- The fifth place in the menu is called "More".
- Each group on "Plan a month" shows its subtotal and its share of the money coming in.
- "Money in" and "Left over" are repeated in a summary above the groups.
- The payoff timeline has the first and last month at its ends.
- "Credit cards" says when the cards will be paid off, only when no card's APR is missing. It uses the extra amount in the Normal plan.
- The menu is hidden while a session is open, so nobody leaves it by accident. The logo still goes home, and the session waits.
- The design's "Back" link inside a session is left out. It went to the home screen, while people expect the previous question. "Stop or go back" already does both.

## Assumed, please confirm (dark mode)

1. It follows the device until someone chooses "Always light" or "Always dark" in Settings.
2. The choice is kept on that device, not in the household's records. Signing out does not change it.
3. Dark screens show the white logo, because the logo is never recolored. It has no tagline.
4. Paper is always light.

## Assumed, please confirm (monthly report)

- The report shows savings and card balances as they were when the session was finished. Later changes do not alter it.
- Payments made outside the session are listed apart, by the calendar month they were paid in.
- A session finished before 0.12.0 lists its payments only.
- A practice report is marked as practice, on screen and on paper.

## Decided by the owner, 2026-12-22

- The old app's built-in bills are not in its export. They come in through a private import file that is never committed.

**How money is assigned**

- Flexible bills come after save-ahead and before living money.
- Extra card payments go to the highest APR first, up to the full current balance. Card minimums are the real ones, entered each session.
- A bill is paid at the last session on or before its due date. Every earlier session can save for it.
- A household may choose smallest balance first for extra card payments (2026-12-26). Minimums are still covered first.
- The overdraft cushion is never counted as available money.
- The emergency fund has one target. Each plan sets its monthly amount.
- Holiday and unexpected-expense money is held apart from checking, so the checking balance entered does not include it.
- When someone chooses to save less, the suggestion is to cut the bill due furthest away first.
- For a bill with an early-payment discount, use the discount deadline and amount. Later amounts go in the notes.
- When less than a bill's amount is recorded, the app asks whether the rest is still owed (2026-12-26). If it is, the rest keeps its due date and importance. The next month's bill is added separately.
- When a card is paid less than its minimum, the app asks whether the rest is still owed (2026-12-26). If it is, that money is kept back, not offered to another card.
- Set-aside money with no savings account to go to is kept back, not offered to a card (2026-12-26).
- Every unpaid bill in a session, flexible ones too, comes before extra card payments (2026-12-26). Card minimums are still offered.
- With several paydays, some of a paycheck is held back when a later payday's bills need more than the usual paycheck (2026-12-26). Without a usual paycheck amount, each payday only pays what is due before the next one. Once a month stays the normal setting.
- A card's statement balance is paid in full from leftover money only, after bills, savings and living money (2026-12-26). It comes before other extra card payments.

**App and hosting**

- Plans ship without amounts. Both accounts have equal rights. A payment is "not cleared" until someone ticks it.
- Phone reminders are off until someone sets them up.

## Rules the owner approved with milestone 1

1. After a bill is paid, saving for its next due date starts at the **next** session. The old app did the same.
2. If a bill costs less than was saved for it, the rest stays in that bill's savings and lowers later contributions.
3. If a bill costs more than was saved, the rest comes from checking, at that bill's priority.
4. Due dates that pass while a bill is paused or not being paid are not owed when it is switched back on. A one-time bill or debt keeps its date.
5. A retired bill that was already due before its end date still shows until it is paid or marked Not paying.
6. Monthly bills remind 7 days ahead.

## Assumed, please confirm (clearing out old backups)

The owner asked for old backups to be cleared out. These limits are assumed:

1. Nightly backups: the newest 30 stay, as before.
2. Every other backup is removed only when it is more than 90 days old and at least 5 newer ones of the same kind exist. The kinds are: made by hand, before an update, before a restore, before an import, before sample data is removed, and before a database upgrade.
3. The age comes from the date in the file's name. A file with any other name is never touched.
4. This happens once a day, only right after that day's backup was made and checked.
5. Without Docker, a finished update also clears `~/duewright-updates`. The newest 3 updates stay whole. Older ones lose the old program, which can be downloaded again, and keep their copy of the data until it is more than 90 days old.

## Assumed, please confirm (help and the version on every page)

1. The version, and a newer one when there is one, are at the bottom of the menu on computers and at the end of every page on phones. They are left out during a session, like the menu, so an update cannot be started halfway through one. They are also not on the sign-in page, so strangers do not learn the version.
2. It opens the About page, where the Update button is. Nothing is installed until that second press.
3. The manual in the app and the PDF come from the same file, `docs/manual/manual.html`.

## Assumed, please confirm (putting off a reminder)

1. Skipping something in a session never changes its due date. A day chosen under "Remind me again on" only keeps the reminder quiet until then, on screen, by email and on phones. The month stays owed, and its money stays kept.
2. A reminder that was put off stays quiet until the chosen day, also when the bill turns overdue in the meantime.
3. Taking back a skip brings the reminder back at once.

## Assumed, please confirm (sign-in page and signing out)

1. Dewey Hoot is on the sign-in page too. The brand rules name the welcome card, empty screens and the user guide, and rule out overdue, shortfall, error and offline screens. He stays in the picture when a wrong password is typed; the message itself is beside the form.
2. The picture is the sunrise described under "The sunrise look".
3. "Sign out" in the menu acts at once, without asking. It is left out during a session, like the rest of the menu.

## The sunrise look

The owner found the screens a little boring and chose this look from three on 2026-12-30: a sunrise over hills and pines, with a starry night in dark mode.

Assumed, please confirm:

1. The picture is only on the sign-in page and behind the greeting on Home. Lists, amounts and the steps of a session stay plain.
2. Messages about backups or reminder emails that stopped come right below the picture on Home.
3. The sun no longer rises when the sign-in page opens. Nothing in the picture moves.
4. Printed pages leave the picture out.

## Assumed, please confirm (removing a savings goal)

1. Only emergency, unexpected or holiday money that never held anything can be removed. One with a history stays, because old records point to it.
2. Removing it sets its amount to $0.00 in every plan, after the screen names those plans. Otherwise that money would be kept back in checking each month with no place to go. It is not added to another goal by itself.
3. The owner asked for the boxes of a removed goal to go (2026-12-30). Plans, "Plan a month" and the session ask only for amounts that have a goal. The emergency fund follows the same rule.
4. An amount that is in a plan without a goal is still shown, with a note. It is kept back in checking as before, not offered to a card.

## Assumed, please confirm (changes during an open session)

The rules for assigning money stay the same: every unpaid bill in a session comes before extra card payments. They now also count what was changed after the plan was agreed.

1. Bills and cards can be changed during a session. The form says that a session is open and that the change counts right away.
2. When a bill costs more than planned, the difference is kept before anything extra goes to a card, also when the bill is skipped. When it costs less, the planned money stays kept until the bill is paid.
3. A bill added after the plan, and due before the next session, is kept back the same way. It is listed apart and paid from its own page. It does not stop anyone from finishing the session.
4. A bill whose date is moved past this session leaves the list, and its money is free. A skipped bill keeps its money.
5. A payment is not recorded when the bill's due date changed after the screen was opened. Otherwise the date would move twice, and a month would be missed.
6. "Take this back" still leaves a corrected due date as it is. The bill then follows that date, so it is not asked for again in this session.
7. A card's suggested payment is never more than what is owed on it. A higher minimum is covered before extra.
8. Which account usually pays the bills cannot change while a session is open, because the session counts its payments from that account.

## What is left in checking

The owner asked for savings transfers to be kept back like payments, and for checking to show what is left after a session.

Assumed, please confirm:

1. The balance someone typed in is never changed. What is left is worked out from it, only to show it. Plans still start from the balance typed in at the session.
2. What is left is the balance, less every payment and transfer from checking that was not ticked as having left when the balance was entered. Ticking one later does not change what is left, because the balance is older than the tick.
3. With two or more checking accounts, it is shown for the one bills are usually paid from. The one in use stays when another is added. A session's balance is stored in it too. If nobody has said which one it is, the app asks once, on the Savings screen or in a session.
4. In the upgrade, an earlier transfer from checking starts as "not left yet", so the next session asks about it once. If checking was entered by hand after the last session began, nothing recorded before the upgrade is taken off it.
5. Version 16 of the database picks the account whose balance is the one the last session started from, when only one fits. Nothing that session paid can be off that balance yet, so all of it is taken off, even if the balance was entered by hand during the session.
6. A tick says that a payment has left the account. It does not say that the balance typed in before it already has it taken off. Versions 15 and 16 mixed these up for payments ticked before the update. Version 18 puts it right while the last session's starting balance is still the one in use. A newer balance is left alone.

## Paid from

The owner asked to choose, for each payment, which account in Duewright it came from, or that it came from one that is not tracked. It can be corrected later, also after a session is finished.

Assumed, please confirm:

1. "Paid from" starts with the usual account. A bill's own savings are still used first, unless someone chooses another place. Then all of it comes from that place, and the bill's savings stay.
2. Money straight from a savings account has to come out of one of its items, so the list shows those items. It lowers the item and the account at once, and is never counted as checking money.
3. A payment from an account that is not tracked counts as paid, and lowers no balance.
4. A session still plans with the balance of the usual account only. Paying a bill from somewhere else leaves the money kept for it in that account, as "Not assigned".
5. Moving savings to a prepaid card lowers the savings at once, and adds to what should be left on the card until its real balance is entered.
6. With one checking account the question is inside "Paid today by", so nothing is added to the usual steps.
7. Changing the usual account does not change earlier payments.
8. The report of a finished month keeps its totals. Only the payment's line shows the corrected account.

The owner decided that the payments list names the account on every payment, also the usual one.

Assumed, please confirm:

1. It is named even when there is only one checking account. Savings and untracked accounts can still pay a bill, so the name is never a given.
2. A payment from before the account was kept shows the usual account, because its money is already counted against that one.
3. The printed report of a month names the account on every payment too. The year report and a bill's monthly amounts are totals, so they name none.

## Asking for the password again, and turning accounts off

The owner approved (2026-12-31): far-off dates are refused, downloading and restoring a backup and adding a person ask for the password, an account can be turned off, and a refused reminder address is shown.

The owner confirmed (2026-12-31):

- The password is asked for, not the two-factor code as well.
- The downloaded file still holds scrambled passwords and two-factor keys, so that restoring brings everything back. The screen says so. Each download is written in the history.

Assumed, please confirm:

1. Dates can be from 2000 to 2199. Records with other dates from before this are still read.
2. Anyone with an account can turn off anyone else's, with their own password. Nobody can turn off their own, so someone can always sign in.
3. Turning off ends that person's sign-ins and two-factor setup. Their name stays on what they recorded, and they stay in the "Who paid?" list. Adding the same name again gives the account back, with a new password.
4. A reminder that one address refused is not sent again, because the others already have it.

## After the check of 1.0

The owner confirmed (2026-12-31): something unexpected that was paid from an untracked account never lowers what a session has left, also when nobody has said which account usually pays the bills. Paying a bill already worked that way.

Assumed, please confirm:

1. A backup is refused when nobody in it has a password, or when the app cannot read all of it.
2. A password saved by an earlier version is saved again the newer way when its owner next types it correctly. Until then the older one stays.
3. Sending a test email does not ask for the password, because it only goes to the addresses already set.
4. Only checked backups count for "Last good backup". The copy made before a database upgrade is not checked, so it does not count.
5. The build uses exact versions of its tools and of the base image. Security updates to that image then arrive as Dependabot's monthly pull requests, and need a new release.
