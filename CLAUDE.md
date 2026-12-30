# Duewright Billpay: working rules

This repository is public. Everything in an issue, commit, pull request or file can be read by anyone. How money is assigned is in `docs/decisions.md` and guarded by `tests/must-pass.test.ts`.

## Privacy

- Never commit real household data: amounts, balances, APRs, account digits, exports or screenshots.
- Keep `legacy/`, `data/`, `*.db`, `.env` and `*backup*.json` in `.gitignore`. Check `git status` before every commit.
- Never write down the names of people who use it, their billers, or their servers' names and addresses.

## How to work

- One GitHub issue per task, one branch per issue, one pull request per branch.
- Work through a milestone without asking about routine choices. Pick the simplest option and note it in the pull request.
- Stop and ask when a choice changes how money is assigned, could lose data, or conflicts with `docs/decisions.md`.
- Never record an assumption as the owner's decision. Mark it "assumed, please confirm".
- Find the root cause of a bug before fixing it, and add a test that fails first.
- New ideas become issues labelled `later`.

## Git: protecting main

- Never push directly to `main`.
- Never force push, to any branch.
- Always use a branch and a pull request.
- Do not merge until the owner approves that pull request.

## Before calling a task done

- Tests, type check and build all pass. Show the actual output.
- For screen changes, run the app and check it at phone width.
- State plainly what was not tested.

## Branding

The brand kit is final. Apply these rules on every screen, including the sign-in and About pages when they are built.

- Logo files are in `assets/brand/logo/`. Never redraw, recolor or stretch them. Use `duewright-white.svg` on dark backgrounds.
- Colors: plum `#4A2E4F`, gold `#EFAF45`, warm white `#F9F5F0`. Gold is an accent only, never text on a light background.
- The sunrise: a sky with the logo's sun over hills and pines, and stars in the dark. It is only on the sign-in page and behind the greeting on Home, never behind bills, amounts, overdue, shortfall or error messages. Its colors are the `--sky-…`, `--ground` and `--hills` variables in `src/web/styles.css`, used nowhere else except the menu and the bar at the top. The hills and stars are in `src/web/art/`. Nothing in it moves. White words on it need a contrast of at least 4.5 (3 for large ones), measured on the screen as drawn.
- Gold fills only the button that starts the session and the chosen place in the side menu, with `--on-gold` for the words.
- Font: Fraunces from `public/fonts/`, 700 for "Duewright" and for headings, 300 for "Billpay" and the tagline. Amounts and all other text stay in the device's own font. Keep its `LICENSE` beside it. Never load fonts from Google.
- Show "by NoBull IT Solutions" only on the sign-in screen, the About screen and the README footer, small and quiet, centered at the very bottom, with the bull's head `nobull-mark.png` beside it, or `nobull-mark-on-dark.png` on dark and on the sign-in page. The same rules as for the logo apply to both.
- The mascot is Dewey Hoot, in `assets/brand/mascot/`. Follow the README there. Put him on the sign-in page, on the onboarding welcome card and on empty screens (`EmptyState`), and later in the user guide. Never on overdue, shortfall, error or offline screens. He is not the logo or the app icon. Never redraw, recolor or stretch him, or show him larger than 636 x 825.
- Files in `public/` are served from `/`. Every page head needs the lines in `assets/brand/head.html`.
- The service worker (`public/sw.js`) may store only the files in its own list. Never let it store household data.

## Screens

- Every new screen belongs to one place in `src/web/Nav.tsx`. Screens in the menu have no Back link. Forms and steps do.
- The menu is hidden inside a session.
- Use the shared pieces in `src/web/ui.tsx` and the variables in `src/web/styles.css`. Tap targets are at least 48 pixels. Status always has words, never color alone.
- Every screen must work in light and dark. Use the color variables named by job (`--ink`, `--surface`, `--fill`, `--tint`), never a fixed color. `--plum` and `--white` are only for the parts that stay plum.

## Servers

- Do not touch a server without the owner's go-ahead. Remind them to take a snapshot or backup first, and wait for their confirmation.
- Give server commands one at a time and wait for the pasted output.
- Ask for the target host and access method. Do not guess.
- Write deployment notes for a reader rebuilding from nothing. Never write down credentials.

## Communication

- Direct and technical, no filler. Brief status at the end of each milestone.
- When artwork or a designed document is due, give the owner a complete brief for it. Do not design it yourself.
- Keep the README and the guides in `docs/` current with every change.
