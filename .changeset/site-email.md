---
"@pakshi/email": minor
"@pakshi/email-service": minor
"@pakshi/email-runtime": minor
"@pakshi/cli": minor
"create-pakshi": minor
---

Send email from any server code with `site.email.send`. Install `@pakshi/email`, add `email: email()` to `modules`, and set `PAKSHI_EMAIL_FROM` on the publisher. Failures are retried and then listed in Studio under Activity. Local sites and previews keep email in a test inbox.

Other modules can use the `Email` service. It can queue a message, save it with a database change, or send it at once without storing it.
