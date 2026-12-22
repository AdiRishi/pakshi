---
name: verify-pakshi-sdk
description: Drive the existing Pakshi site SDK experiment as a site developer. Check the course API, form revisions or checkout using the local example and retain a transcript.
---

# Verify the Pakshi SDK experiment

Read the [feature index](features/README.md). Run the relevant recipes in one Bash session. This lab has no deployed CLI, Studio, browser UI, email or real payments. It exercises the library and Vite module runner.

## Launch

Start in the directory containing this experiment's `dev.mjs` and `pnpm-lock.yaml`. Use Node 26 and pnpm 12. Each run uses its own source copy and in-memory data. No ports, sign-in, secrets or database migrations are required.

```bash
set -euo pipefail
test -f example/src/card.ts
evidence=$(mktemp -d "${TMPDIR:-/tmp}/pakshi-sdk-proof.XXXXXXXX")
work=$(mktemp -d "${TMPDIR:-/tmp}/pakshi-sdk-work.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
printf 'Proof directory: %s\n' "$evidence"
export pnpm_config_store_dir=$(pnpm store path)
cp -R package.json pnpm-lock.yaml dev.mjs contracts.mjs dynamic-{cart,form}.mjs example "$work/"
cd "$work"
pnpm install --frozen-lockfile > "$evidence/install.log" 2>&1
```

## Doctor

Run this before driving a feature and again if the field names look wrong. Check the actual field types, including the decoded date. The command starts the local host, reads its guide and closes it.

```bash
test "$PWD" = "$work"
pnpm run docs | tee "$evidence/doctor.log"
grep -Fq 'courses.title (string)' "$evidence/doctor.log"
grep -Fq 'courses.startsAt (Date)' "$evidence/doctor.log"
```

## Drive

Run the Bash block in each relevant feature file. Each block starts fresh. Check the input and read the resulting state through the SDK. For an edit that changes the expected behaviour, state the new expectation first and adapt the recipe to the approved change. Record a failure if the intended result is absent.

## Evidence

Keep the doctor log and feature transcripts under the printed proof directory. Report what was exercised and the limitations of the in-memory host. A script exit alone cannot establish that a booking was saved or a payment settled.

## Cleanup

Every Vite caller must close the host in `finally`. Remove only the copy created by this run. The exit trap covers failures.

```bash
cd /
rm -rf -- "$work"
trap - EXIT
test ! -e "$work"
test -s "$evidence/doctor.log"
ls -l "$evidence"
```
