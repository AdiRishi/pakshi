---
"pakshi": patch
"@pakshi/cli": patch
---

Use `get` to read a top-level transcript. Lists, draft lists and included products omit it. A transcript with `from` can be `null` after staff replace the source file. Check it before reading the captions. Required transcripts without a source still return their text on published entries.
