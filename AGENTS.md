# Working on Pakshi

Pakshi is a TypeScript framework for building websites on Cloudflare Workers. A coding agent builds the site from the owner's brief. Staff run it in Studio.

## Project layout

- `apps/` contains Studio, the Runtime, the docs site and command-line tools.
- `packages/` contains the public APIs and shared libraries.
- `modules/` implements Runtime features such as accounts and payments.
- `cloud/` hosts an organization's sites on Pakshi Cloud.
- `docs/` contains guides for building and running sites.
- `examples/` contains runnable Pakshi sites.
- `tooling/` contains development tools and end-to-end tests.

## Effect

Read [the vendored guide](.repos/effect/LLMS.md) and check the matching source in `.repos/effect/`. Treat it as read-only.
