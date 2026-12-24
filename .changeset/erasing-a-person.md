---
"@pakshi/cli": patch
"@pakshi/data-runtime": patch
"@pakshi/email-runtime": minor
"@pakshi/forms-runtime": patch
"@pakshi/runtime": minor
"@pakshi/staff": minor
---

A failed job no longer keeps an address and a message for ever. Staff with `jobs.manage` can dismiss it, and the Runtime deletes it 30 days after its last attempt. Forms can still send a notification again after that. `clearTestInbox` empties the test inbox of a preview.

If a record can't be deleted because of a reference that only another release shows, Studio says so instead of reporting a server error. Cancelling a deletion returns to the Edit dialog with your unsaved changes.
