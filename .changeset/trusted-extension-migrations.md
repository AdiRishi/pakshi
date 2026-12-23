---
"@pakshi/runtime": minor
"@pakshi/cli": minor
---

Trusted D1 modules can declare numbered migrations in `defineRuntimeModule`. The Runtime checks the installed history for every enabled extension, then applies each change once before the module's initializer runs. Site options cannot supply migration statements.
