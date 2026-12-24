---
"@pakshi/runtime": minor
"@pakshi/content-runtime": patch
"@pakshi/data-runtime": patch
"@pakshi/cli": patch
"create-pakshi": patch
---

A release no longer changes the rules of the live site while it is being prepared. A unique rule that it removes or loosens keeps working until the new release is live, so a deployment that stops cannot let in two bookings for one time, or two pages with one address. What staff scheduled is checked against the live release, not against one that never went live.

The default of a new required field is written into existing records once the release is live, within a minute. A release that is abandoned no longer writes defaults, so a later release can go without its fields. An entry that staff scheduled before such a release is published with the default, instead of being cancelled.

Module authors can add `settle` beside `prepare`, for what has to wait until the release is live, such as removing an index that only an earlier release needed.
