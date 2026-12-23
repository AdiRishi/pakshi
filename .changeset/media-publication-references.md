---
"@pakshi/content-runtime": patch
"@pakshi/media-runtime": minor
---

Media now prepares live image references for Content through `@pakshi/media-runtime/references`. Publishing or withdrawing a translation still updates image access in the same D1 batch. Existing databases need no migration.
