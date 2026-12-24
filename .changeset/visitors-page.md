---
"@pakshi/auth-runtime": minor
"@pakshi/runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Studio has a **Visitors** page. Staff see every account, find one by its email address, turn off two-step sign-in that a visitor has lost, and delete the account. **Account changes** shows who did it. Staff apps read it with `staff.page("auth", "changes")("list", {})`.

A module's page can set `empty`, which says what an empty list means, and `confirm` on `delete`, which staff read before they agree.
