---
"pakshi": minor
"@pakshi/auth-runtime": minor
"@pakshi/cli": minor
"@pakshi/runtime": minor
"@pakshi/staff": minor
"create-pakshi": minor
---

Let visitors delete their account with `visitors.deleteUser({ password })`, after a recent sign-in. Staff with `auth.delete` can do it with `staff.auth("deleteVisitor", { email })`. Handle `on("visitor.deleted", ...)` to delete or anonymise the site's own records. The Runtime keeps a one-year record of deleted accounts and of what staff changed, for staff with `auth.visitors`. A module can ask `Users.exists(id)` whether an account still exists.
