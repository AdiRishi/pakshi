---
"pakshi": minor
"@pakshi/content": minor
"@pakshi/data-runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Give a field a `default`, such as `select(["booked", "cancelled"], { required: true, default: "booked" })`. New records can leave it out, and Studio fills it into the form. When a release adds a required field with a default, existing records get the default.

Add a condition to a unique rule with `unique: [{ fields: ["dentist", "startsAt"], when: { status: ["booked", "arrived"] } }]`. A cancelled appointment then frees its time.
