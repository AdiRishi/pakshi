---
"@pakshi/cli": patch
---

When a text field becomes an email field, Pakshi now lowercases addresses saved by older site versions during the rollout. The live site can find those records and form submissions immediately and reject duplicate addresses on unique fields.
