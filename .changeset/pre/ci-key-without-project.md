---
"@pakshi/cli": patch
---

Ask for `origin` and `cloud` in `pakshi.json` when CI has `PAKSHI_DEPLOY_KEY` and the file is missing. The command asked for a Cloudflare API token, which a project on Pakshi Cloud doesn't need.
