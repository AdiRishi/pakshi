---
"@pakshi/cli": patch
---

During a rollout, records saved by a different site version must still supply the values the live release requires. This includes a new version serving visitors before activation. Pakshi checks the whole batch before committing it and accepts existing values and live defaults.
