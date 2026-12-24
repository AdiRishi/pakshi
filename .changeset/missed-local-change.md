---
"@pakshi/cli": patch
---

`pakshi dev` now uses the last version of `.dev.vars` and `cloudflare.config.ts` even if you save again while the site restarts. Before, the site could keep the earlier values until the next save.
