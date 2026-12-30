---
"pakshi": patch
"@pakshi/cli": patch
---

Pass `{ ifAccountsActive: [{ id, verifiedEmail }] }` as the second argument to `site.system.batch` to check an account when the changes are saved. Pakshi refuses the whole batch with `condition` if the account cannot sign in or the address is unverified or has changed. Omit `verifiedEmail` to check sign-in eligibility alone.
