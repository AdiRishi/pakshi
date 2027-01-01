---
"@pakshi/cli": minor
---

If no Studio owner of a standalone site can act, a Super Administrator of its Cloudflare account can now appoint another with `pakshi recover`. Pakshi emails the owners if the site has email, and they have 24 hours to object. Without a confirmed notice, the administrator has to say that they go on anyway, and Studio records it. The new owner sets up their own sign-in before the change. Cloudflare asks the administrator to approve each step through a private OAuth client that they create, and the site's Runtime checks their role itself. A deployment token can't approve it. Deploy the site with this version before you need the command. The deploy guide has the steps.
