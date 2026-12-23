---
"@pakshi/access": minor
"@pakshi/access-runtime": patch
"@pakshi/cli": minor
"create-pakshi": minor
---

Use `site.access.reportProblem({ resource, checkoutId })` to give a signed-in listener a support reference that expires after 24 hours. Weekend Walks offers this in English and French. Upgrade the Runtime before publishing a site that calls the new method.

Operators can pass the reference or a checkout ID to `pakshi inspect` to check payment, grants and the reported visit without seeing account details. Existing form receipts still work.
