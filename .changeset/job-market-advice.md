---
"pakshi": patch
---

A job that calls `site.shop.markets()` now names `site.system.shop` in its error. It used to name a part that doesn't exist. An invalid day in `site.dayRange()` now gets an example of `dayRange` instead of `site.at()`. The editor help for `site.job` shows the business client.
