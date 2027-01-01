---
"@pakshi/cli": patch
---

When the Runtime can't record usage or measure stored files, its log now gives the kind of error and where it happened. It used to say only that the reading failed. The log still leaves out the error's message, which can contain saved data.
