---
"pakshi": minor
"@pakshi/cli": minor
"@pakshi/staff": minor
---

Register typed `checkout.paid` handlers, time-zone schedules, and discount hooks in `defineSite`. Add the private methods shown by `pnpm exec pakshi docs` to your Site Worker. Each delivery gets a fresh SDK without a visitor session.

Use the staff client's `jobs.list`, `jobs.trigger`, and `jobs.retry` methods to inspect deliveries, run a schedule by hand, and retry a failure. Managed previews skip automatic runs. If your standalone Runtime predates site callbacks, run `pakshi upgrade` before deploying them.
