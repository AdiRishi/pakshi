---
"@pakshi/cli": minor
---

Change a standalone site's modules, forms, languages, prices and settings by deploying again. Any checkout with the account's credentials can deploy, roll back or manage hostnames, because the release history, secrets and sealed builds now live in the site's Cloudflare account. If a command stops, run it again. To upgrade Pakshi, install a newer CLI and deploy.

A new release is checked and the database migrated before visitors reach any of it. If a deployment fails, the live release keeps running with its own modules. A changed setting can already apply to it.

A `PAKSHI_*` setting that you leave out keeps its saved value. Set it to nothing to clear it.

Give a site several hostnames with `pakshi domain attach`, and choose the main one with `pakshi domain main`. Attaching one needs no deployment, and deployments never detach one. Delete a site and its data with `pakshi destroy`.
