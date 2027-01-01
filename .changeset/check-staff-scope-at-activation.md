---
"@pakshi/cli": patch
---

Pakshi checks staff record access before switching releases, including rollbacks. On an existing site, deploy a compatible Runtime with the current definition first. When a deployment asks for review, have a staff administrator approve the proposed access in the live Studio, then retry the deployment.
