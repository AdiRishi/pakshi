---
"@pakshi/cli": patch
"pakshi": patch
---

Each site on Pakshi Cloud now belongs to one organization. Use Organizations in the console to manage membership. Run `pakshi transfer` with the receiving organization's name. The transfer API and the release field in `pakshi info --json` now use `organization` instead of `team`.
