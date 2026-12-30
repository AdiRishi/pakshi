---
"@pakshi/cli": patch
---

Pakshi checks the live site's required fields and block types before it restores a deleted record, confirms a hold or shows readers an approved copy.

Publishing checks every translation the live site can show, including those affected by a shared edit. Taking down one translation can no longer leave a page online only in a language the site no longer uses.

Deleting an entry now fails if clearing its references would expose a missing required value or a block the site cannot display.

An older site can no longer assign a duplicate value to a key that must be unique on the live site, even if the field was renamed or has a new default.
