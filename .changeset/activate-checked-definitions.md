---
"@pakshi/cli": patch
---

Pakshi rechecks saved data before a release goes live, including on rollback. If a late edit leaves a required field empty or uses a block the candidate cannot render, the previous release stays live. Repair the entry by ID and retry. Interrupted checks resume in pages.
