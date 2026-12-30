---
"@pakshi/cli": patch
"pakshi": patch
---

Pakshi stores a compressed private copy of ordinary email for 31 days. Set `email.archiveDays` to a whole number of days or use `0` to turn off copies. Sensitive messages and links that could grant access stay out of the archive. Backups omit the private copies.
