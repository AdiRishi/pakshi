---
"@pakshi/cli": patch
"pakshi": patch
---

Pakshi checks that the Runtime can enforce staff restrictions before replacing a Worker or switching visitors to a release. If the live Runtime cannot report its status, Pakshi can still repair a site it knows has no restrictions. Otherwise, retry when the Runtime answers or deploy a Runtime that supports `staffScope`. Before adding the first restriction to an existing site, deploy its current unscoped definition with a capable Runtime. Wait for that release to go live, then deploy the restriction. This release still cannot activate scoped sites.
