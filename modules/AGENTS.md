# Built-in modules

- Use `@repo/module` for Runtime services. Keep kernel dependencies in the Runtime. The order in [`modulesWith`](all/src/runtime.ts) determines which tables exist when a new module runs its migrations.
- Keep network and bucket operations outside [Database transactions](../packages/module/src/database/database.ts). The site's Durable Object rolls back a transaction if the work has to wait.
- Leave released [migrations](../packages/module/src/database/migrations.ts) intact and append new ones. The previous Runtime must still work with the upgraded tables during deployment and after a rollback.
- For new stored data, check [backup rules](../packages/module/src/backup.ts). Backups include table rows by default. Declare the bucket files those rows need and what to clear when restoring under a different site key.

## Release hooks

Choose the [hook](../packages/module/src/module.ts) by when the change must take effect.

- `prepare` can add storage while the previous release still serves traffic.
- `goesLive` runs in the activation transaction, including on rollback. A refusal cancels the switch.
- `whenLive` runs as a retryable job. Make external updates safe to repeat for the same release.
