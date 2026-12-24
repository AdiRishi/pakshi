---
"@pakshi/cli": patch
---

A deployment no longer checks the stored data against the first release that a site was installed with. A record that uses a choice from a later release can't block it, and a unique rule from a later release stays on while a new Runtime starts.
