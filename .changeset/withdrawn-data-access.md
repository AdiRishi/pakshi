---
"@pakshi/cli": patch
---

When you revoke a data permission or remove a member on Pakshi Cloud, their keys for backups, imports and restores end even if Cloudflare fails at that moment. Pakshi Cloud tries again every minute. Before, such a key could go on working for up to 15 minutes.

The previews that end with a removed member also end if the request is interrupted. If Cloudflare doesn't respond, they can stay open until it does. Pakshi Cloud tries again every five minutes.
