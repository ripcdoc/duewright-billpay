#!/usr/bin/env bash
# Runs the Docker updater for real: good, broken and refused updates, then puts everything away. Needs root for the same reason the updater does.
# Usage: sudo scripts/check-update.sh IMAGE:TAG
set -euo pipefail
cd "$(dirname "$0")/.."
base="$1" name=duewright-update-check stack="$(mktemp -d)" build="$(mktemp -d)"
data="$stack/data" log="$build/log"
finish() {
  code=$?
  [ "$code" -eq 0 ] || { echo "FAILED"; cat "$log" 2> /dev/null; }
  (cd "$stack" && docker compose down -v > /dev/null 2>&1) || true
  docker image ls --format '{{.Repository}}:{{.Tag}}' "$name" | xargs -r docker image rm > /dev/null
  [ -z "${units:-}" ] || rm -f /etc/systemd/system/duewright-update.{path,service}
  rm -rf "$stack" "$build"
  exit "$code"
}
trap finish EXIT
ok() { echo "✓ $1"; }

# The same app under other version numbers. The broken one changes the database first, as a failed upgrade would.
for version in 1.0.0 1.1.0 1.2.0 1.3.0 1.4.0 1.4.1 1.5.0; do
  { echo "FROM $base"
    echo 'USER root'
    echo "RUN sed -i 's/\"version\": \"[^\"]*\"/\"version\": \"$version\"/' package.json"
    echo 'USER node'
    [ "$version" != 1.3.0 ] || echo 'CMD ["sh", "-c", "echo upgraded >> /data/duewright.db; sleep 1; exit 1"]'
  } > "$build/Dockerfile"
  docker build -q -t "$name:$version" "$build" > /dev/null
done

install -d -m 700 -o 1000 -g 1000 "$data"
cp docker-compose.yml scripts/docker/update-duewright "$stack/"
sed -e "s/^DUEWRIGHT_IMAGE=.*/DUEWRIGHT_IMAGE=$name/" -e 's/^DUEWRIGHT_VERSION=.*/DUEWRIGHT_VERSION=1.0.0/' -e "s/^DUEWRIGHT_PUBLISHED_PORT=.*/DUEWRIGHT_PUBLISHED_PORT=${PORT:-18081}/" .env.example > "$stack/.env"
chmod 600 "$stack/.env"
cd "$stack"
url="http://127.0.0.1:${PORT:-18081}"
docker compose up -d > /dev/null 2>&1
for _ in $(seq 30); do ! curl -fs "$url/healthz" > /dev/null || break; sleep 1; done
curl -fs -X POST "$url/api/setup" -H 'content-type: application/json' -H 'x-duewright: 1' -d '{"name":"Alex","password":"an invented password"}' > /dev/null
install -d -m 700 -o 1000 -g 1000 "$data/update"

running() { docker exec duewright node -p 'require("/app/package.json").version'; }
has_records() { test "$(curl -fs "$url/api/status")" = '{"needsSetup":false}'; }
is_now() { test "$(running)" = "$1"; grep -qx "DUEWRIGHT_VERSION=$1" .env; has_records; }
# Asks the way the app does, then says how it ended.
ask() {
  printf '%s\n' "$1" > "$data/update/request"
  chown 1000:1000 "$data/update/request"
  set +e; bash update-duewright --requested > "$log" 2>&1; code=$?; set -e
  test ! -e "$data/update/request"
}
state() { node -p 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); `${r.version} ${r.state}`' "$data/update/result"; }

ask 1.1.0; test "$code" = 0; is_now 1.1.0; test "$(state)" = '1.1.0 done'
test "$(stat -c '%a %u' .env)" = '600 0'; test "$(stat -c %u "$data/update/result")" = 1000
test -s "$(echo "$data"/before-updates/*-to-1.1.0/old-data/duewright.db)"
ok 'A requested version is installed, with a copy of the data from before'

started="$(docker inspect -f '{{.State.StartedAt}}' duewright)"
for text in 1.1.0 1.0.0 '$(touch hacked)' '1.2.0;touch hacked' '../../x' ''; do ask "$text"; test "$code" = 1; done
test ! -e hacked; test ! -e "$data/hacked"; test ! -e "$data/update/hacked"
ok 'Anything that is not a newer version number is refused'

