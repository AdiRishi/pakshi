---
"@pakshi/cli": patch
---

`pakshi dev` restarts the Runtime only if the site's definition, modules, workflows or settings have changed. Before, saving any file that `pakshi.config.ts` imports cut off running requests with "Network connection lost". So did saving any file after the Runtime had refused the configuration.
