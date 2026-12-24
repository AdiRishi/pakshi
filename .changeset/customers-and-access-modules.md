---
"@pakshi/customers": minor
"@pakshi/customers-runtime": minor
"@pakshi/access": minor
"@pakshi/access-runtime": minor
"@pakshi/access-service": minor
"@pakshi/subscriptions-runtime": minor
"@pakshi/cli": minor
"create-pakshi": minor
---

Customers and Access are now ordinary modules. Add `customers: customers()` from `@pakshi/customers` to a site that uses Access or Subscriptions. A release without it stops and says so.

Another module can grant access for a paid period with `Memberships` from `@pakshi/access-service`. Its methods return statements for the batch that saves the period. Expired support references are now deleted every hour.
