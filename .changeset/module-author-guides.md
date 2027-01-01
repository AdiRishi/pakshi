---
"pakshi": patch
---

The module guides now explain how to keep a module's tables in nightly backups, how to test a package in a site, and where a site sets a payment, invoice, email, courier or tax provider. Use `ON CONFLICT ... DO UPDATE` instead of `INSERT OR REPLACE` in a module. A replaced row can be missing from the nightly copy.
