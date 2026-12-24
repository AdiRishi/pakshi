---
"@pakshi/runtime": minor
"@pakshi/staff": minor
"pakshi": minor
"@pakshi/cli": minor
---

Modules can store private files with `Files`, read the operator's settings with `Secrets`, and limit abuse with `Limiter`. A deployment passes on every `PAKSHI_<MODULE>_<NAME>` variable for the site's modules, and stops with the setting's name if one is missing.

Declare staff downloads and uploads in `staffHttp`, and link to them with `staff.moduleUrl`. A staff operation can accept any one of several permissions. A job can fail for good with `JobRefused`, tell its module when the queue gives up, and be run again with `jobs.retry`.

Sign or encrypt with `Secrets.key(name)`, a key that Pakshi makes for the module and keeps out of the database. Check a request's address with `Environment.serves(origin)`.

Pass the visitor's `address` to `createClient` so that modules can limit abuse by IP address. A module sees an IPv6 visitor as their `/64` network.

Set `requiredFiles` to a query for the files a module's rows need, so a backup can report a missing one.

Set `runInPreviews` on a module's schedule that only looks after its own data. Other schedules still wait for staff to start them in a preview.
