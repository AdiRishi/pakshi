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

Fields inside a group or a block of a published collection can be added, renamed with a `key` or hidden by a rollback without losing values. Published fields also accept `default` and `readOnly`. Custom editors pass the collection's `fieldsVersion`, from `staff.content("config", null)`, in place of the field names. They send each block's `id` back.

Delete an entry in Studio, or with `site.content.<collection>.delete`. It is refused while visitors can see the entry or another entry uses it.

Studio cancels a scheduled publication when a release has since required a field that the entry lacks, and its history names the field.

Cloudflare Images now makes the smaller copies of an upload, as WebP, and Studio no longer does it in the browser. `staff.uploadImage` takes only the original and returns `saved` or `refused` with a reason. Photos straight from a phone are accepted, upright and without their location. A HEIC file is refused with advice on how to get a JPEG. If Cloudflare Images fails, Studio keeps the file and its alt text so that staff can try again. Pass the visitor's request to `site.media.read` so that browsers can reuse an image they already have.

Module authors can make such copies with the `Images` service. They can also check a member's current access with the `Staff` service. A permission can include another module's permission with `includes`. The `Media` service from `@pakshi/media-service` lets a module check image IDs and decide which images visitors can see.
