---
"pakshi": minor
"@pakshi/cli": minor
"create-pakshi": minor
---

Give a site's own code settings and secrets, such as the key of a text message provider. Declare them with `defineSite({ settings: { SMS_KEY: "text" } })`, list `PAKSHI_SITE_SMS_KEY: bindings.secret()` in `cloudflare.config.ts` and read `site.settings.SMS_KEY` in server code, jobs, actions, events and workflows. Test values go in `.dev.vars`. `createClient` now takes the Worker's `env` instead of `env.PAKSHI`. A site without modules also gets a typed `site` in its jobs and actions.
