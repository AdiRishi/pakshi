---
"@pakshi/cli": minor
"@pakshi/staff": minor
"create-pakshi": minor
---

Test a site from its own tests. `startSite()` from `@pakshi/cli/testing` starts it with empty storage and returns its address, a staff client with every permission, the simulated emails and `stop`. The starter has a `test` script and checks the types in `tests/`. `createStaffClient(base, headers)` also works outside a browser, and `StaffError` includes what the staff API answered.
