---
"@pakshi/cli": patch
---

`pakshi host admin` now rechecks the installation after you confirm. If the target changes, run the command again and review the details. The CLI saves a private sign-in file only for the confirmed console. If recovery stops after the administrator change, it warns that access may already have changed and explains how to retry.
