---
"@pakshi/cli": patch
---

Pakshi now refuses a draft update that would erase a private field omitted from a group, list item or block. Read the draft with `withPrivate: true` before editing the whole value. To clear a private field in an unfinished draft, send `null` for it.

Record updates also protect private fields inside groups in formatted text blocks.
