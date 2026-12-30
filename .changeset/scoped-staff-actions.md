---
"@pakshi/cli": patch
---

The Runtime rechecks the staff member's access when an action or its workflow calls the site API. This also applies to sites without `staffScope`. If the member leaves the team or loses read access or a required permission, the workflow can no longer continue. Renaming or removing an unscoped button preserves the original permission requirements for work already started.

Scoped actions require the assigned role and the displayed record version. An action can update its own record, queue events in the same batch and read the result while access lasts. Scoped sites still cannot activate until the Runtime supports staff review.
