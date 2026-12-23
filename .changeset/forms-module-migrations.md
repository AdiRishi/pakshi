---
"@pakshi/forms-runtime": patch
---

Forms records each numbered schema change in D1. A retry resumes after the last committed change. Upgrading an existing inbox preserves receipts, locales and staff marks. If a recorded change differs from the installed Runtime, initialization stops and identifies the migration.
