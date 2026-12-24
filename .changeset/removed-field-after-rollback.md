---
"@pakshi/runtime": minor
"@pakshi/cli": patch
---

Only `pakshi rollback` to an earlier release can hide values that people have saved. A deployment is now refused if it removes a field, a collection, a language or a part of a group that has values, even if the same definition was live before. This includes the last collection of a site. So is a release that removed a field which people filled in again after a rollback. Before, those values stayed in the database where nobody could see them. The message now says that you can clear the values first.

A module can set `whenDropped`, the options that a release without it stands for. Its `prepare` then checks the stored data when a release drops the module.

A module's `prepare` also gets `shown`, the module's options in each release whose data has to stay in view, even if `hides` is true.
