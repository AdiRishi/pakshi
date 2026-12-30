---
"@pakshi/cli": patch
---

Keep events and direct webhooks separate when a handler sends identical data with different `once` keys. Reusing a key for the same event or webhook still sends only the first message.
