---
"@pakshi/cli": patch
---

If the Runtime refuses activation after a standalone deploy or rollback, Pakshi returns visitors to the previous release when it is still active and the rejected version still has traffic. If the activation reply is lost, Pakshi checks the site and Runtime before reporting success.
