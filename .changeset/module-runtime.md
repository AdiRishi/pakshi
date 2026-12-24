---
"@pakshi/runtime": minor
"pakshi": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Write a Runtime module with `defineModule`. A module declares its options, permissions, migrations, the services it needs, and its operations for site code and staff. It can also declare jobs, schedules and webhooks. `defineSiteModule` gives sites a typed client for it.

Add a module's two packages to a standalone project and the CLI bundles the one your site selects. An operator can set `PAKSHI_CATALOGUE` to allow only approved modules, by ID.

Module settings now belong to a release. A page from the previous release keeps its settings during a switch or a rollback. Staff apps call any module with `staff.module(id)`.
