---
"pakshi": minor
"@pakshi/auth": minor
"@pakshi/auth-runtime": minor
"@pakshi/cli": minor
"@pakshi/forms": minor
"@pakshi/staff": minor
"create-pakshi": minor
---

Let visitors sign in with an emailed code. Import `createAuthClient` from `@pakshi/auth/client` for a typed browser client, and pass `/__pakshi/auth/` requests to `site.auth.handle`. Write the email in the site's languages with `auth({ codeEmails })`. English is the fallback. Auth sends its codes through the Email module, so add `email()` too and set `PAKSHI_EMAIL_FROM`. Staff with `auth.read` can see why sign-in codes failed to send, in Studio or with `staff.page("auth", "failed-emails")("list", {})`. Staff with `auth.manage` can turn off two-step sign-in for a visitor who lost it, with `staff.auth("turnOffTwoStep", { email })`. Pass `{ guest, cookie, address }` to `createClient` in place of a single guest credential.
