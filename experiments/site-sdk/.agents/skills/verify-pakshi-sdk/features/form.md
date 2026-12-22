# Finish a form after the questions change

## Sub-features

Publish, open, preserve a draft through a stale submission, and resubmit with the new answer.

## How to get to it (user POV)

Use the form module as a site developer. Open a one-question form, then let an editor add a required question while the visitor is typing.

## Driving it with Node

```bash
node --input-type=module <<'JS' | tee "$evidence/form.log"
import assert from "node:assert/strict"
import { form } from "./dynamic-form.mjs"
const booking = form(["text", "choice"])
const name = { id: "name", label: "Name", required: true, kind: "text" }
booking.publish([name])
const draft = { revision: booking.open().revision, answers: { name: "Priya" } }
booking.publish([name, { id: "location", label: "Where?", kind: "choice", required: true, options: ["Online", "Pune"] }])
const result = booking.submit(draft)
console.log("Initial draft", draft, "Response", result)
assert.equal(result.status, "changed")
const accepted = booking.submit({ revision: result.form.revision, answers: { ...draft.answers, location: "Pune" } })
console.log("Resubmitted", accepted)
assert.deepEqual(accepted, { status: "accepted", answers: { name: "Priya", location: "Pune" } })
JS
```

## Gotchas

Keep the original answers on the client. Updating the revision alone cannot supply the new location. The form checks acceptance in memory and has no delivery backend.
