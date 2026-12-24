---
"@pakshi/cli": minor
---

`pnpm build` and `pnpm check` now refuse a site that the Runtime would refuse, with the same message as `pnpm dev`. If your project doesn't have a module that its host supplies, the build says that it skipped this check, and the host checks the site when it deploys.

The message about a required internal field now says what to do: give it a default, leave out `required: true`, or set `internal: true` on the whole collection. An internal collection no longer needs defaults for its internal fields.
