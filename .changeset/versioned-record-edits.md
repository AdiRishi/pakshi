---
"pakshi": patch
---

Pass a saved record or `{ id, version }` to `update` on a collection or in a batch to keep earlier selections and multi-currency amounts when replacing nested values. If someone else changed the record, the write fails with `condition`. Reload the record and reconcile the changes before saving again.
