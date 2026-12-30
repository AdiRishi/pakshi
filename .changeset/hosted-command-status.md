---
"@pakshi/cli": patch
"pakshi": patch
---

On Pakshi Cloud, `secret delete` and `destroy` now report success with just the corresponding delete permission. `destroy` prints the deletion deadline while the site goes offline. The CLI checks access to site status before starting a rollback or rewind so a missing permission leaves the release and records unchanged.
