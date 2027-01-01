---
"pakshi": patch
"@pakshi/cli": patch
"@pakshi/module": patch
---

Concurrent `.left()` calls for the same collection and capacity rule now share Runtime requests. A 14-night calendar can check every night with one request using `Promise.all`. Each call still returns its own count or refusal. Booking a place checks capacity again.

For self-hosted sites, update `@pakshi/cli` with `pakshi` and redeploy so the Runtime accepts the new availability request.
