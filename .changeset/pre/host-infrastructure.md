---
"@pakshi/cli": patch
---

`pakshi host` now provisions the hosting Workers, storage, dispatch namespaces, DNS, routes and email through Alchemy. Each installation has its own state Worker and needs Secrets Store edit access. Use `pakshi infra upgrade` to preview a state upgrade.
