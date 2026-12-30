---
"@pakshi/cli": patch
"create-pakshi": patch
"pakshi": patch
---

Hosted sites keep the console origin alongside the project name in `pakshi.json`. If the file only has `cloud`, confirm the console with the owner and add `origin` before signing in. For a new site, pass `--origin` to the starter, run `npx pakshi login`, then select a project with `npx pakshi link <project>`. Deploy keys still require a matching `PAKSHI_CLOUD` in CI.
