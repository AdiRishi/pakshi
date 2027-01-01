---
"pakshi": patch
"create-pakshi": patch
"@pakshi/cli": patch
"@pakshi/module": patch
---

New sites and hosting consoles use Cloudflare Turnstile for public forms and email code requests. Existing sites can enable it with `turnstile: true` in `defineSite`. Existing consoles can use `host --turnstile`. Give deployment and Engine tokens Turnstile edit access before enabling protection.

Protect individual visitor actions with `turnstile: true`. Set `turnstile: false` on forms that must work without JavaScript. Usage reports separate verification failures, outages and rate limits.
