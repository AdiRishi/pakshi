---
"@pakshi/cli": patch
---

When you revoke a data permission or remove a member on Pakshi Cloud, their keys for backups, imports and restores end even if Cloudflare fails at that moment. The previews that end with a removed member do too. Pakshi Cloud tries again every minute. Before, such a key could go on working for up to 15 minutes, and a preview for up to a week.
