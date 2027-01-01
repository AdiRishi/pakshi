---
"@pakshi/cli": patch
---

Canceling an upload in Studio now takes effect at once, even while the connection is down or a request gets no answer. It used to hold back later uploads. Staff can also send a canceled file again right away, without the cancellation stopping the new upload halfway.
