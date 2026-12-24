---
"@pakshi/cli": minor
---

`pakshi restore` can put a backup online. Pass `--account-id` and `--name` instead of a directory, and it deploys the build in the backup with its records and files. The site must be new or have lost its database, because a restore never overwrites data. Without the two flags it makes a local copy, as before.

The new guide page [Recover a site](https://pakshi.dev/guide/recover-a-site) has the commands for deleted records, a deleted database and a lost site.
