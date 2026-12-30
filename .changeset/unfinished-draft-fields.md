---
"pakshi": patch
---

Draft reads now reflect unfinished fields inside groups, list items, blocks and formatted text. Check for `null` before using a draft value, even if publication requires it. Lists and blocks always return arrays, so you can loop over them directly.
