---
"@pakshi/cli": patch
---

Studio can list and update private records after you rename the Site Worker in `cloudflare.config.ts`. Local development and built previews use the Worker that Cloudflare registered for that run.

`pnpm check` now calls `staffAction` with an empty list for each private collection. It reports missing handlers and invalid replies without saving records or applying a staff choice.

`pnpm exec pakshi docs` shows how to add Auth from the local kit, define private records, implement the Site Worker's `staffAction` method and deploy to your Cloudflare account.
