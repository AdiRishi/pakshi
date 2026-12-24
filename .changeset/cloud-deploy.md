---
"@pakshi/cli": minor
---

`pakshi deploy`, `publish` and `rollback` work on Pakshi Cloud. In a folder that is linked to a project they need no flags. The CLI builds on your machine, sends the build with your settings and shows each step. If you lose the connection, the deployment goes on, and `pakshi status` says how it's doing or why it failed.

A CI credential can now have the permission `diagnose`, so that CI can run `pakshi status`.
