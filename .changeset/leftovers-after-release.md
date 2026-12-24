---
"@pakshi/cli": patch
---

A deployment whose release is live now succeeds even if it can't delete something that the release replaced. It lists what is left, and the next deployment tries again. A deployment that can't finish setting up the job queue still fails.
