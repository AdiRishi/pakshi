---
"pakshi": minor
"@pakshi/cli": minor
---

Read, filter, and page through a signed-in visitor's private records. Mark individual fields editable and use `ifVersion` to protect owner edits and staff decisions. Use `createIfAbsent` to preserve later edits on a retry. Collections can omit staff fields.

Upgrade the Runtime before using the new methods or query options. On managed hosting, update the SDK gateway too. Existing `list(cursor)` calls still work. Restart pagination and reload open records after upgrading because the Runtime now signs cursors and versions.
