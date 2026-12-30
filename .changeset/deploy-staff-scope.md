---
"@pakshi/cli": patch
---

Pakshi checks that the Runtime can enforce staff restrictions before replacing a Worker or switching visitors to a release. If the live Runtime cannot report its status, retry when it answers or deploy a Runtime that supports `staffScope`. This release still cannot activate scoped sites.
