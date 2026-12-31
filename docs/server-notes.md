# Duewright: server and operations notes

For whoever looks after the server, including someone rebuilding it from nothing. Paste this into your own documentation and fill in the table there, not in this repository.

| Item | Value |
|---|---|
| Host and container ID | `HOST`, `CTID` |
| Container's Tailscale name | `MACHINE` |
| Address people use | `https://MACHINE.TAILNET.ts.net` |
| Stack folder | `/opt/stacks/duewright` |
| Image | `ghcr.io/ripcdoc/duewright-billpay` |
| Version running | |
| Off-host backup location | |
| Passwords | In the password manager, under: |

**Two rules.** Take a snapshot or backup before every change. Run one command at a time and read its result.

## How it fits together

```
phone or computer ── Tailscale ──> tailscale serve (HTTPS)
                                          │
                                 127.0.0.1:8080
                                          │
                              container "duewright", user 1000
                                          │
                       /opt/stacks/duewright/data
                         ├── duewright.db        the live database
                         └── backups/            checked copies
```

Everything that matters is in the `data` folder. The container can be deleted and made again at any time.

## 1. Create the container

For Proxmox. Skip this on a VPS or a plain Linux machine.

1. In the Proxmox web page, choose **Create CT**: Debian, **unprivileged**, 1 core, 1024 MB of memory, 8 GB of disk.
2. Do not start it yet. On the Proxmox host, turn on what Docker needs:

```bash
pct set CTID --features nesting=1,keyctl=1
```

3. Give it the device Tailscale needs. This form needs Proxmox 8.2 or newer:

```bash
pct set CTID --dev0 /dev/net/tun
```

4. Make it start with the host:

```bash
pct set CTID --onboot 1
```

5. Check the three settings are there, then start it:

```bash
pct config CTID
```

```bash
pct start CTID
```

```bash
pct enter CTID
```

If Docker containers fail to start with a permission error about `sysctl`, stop and look up the current advice for your Proxmox version. Do not switch to a privileged container just to get past it. A small virtual machine is the safer way round.

## 2. Install

Follow the [install guide](install.md) from step 1.

Then check two things.

The port must be on `127.0.0.1` only. This should show `127.0.0.1:8080` and no line with `0.0.0.0`:

```bash
docker port duewright
```

HTTPS must be recognized, so that sign-ins are only sent encrypted. In the browser's developer tools, under **Application, Cookies**, the `duewright` cookie should have **Secure** ticked after signing in.

## 3. Backups

Duewright makes a checked copy each night in `data/backups` and keeps 30. It also makes one before every upgrade, restore, import and removal of sample data, and when you press **Make a backup now**. Those are removed only when they are more than 90 days old and there are at least 5 newer ones of the same kind. Files with a name you gave them are never removed. **Settings** shows when the last good one was made.

Those copies are on the same disk, so send them somewhere else each night. Use both of these if you can:

- **The whole container:** in Proxmox, **Datacenter, Backup**, add a nightly job for this container to storage on other hardware.
- **The backup files:** on the *other* machine, pull them. Pulling means this server holds no key to the place its backups are kept.

```bash
rsync -a root@MACHINE:/opt/stacks/duewright/data/backups/ /path/to/duewright-backups/
```

Once that works by hand, add it to that machine's nightly schedule at about 3 a.m.

Never copy the live `duewright.db` by itself. Recent changes may still be in the file beside it. The copies in `backups` are complete.

The backups hold the household's full records. Keep them where only the two people using the app can read them.

## 4. Restore

**From the app,** when it still opens: **Settings, Backup and restore**, then choose a file made earlier with **Download everything as a file**. The current data is backed up first. It asks for your password. The file also holds scrambled passwords and two-factor keys, so keep it as private as the backups. After restoring, everyone signs in with the password they had when the file was made.

**From a nightly file,** when the app will not open or the machine is new:

1. Stop the app:

```bash
cd /opt/stacks/duewright
```

```bash
docker compose down
```

2. Put the current files aside. Do not delete them:

```bash
mkdir data/set-aside
```

```bash
mv data/duewright.db* data/set-aside/
```

3. Copy the backup into place, with the right owner. Change the date:

