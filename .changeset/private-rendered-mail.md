---
"@pakshi/cli": patch
"pakshi": patch
---

Pakshi stores a compressed private copy of ordinary email for 31 days. Set `email.archiveDays` to a whole number of days or use `0` to turn off copies. Copies of order and payment emails keep the wording and mark where Pakshi removed private links. Pakshi skips sensitive messages and any email with links it cannot safely remove. Backups omit the private copies.
