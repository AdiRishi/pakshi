---
"@pakshi/runtime": minor
"@pakshi/content": minor
"@pakshi/content-runtime": minor
"@pakshi/media": minor
"@pakshi/media-runtime": minor
"@pakshi/media-service": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
"create-pakshi": minor
---

Content and Media are now modules like any other. The staff API serves them at `/api/content/<operation>` and `/api/media/<operation>`, and `staff.content` and `staff.media` call them the same way as every other module. A site on standalone hosting no longer needs the Workers Paid plan for Content.

Read, save, publish and withdraw drafts from site code with `site.content.<collection>.drafts`, `publish` and `withdraw`. Each change takes the version you read. Studio's history shows it as made by the site.

A published collection follows the same rules as `site.data` when its fields change. You can make a field required, add a unique rule or drop a `select` option once the stored entries allow it. The message counts the entries in the way.

`pakshi backfill` is gone. Fill a new field on a live site with a workflow, as the guide to schema changes shows.

Module authors can run a saved job later with `jobs.save(job, payload, { at })` and check a member's current access with the `Staff` service. A permission can include another module's permission with `includes`. The `Media` service from `@pakshi/media-service` lets a module check image IDs and decide which images visitors can see.
