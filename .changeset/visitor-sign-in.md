---
"pakshi": minor
"@pakshi/auth": minor
"@pakshi/auth-runtime": minor
"@pakshi/cli": minor
"@pakshi/forms": minor
"create-pakshi": minor
---

Let visitors sign in with an emailed code. Import `createAuthClient` from `@pakshi/auth/client` for a typed browser client, and pass `/__pakshi/auth/` requests to `site.auth.handle`. Write the email in the site's languages with `auth({ codeEmails })`. English is the fallback. Configure a separate sender with `PAKSHI_AUTH_EMAIL_FROM`. Pass `{ guest, cookie, address }` to `createClient` in place of a single guest credential.
