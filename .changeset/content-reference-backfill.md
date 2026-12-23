---
"@pakshi/content-runtime": minor
---

Hosts can use `@pakshi/content-runtime/backfill` to fill a shared draft reference in small batches. The first batch pins the transformation's Worker revision. Concurrent edits are retried, and missing or ambiguous matches pause for staff review. Published and scheduled revisions stay unchanged.
