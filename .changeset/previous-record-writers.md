---
"@pakshi/cli": patch
---

An older site release can no longer save a record that lacks a required scalar value in the live release. Pakshi checks the whole batch before committing it and accepts existing values and live defaults.
