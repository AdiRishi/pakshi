---
"pakshi": minor
"@pakshi/content": minor
"@pakshi/data-runtime": minor
"@pakshi/staff": minor
"create-pakshi": minor
"@pakshi/cli": minor
---

Give a field a `default`, such as `select(["booked", "cancelled"], { required: true, default: "booked" })`. New records can leave it out, and Studio fills it into the form. When a release adds a required field with a default, existing records get the default.

Add a condition to a unique rule with `unique: [{ fields: ["dentist", "startsAt"], when: { status: ["booked", "arrived"] } }]`. A cancelled appointment then frees its time.

Include a published entry with a record, as in `include: { dentist: true }`. The result is what a visitor could see, or `null`. Filter with `{ contains: "text" }` and `{ empty: true }`.

Set `record: false` on an `action` that starts from no record, such as one that books an appointment. Studio shows it above the list.

In Studio, staff can filter and order the list by any plain field and open today's records in time order. The address keeps the filters. They can choose published entries without access to Content.
