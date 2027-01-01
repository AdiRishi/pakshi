---
"@pakshi/cli": patch
---

On Pakshi Cloud, errors from Cloudflare or a site's Runtime no longer tell people to check their connection, open the Cloudflare dashboard or set `CLOUDFLARE_API_TOKEN`. They say what failed. If the Engine token is rejected or lacks a permission, they name the command that replaces it for this installation. A site's problems page shows this too.
