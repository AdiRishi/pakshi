---
"@pakshi/cli": patch
---

Change only the Workers that hold the secret when you run `npx pakshi secret delete`. If a site's Runtime was missing, the command created an empty one.
