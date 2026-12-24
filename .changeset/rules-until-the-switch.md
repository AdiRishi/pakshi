---
"@pakshi/runtime": minor
"@pakshi/content-runtime": patch
"@pakshi/data-runtime": patch
"@pakshi/cli": patch
"create-pakshi": patch
---

A release that removes or loosens a unique rule no longer switches the rule off while it is being prepared. The live site keeps it until the new release is live, so a deployment that stops cannot let in two bookings for one time.

The default of a new required field is written into existing records once the release is live, within a minute. A release that is abandoned no longer writes defaults, so a later release can go without its fields.

Module authors can add `settle` beside `prepare`, for what has to wait until the release is live, such as removing an index that only an earlier release needed.