```bash
install -o 1000 -g 1000 -m 600 data/backups/nightly-YYYY-MM-DD.db data/duewright.db
```

4. Start it and check:

```bash
docker compose up -d
```

```bash
curl http://127.0.0.1:8080/healthz
```

5. Sign in. Compare the newest payments and savings balances with what you expect.

**Test this before the first real session,** and again twice a year. Use a second container, or a test folder with a different port, never the live one. Write down the date and the result.

## 5. Update

Nothing updates by itself. Someone presses the Update button in the app, or you do it by hand. (For a Duewright without Docker, see [its own guide](without-docker.md).)

### Set up the Update button

This lets anyone who can sign in to Duewright install a new version from **Settings, About**. It is off until you set it up, once. It needs Debian, Ubuntu or another Linux that runs systemd.

Take a snapshot first. Then, as `root` on the machine that runs Docker (for an LXC container, inside it), go to the folder that holds `docker-compose.yml` and `.env`:

```bash
cd /opt/stacks/duewright
```

Download the updater:

```bash
curl -fsSLO https://raw.githubusercontent.com/ripcdoc/duewright-billpay/main/scripts/docker/update-duewright
```

Turn the button on:

```bash
bash update-duewright --enable-button
```

It says `Done`. Check that it is waiting. This should print `active`:

```bash
systemctl is-active duewright-update.path
```

The button shows only when there is a newer version. Duewright looks once a day. To make it look now:

```bash
docker compose restart
```

How it works:

- The app only leaves a version number in `data/update`. It cannot reach Docker. A service on the server sees the number and runs the updater.
- The app offers only the newest published release, and the updater refuses anything that is not a newer version.
- The new version is downloaded while the old one keeps running. Then Duewright stops for a moment, the database is copied to `data/before-updates`, and the new version starts. `DUEWRIGHT_VERSION` in `.env` is changed for you.
- If the new version does not start, the old one and its data are put back.
- After an update that worked, copies in `data/before-updates` that are more than 90 days old are cleared out, but never the newest five. Downloaded images older than the previous version are removed too, so the disk does not fill up.
- It cannot take a snapshot of the server, and it does not change `docker-compose.yml` or itself. If a version needs that, `CHANGELOG.md` says so.

To take the button away again:

```bash
bash update-duewright --disable-button
```

### Update with one command

The same updater works without the button. Read `CHANGELOG.md`, take a snapshot, then put the version you want in place of `1.2.3`:

```bash
bash update-duewright 1.2.3
```

### Update by hand

1. Read `CHANGELOG.md` for the new version.
2. Take a snapshot of the container.
3. In the app, make a backup: **Settings, Backup and restore**.
4. Write down the version running now.
5. Change `DUEWRIGHT_VERSION` in `.env`:

```bash
nano /opt/stacks/duewright/.env
```

6. Download and start it. The last command is the one that switches versions:

```bash
cd /opt/stacks/duewright
```

```bash
docker compose pull
```

```bash
docker compose up -d
```

7. Run `docker compose ps`. The image should show the new version, and the status `healthy` after about 30 seconds. Then check that the bottom of any page shows the new version, and that bills and balances look right.

## 6. Go back to the old version

An older version cannot open a database a newer one has upgraded. Restore the copy made before the upgrade as well.

1. Set `DUEWRIGHT_VERSION` in `.env` back to the old version.
2. Follow "From a nightly file" in section 4, using the newest file from before the update. Upgrades leave one whose name starts with `before-migration`.

If the updater did the update, there is also a complete copy from that moment in `data/before-updates`, in the folder named after the new version, under `old-data`. After step 2 of section 4, copy every `duewright.db` file from there into `data` with `cp -a`, in place of the nightly file.

Anything recorded since the update is only in the files you set aside.

## 7. Phone and email reminders

### Phone reminders

Off by default. To turn them on, set the server and topic in `.env`, then run `docker compose up -d`.

- Each reminder is sent once, after 9 a.m. household time.
- Messages name a bill and its date, never an amount. On a public ntfy server, anyone who knows the topic can read them, so use your own server or a long random topic.

### Reminders by email

