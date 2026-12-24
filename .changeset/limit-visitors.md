---
"pakshi": minor
"@pakshi/cli": minor
"create-pakshi": minor
---

Limit how often one visitor can use a server function with `if (!(await site.limit("book"))) return { status: "limited" }`. It counts about 20 calls a minute for each name and address with Cloudflare's rate limiter, and has nothing to set up. Pass the visitor's `address` to `createClient`, as the starters now do. Without one, `site.limit` throws.

A module can no longer be called `limit` in `defineSite`.
