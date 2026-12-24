---
"@pakshi/cli": patch
---

`pnpm build` and `pakshi deploy` now refuse a site that has jobs, hooks or staff actions but no `pakshi` method in `src/worker.ts`. Such a site used to go online, and then every job failed in the background. Only `pnpm check` noticed.
