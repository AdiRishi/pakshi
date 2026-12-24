---
"pakshi": minor
"@pakshi/content": minor
"@pakshi/content-runtime": minor
"@pakshi/data-runtime": minor
"@pakshi/runtime": patch
"@pakshi/staff": minor
"create-pakshi": minor
"@pakshi/cli": minor
---

Give a field a `default`, such as `select(["booked", "cancelled"], { required: true, default: "booked" })`. New records can leave it out, and Studio fills it into the form. When a release adds a required field with a default, existing records get the default. Reads, filters, ordering and unique rules all treat a missing value as the default.

Add a condition to a unique rule with `unique: [{ fields: ["dentist", "startsAt"], when: { status: { booked: true, arrived: true, cancelled: false } } }]`. A cancelled appointment then frees its time, and an option added later must be decided before the site builds.

Include a published entry with a record, as in `include: { dentist: true }`. The result is what a visitor could see, or `null`. Filter with `{ contains: "text" }` and `{ empty: true }`.

A new reference to a published entry is `invalid` unless that entry is published. Later pages of a long list no longer read every record before them.

Every action receives a `key` that stays the same when staff repeat a run whose reply was lost. Pass it to `createIfAbsent`. Set `record: false` on an `action` that starts from no record, such as one that books an appointment. Studio shows it above the list.

In Studio, staff can filter and order the list by any plain field and open today's records in time order. The address keeps the filters. A wide window shows one row for each record. They can choose published entries without access to Content.
