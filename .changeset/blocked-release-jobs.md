---
"@pakshi/cli": patch
---

Deployment now checks whether a release can run the jobs it would wake. A missing handler stops the switch and leaves the current release online.
