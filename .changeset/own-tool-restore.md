---
"@pakshi/cli": patch
---

Refuse `npx pakshi restore` and `npx pakshi secret set` for a site with `ownTool: true` before its first upload. They could create Workers that the site's own deployment tool manages. `restore` also checks the backup folder before it builds the site.