ask 1.9.0; test "$code" = 1; grep -q 'could not be downloaded' "$log"; test "$(state)" = '1.9.0 failed'; is_now 1.1.0
test "$(docker inspect -f '{{.State.StartedAt}}' duewright)" = "$started"
ok 'A version that cannot be downloaded changes nothing'

# The app owns its data folder, so these links are the worst it could leave there.
echo untouched > "$build/victim"; chmod 600 "$build/victim"
ln -s "$build/victim" "$data/update/result.new"
ask 1.2.0; test "$code" = 1; is_now 1.1.0
ln -s "$build/victim" "$data/update/request"
set +e; bash update-duewright --requested > "$log" 2>&1; code=$?; set -e
test "$code" = 1; test "$(cat "$build/victim")" = untouched
rm -f "$data/update/result.new" "$data/update/request-taken"
ok 'Links left by the app do not reach files outside its folder'

ask 1.3.0; test "$code" = 1; grep -q 'Version 1.1.0 is running again' "$log"; test "$(state)" = '1.3.0 failed'; is_now 1.1.0
grep -q upgraded "$data"/before-updates/*-to-1.3.0/failed-data/duewright.db
ok 'A version that does not start is undone, and the data is as it was'

sed -i 's/^    image: .*/    image: '"$name"':1.1.0/' docker-compose.yml
ask 1.2.0; test "$code" = 1; grep -q 'does not use DUEWRIGHT_VERSION' "$log"; is_now 1.1.0
sed -i 's/^    image: .*/    image: ${DUEWRIGHT_IMAGE}:${DUEWRIGHT_VERSION}/' docker-compose.yml
ok 'A version written into docker-compose.yml is noticed before anything stops'

copies="$data/before-updates"
copy() { local folder; for folder in "$@"; do install -d -o 1000 -g 1000 "$copies/$folder"; done; }
copy 2020-01-01-000000-to-0.1.0 2020-01-02-000000-to-0.1.1 2020-01-03-000000-to-0.1.2 2019-mine
ask 1.3.0; test "$code" = 1; test -e "$copies/2020-01-01-000000-to-0.1.0"
bash update-duewright 1.4.0 > "$log" 2>&1; is_now 1.4.0
# Four real ones by now, so the newest of the old ones is the fifth.
test "$(ls "$copies" | grep -E '^20(19|20)-' | tr '\n' ' ')" = '2019-mine 2020-01-03-000000-to-0.1.2 '
ok 'Only after an update that worked, old copies are cleared, but not the newest five or anything else'
test "$(docker image ls --format '{{.Tag}}' "$name" | sort | tr '\n' ' ')" = '1.1.0 1.2.0 1.3.0 1.4.0 1.4.1 1.5.0 '
recent="$(date -d '80 days ago' +%Y-%m-%d)"
copy "$recent-000000-to-0.2.0" "$recent-000001-to-0.2.1"
bash update-duewright 1.4.1 > "$log" 2>&1; is_now 1.4.1
test ! -e "$copies/2020-01-03-000000-to-0.1.2"; test -e "$copies/$recent-000000-to-0.2.0"; test -e "$copies/2019-mine"
ok 'A copy less than 90 days old stays, however many there are'
ok 'It also works by hand, and older downloads are cleared'

# On GitHub only, because it sets up a service on the machine it runs on.
if [ -n "${CI:-}" ]; then
  units=yes
  rmdir "$data/update" 2> /dev/null || mv "$data/update" "$data/update-before"
  bash update-duewright --enable-button > "$log" 2>&1
  test "$(stat -c '%a %u' "$data/update")" = '700 1000'
  docker exec duewright sh -c 'echo 1.5.0 > /data/update/request'
  for _ in $(seq 60); do test ! -e "$data/update/result" || test "$(state)" != '1.5.0 done' || break; sleep 1; done
  journalctl -u duewright-update --no-pager > "$log" 2>&1
  is_now 1.5.0; test "$(state)" = '1.5.0 done'
  docker exec duewright sh -c 'echo nonsense > /data/update/request'
  for _ in $(seq 10); do test -e "$data/update/request" || break; sleep 1; done
  systemctl is-active --quiet duewright-update.path
  bash update-duewright --disable-button > "$log" 2>&1
  test ! -e "$data/update"
  if systemctl is-active --quiet duewright-update.path; then exit 1; fi
  ok 'The service picks up a request made inside the container, and can be turned off'
fi
