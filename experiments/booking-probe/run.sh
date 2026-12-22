#!/usr/bin/env bash
set -euo pipefail
pgbin="$PWD/node_modules/@embedded-postgres/linux-x64/native/bin"
root=$(mktemp -d /tmp/booking-db.XXXXXXXX)
cleanup() {
  if [[ -f "$root/db/postmaster.pid" ]]; then
    "$pgbin/pg_ctl" -D "$root/db" -m fast -w stop >/dev/null
  fi
  rm -rf "$root"
}
trap cleanup EXIT
"$pgbin/initdb" -A trust -D "$root/db" --locale=C --encoding=UTF8 -U researcher >/dev/null
"$pgbin/pg_ctl" -D "$root/db" -l "$root/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$root'" -w start >/dev/null
node probe.ts "$root"
