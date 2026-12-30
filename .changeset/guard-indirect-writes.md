---
"@pakshi/cli": patch
---

Pakshi checks the live site's required fields, block types and references before restoring records, confirming holds or showing approved copies. Older releases can no longer assign duplicate values to live unique keys.

Publishing checks every translation affected by a shared edit. Taking down a translation cannot leave a page online only in languages the live site no longer uses.

Deleting an entry fails if clearing a reference would reveal a block the site cannot display. If a previous release cannot check a new reference without scanning a large collection, retry the deletion on the live site.
