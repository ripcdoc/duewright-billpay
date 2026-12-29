# Run Duewright without Docker

For a server where Duewright runs as an ordinary user, with no Docker. The usual way is in the [server notes](server-notes.md). Everything there about phones, reminders and what to do when something is wrong also applies here.

You need Linux with systemd, a user account for Duewright, and a web server that passes visitors to it over HTTPS. Take a snapshot of the server first. Run one command at a time and read its result.

## 1. Node.js

As the account that owns Duewright, unpack Node.js 22.18 or newer into `~/node`, from [nodejs.org](https://nodejs.org/en/download). Check the download against the `SHASUMS256.txt` published beside it. This must print the version:

```bash
~/node/bin/node -v
```

## 2. Duewright

Put the version you want in place of `1.2.3`.

```bash
mkdir ~/duewright
```

```bash
curl -fL -o ~/duewright.tar.gz https://github.com/ripcdoc/duewright-billpay/archive/refs/tags/v1.2.3.tar.gz
```

```bash
tar -xzf ~/duewright.tar.gz -C ~/duewright --strip-components=1
```

```bash
cd ~/duewright
```

```bash
export PATH="$HOME/node/bin:$PATH"
```

```bash
npm ci --ignore-scripts
```

```bash
npm run build
```

```bash
mkdir -m 700 ~/duewright-data
```

## 3. Start it by itself

```bash
mkdir -p ~/.config/systemd/user
```

```bash
cp ~/duewright/scripts/without-docker/duewright.service ~/.config/systemd/user/
```

As **root**, let this account's programs run while nobody is signed in. Put the account's name in place of `NAME`:

```bash
loginctl enable-linger NAME
```

Back as the account that owns Duewright:

```bash
export XDG_RUNTIME_DIR=/run/user/$(id -u)
```

```bash
systemctl --user daemon-reload
```

```bash
systemctl --user enable --now duewright
```

This must print `{"status":"ok"}`:

```bash
curl http://127.0.0.1:8091/healthz
```

Then point the web server at `http://127.0.0.1:8091`. It must set `X-Forwarded-Proto` to `https`. **Make the first account before the address can be reached from the internet,** because whoever opens a new Duewright first can claim it.

## 4. Update

Copy the script to its place once. Later updates replace it by themselves.

```bash
cp ~/duewright/scripts/without-docker/update-duewright ~/update-duewright
```

Read `CHANGELOG.md` for the new version, take a snapshot, then:

```bash
~/update-duewright 1.2.3
```

It builds the new version while the old one keeps running, copies the data, and switches. If the new version does not start, it puts the old one and its data back.

### The Update button

This lets anyone who can sign in to Duewright install a new version from the version number at the bottom of any page, or **Settings, About**. It is off until you turn it on:

```bash
~/update-duewright --enable-button
```

Pressing the button only leaves a version number in `~/duewright-data/update`. A separate service sees it and runs the script above. The app accepts only the newest published release, and the script refuses anything that is not a newer version number. The button cannot take a snapshot of the server.

To take it away again:

```bash
~/update-duewright --disable-button
```

### Disk space

Every update keeps the old version and a copy of the data in `~/duewright-updates`. After an update that worked, older ones are cleared out:

- The newest 3 updates stay whole.
- Older ones lose the old program, which can be downloaded again, and keep their copy of the data.
- That copy is deleted once it is more than 90 days old.

Folders with any other name are never touched. To keep an update for good, rename its folder. See how much it all uses:

```bash
du -sh ~/duewright-updates/*
```

The clearing starts with the second update after 0.17.0, because each update runs the script that came with the version before it.

### Go back

An older version cannot open a database that a newer one has upgraded, so the version and its data go back together. Stop Duewright, move `~/duewright` and `~/duewright-data/duewright.db*` aside, then copy `old` and the files in `old-data` from the update's folder into their places, and start it. Anything recorded since the update is only in the files you moved aside.

## When something is wrong

| What you see | Look at |
|---|---|
| The button says the update did not work | `journalctl --user -u duewright-update`, and `build.log` in the newest folder in `~/duewright-updates` |
| Pressing the button does nothing | `systemctl --user status duewright-update.path` |
| Duewright does not answer | `systemctl --user status duewright` |