Off by default. People turn this on in the app, under **Settings, Reminders by email**. No server setting is needed. Email and phone reminders are separate, so you can use either or both.

What to know as the person who runs the server:

- The settings are in `email.json` in the data folder, readable only by the account that runs Duewright. The mail password in it is not encrypted, because Duewright needs it to sign in by itself.
- That file is not in Duewright's nightly or other backups, nor in the downloaded file. A snapshot or backup of the whole server does include it. After moving to a new server, set email up again in the app.
- Changing the mail account asks for the person's own Duewright password. The app only accepts a named mail server on port 587, 465 or 2525, with an encrypted connection.
- Some hosting companies block outgoing mail. The app then says that the mail server could not be reached.

You can also set it up on the server, for example to use a mail server on the same machine. Anything chosen in the app, including turning email off, wins over these. Fill in these lines in `.env`:

| Setting | Meaning |
|---|---|
| `DUEWRIGHT_EMAIL_HOST` | Your mail provider's outgoing (SMTP) server |
| `DUEWRIGHT_EMAIL_PORT` | `587` for most providers, or `465` |
| `DUEWRIGHT_EMAIL_USER`, `DUEWRIGHT_EMAIL_PASSWORD` | The sign-in for that server. Many providers want an app password here, not your usual one. |
| `DUEWRIGHT_EMAIL_FROM` | The address it comes from. Most providers only allow your own. |
| `DUEWRIGHT_EMAIL_TO` | Who gets it. Separate several addresses with commas. |

Start it with the new settings:

```bash
docker compose up -d
```

Send a test message:

```bash
docker exec duewright node dist/server/server/send-test-email.js
```

It says `Sent`, or what went wrong. The connection is always encrypted, except to a mail server on the same machine.

An install that started before 0.13.0 has an older `docker-compose.yml`. Download it again, as in the [install guide](install.md#3-add-the-two-settings-files), or the container never sees these settings.

### Calendar apps

People turn this on in the app, under **Settings**. No server setting is needed. Calendar apps read `/calendar/` followed by a long secret, without signing in. Keep these in mind:

- A proxy that asks for its own password stops calendar apps.
- A proxy's access log records the whole address. Treat that log as private.

## 8. When something is wrong

| What you see | Look at |
|---|---|
| "Can't reach your server" | Is Tailscale connected on the phone? Then, on the server: `tailscale status`, `docker compose ps` |
| It works on the server but not on the phone | `tailscale serve status`, and the access rules in the admin console |
| The container restarts again and again | `docker compose logs --tail 50` |
| "Too many wrong tries" at sign-in | Wait 15 minutes, or use a device that has signed in before. Resetting a password also ends the wait. The History in the app shows where the tries came from |
| "Too many sign-in tries at once" | Wait a minute. If nobody was signing in, check in the Tailscale admin console who can reach this machine. |
| "Backups have stopped" on the home screen, or the last good backup is more than a day old | `docker compose logs --tail 200`, then `df -h` for a full disk |
| Someone forgot their password | Run `docker exec duewright node dist/server/server/reset-password.js "Their name"` in the container. It prints a new password once and signs that person out everywhere. They sign in with it, then choose their own under Settings. It also turns off their two-factor sign-in. It works while the app is running and changes nothing else. |
| Someone lost their phone and their backup codes | The same command. It turns off two-factor sign-in for that person, who can then set it up again. |
| Codes from the authenticator app are refused | The server's or the phone's clock is wrong. Compare `date` on the server with the phone. |
| The Update button says the update did not work | `journalctl -u duewright-update --no-pager -n 50` |
| Pressing the Update button does nothing | `systemctl status duewright-update.path`. If it is not active, turn the button on again as in section 5 |
| Reminder emails do not arrive | Press **Send test** in the app, under Settings, Reminders by email. It says what is wrong. Failures are also in `docker compose logs --tail 50` |

## 9. Publish a new version

For the person who maintains the code.

1. In a pull request, change the version in `package.json` and add it to `CHANGELOG.md`. Merge it once it is approved.
2. Tag that commit `vX.Y.Z` and push the tag. GitHub tests it and puts the image in the registry.
3. Nothing changes on the server until someone presses the Update button or follows section 5.
