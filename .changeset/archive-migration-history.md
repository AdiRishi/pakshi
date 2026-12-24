---
"@pakshi/cli": patch
---

D1 backups preserve the checksum of every installed module migration. An export that omits the history fails before the CLI writes the finished archive.
