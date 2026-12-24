---
"@pakshi/cli": patch
---

Only an exact name, such as `@pakshi/forms-runtime`, counts as one of Pakshi's own modules. Before, a build could name a path that starts with `@pakshi/`. It then got past the list of modules that a host allows, and could load any file on the machine that deploys.
