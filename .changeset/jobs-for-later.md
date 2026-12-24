---
"@pakshi/runtime": minor
---

Save a job for a later time with `jobs.save(job, payload, { at })`. Saving again under the same `key` replaces a job that has not been sent, and no longer loses it if the earlier copy is on its way. The handler should read the current record, because the queue can deliver an older copy last.
