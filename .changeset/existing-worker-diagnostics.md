---
"@pakshi/cli": patch
---

Report when an existing Worker calls `withPakshi` but exports the original handler. Run the Worker and check `/pakshi/release` to verify the integration.

`pakshi add` and `pakshi generate` now report whether they created, refreshed or kept `src/pakshi.gen.ts`. Both commands refuse to overwrite an unrelated file at that path.
