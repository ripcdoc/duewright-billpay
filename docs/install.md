# Install Duewright

This starts from an empty Linux machine and ends with Duewright on your phone. Allow about an hour.

You will have:

- one container, running as an ordinary user, reachable only from its own machine
- private HTTPS through Tailscale, for the people you choose
- one data folder that holds the database and its nightly backups

## Before you start

| You need | Why |
|---|---|
| A Linux machine, virtual machine or LXC container with 1 GB of memory and 8 GB of disk | Runs Duewright. These steps use Debian. |
| A Tailscale account, with Tailscale on each phone and computer that will use the app | Private access and HTTPS |
| A second place for backups, on different hardware | A backup on the same disk is lost with it |

Run each command on its own and check its result before the next one. Commands are for `root`.

## 1. Install Docker

```bash
curl -fsSL https://get.docker.com -o get-docker.sh
```

```bash
sh get-docker.sh
```

Check it. This should print a version, not an error:

```bash
docker compose version
```

**On Proxmox:** in an unprivileged LXC container, Docker needs the `nesting` and `keyctl` features, and Tailscale needs the TUN device. The [server notes](server-notes.md#1-create-the-container) show how.

## 2. Make the folders

```bash
mkdir -p /opt/stacks/duewright/data
```

The app runs as user 1000, so the data folder must belong to that user:

```bash
chown 1000:1000 /opt/stacks/duewright/data
```

Nobody else on the machine needs to read it:

```bash
chmod 700 /opt/stacks/duewright/data
```

## 3. Add the two settings files

Go to the folder, and stay in it for the next steps:

```bash
cd /opt/stacks/duewright
```

Download the two files:

```bash
curl -fsSLO https://raw.githubusercontent.com/ripcdoc/duewright-billpay/main/docker-compose.yml
```

```bash
curl -fsSL https://raw.githubusercontent.com/ripcdoc/duewright-billpay/main/.env.example -o .env
```

```bash
chmod 600 /opt/stacks/duewright/.env
```

The settings work as they are. To change one, such as the port, open the file:

```bash
nano /opt/stacks/duewright/.env
```

| Setting | Meaning |
|---|---|
| `DUEWRIGHT_IMAGE` | The image, without a version |
| `DUEWRIGHT_VERSION` | The exact version to run. It never updates by itself. The Update button changes it for you. |
| `DUEWRIGHT_PUBLISHED_PORT` | The port on this machine, 8080 unless something else uses it |
| `DUEWRIGHT_DATA` | The data folder. `./data` is the one made in step 2. |
| `DUEWRIGHT_NTFY_…` | Phone reminders. Leave empty to keep them off. |
| `DUEWRIGHT_EMAIL_…` | [Reminders by email](server-notes.md#reminders-by-email). Leave empty. People set this up in the app. |
| `DUEWRIGHT_UPDATE_CHECK` | Write `off` to stop the daily look for a newer version |

## 4. Start it

```bash
docker compose up -d
```

Wait about 15 seconds, then check it:

```bash
curl http://127.0.0.1:8080/healthz
```

That should print `{"status":"ok"}`. If it does not, read the log:

```bash
docker compose logs --tail 50
```

| The log says | Do this |
|---|---|
| `unable to open database file` or `EACCES` | The data folder does not belong to user 1000. Repeat the `chown` in step 2. |
| `port is already allocated` | Something else uses port 8080. Change `DUEWRIGHT_PUBLISHED_PORT` in `.env`, start it again, and use that port in step 5 too. |
| `Set both DUEWRIGHT_NTFY_SERVER and DUEWRIGHT_NTFY_TOPIC` | Fill in both, or empty both |
| `Set DUEWRIGHT_EMAIL_HOST, DUEWRIGHT_EMAIL_FROM and DUEWRIGHT_EMAIL_TO` | Fill in all three, or empty all three |

## 5. Turn on private HTTPS

Phones only install a web app over HTTPS. Tailscale provides it without opening anything to the internet.

1. In the Tailscale admin console, open **DNS**. Turn on **MagicDNS**, then **HTTPS Certificates**.
2. HTTPS certificates are listed in a public log, so the machine's name becomes public. Before you turn them on, give the machine a name that says nothing about you.
3. Install Tailscale on this machine:

```bash
curl -fsSL https://tailscale.com/install.sh -o install-tailscale.sh
```

```bash
sh install-tailscale.sh
```

```bash
tailscale up
```

Open the link it prints and approve the machine. Then share the app inside your tailnet:

```bash
tailscale serve --bg 8080
```

It prints an address like `https://machine.your-tailnet.ts.net`. This is the address everyone uses.

**Never use `tailscale funnel`, port forwarding or a public address for this app.**

In the admin console's access rules, allow only the people who pay the bills to reach this machine.

## 6. Create the first account

Do this straight away: until the first account exists, whoever opens the address first can create it.

1. Open the address on a device with Tailscale running.
2. Enter your name and a password of at least 10 characters.
3. Follow the setup steps, with [Getting started](getting-started.md) beside you.

Add the other person under **Settings**. Each person can also turn on **Two-factor sign-in** there. Do that if anyone outside your home could reach the address.

## 7. Put it on your phone and computer

| Device | How |
|---|---|
| iPhone or iPad | In Safari: Share, then **Add to Home Screen** |
| Android | In Chrome: the menu, then **Add to Home screen** or **Install app** |
| Computer | In Chrome or Edge: the install icon in the address bar |

Tailscale must be connected whenever the app is used. If it is not, the app says "Can't reach your server".

## 8. Before you rely on it

- [ ] Copy backups to other hardware every night.
- [ ] Restore one, to prove it works.
- [ ] Run a practice session.
- [ ] If you like, [set up the Update button](server-notes.md#set-up-the-update-button), so new versions can be installed from inside the app.

The [server notes](server-notes.md) cover the first two.
