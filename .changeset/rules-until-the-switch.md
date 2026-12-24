---
"@pakshi/runtime": minor
"@pakshi/content-runtime": patch
"@pakshi/data-runtime": patch
"@pakshi/cli": patch
"create-pakshi": patch
---

A release that removes or loosens a unique rule no longer switches the rule off while it is being prepared. The live site keeps it until the new release is live, so a deployment that stops cannot let in two bookings for one time.

A release can go without a field that only an abandoned release had, even though that one filled its default into existing records.

Module authors can add `settle` beside `prepare`, to remove what only an earlier release needed once the new one is live.
