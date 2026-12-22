#!/usr/bin/env bash
set -euo pipefail
node_modules/.bin/tsc --ignoreConfig --target es2023 --module esnext --skipLibCheck --strict --outDir build/commits commits/site.ts
pgbin="$PWD/node_modules/@embedded-postgres/linux-x64/native/bin"
root=$(mktemp -d /tmp/pakshi-migration-db.XXXXXXXX)
cleanup() {
  if [[ -f "$root/db/postmaster.pid" ]]; then
    "$pgbin/pg_ctl" -D "$root/db" -m fast -w stop >/dev/null
  fi
  rm -rf "$root"
}
trap cleanup EXIT
"$pgbin/initdb" -A trust -D "$root/db" --locale=C --encoding=UTF8 -U researcher >/dev/null
"$pgbin/pg_ctl" -D "$root/db" -l "$root/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$root'" -w start >/dev/null
PAKSHI_TEST_SOCKET="$root" node --test *.test.mjs
