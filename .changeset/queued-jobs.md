---
"@pakshi/runtime": minor
"pakshi": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Run `on`, `schedule`, `action` and `defineDiscount` handlers from the second argument of `defineSite`. Each one receives the whole site client. Add the single `pakshi` method shown by `pnpm exec pakshi docs` to your Site Worker.

Background work runs on Cloudflare Queues. A deployment creates a queue and a dead-letter queue. A failed job runs again after 20 seconds, and each later wait is twice as long, for almost six hours. A job that fails for good keeps its error until staff try it again in Studio or with `staff.jobs`.

Declare workflows in `defineSite` to start and signal them from site code with `site.workflows`.
