---
"@pakshi/cli": patch
"@pakshi/module": patch
"create-pakshi": patch
---

Update the packages that Pakshi and new sites use. If your site has a module of its own that imports Effect, install `effect@4.2.3` with this version of `@pakshi/module`.

When an app's `index.html` hides the pages of Pakshi, the warning in `vite dev` now also names `runWorkerFirst`, the setting in `cloudflare.config.ts`.
