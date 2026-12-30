---
"@pakshi/cli": patch
---

Pakshi now refuses a write from another release if the live site would read a missing required value inside a record or a block it can no longer display. Nested defaults and saved choices still work.
