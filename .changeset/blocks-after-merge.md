---
"@pakshi/cli": patch
---

Keep Pakshi's corrections to a copied block after a Git merge that took the newer `pakshi.blocks.json` but the older file. `npx pakshi update` reported the block as current, and a later update removed the corrections. It now leaves the file alone and explains how to continue.
