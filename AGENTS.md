# Working on Pakshi

For a local design handoff, check `$(git rev-parse --git-common-dir)/pakshi-context.md`. When present, read and follow it before continuing work, including after compaction and in delegated tasks. Keep private discussions out of Git and the published documentation.

The Blume site lives in `docs/`. Run `pnpm docs:dev` to read it and `pnpm verify` before committing. Mark proposed APIs and commands as examples until an external site can run them.

Read `docs/roadmap.mdx` and `docs/decisions.mdx` before choosing an implementation path. Use `docs/contributing/package-map.mdx` to find owners and `docs/contributing/testing.mdx` to choose a test level. Keep the local experiments independent of product code.

Use the installed versions' documentation for tooling changes. Start with `node_modules/turbo/docs/README.md` for task configuration and `node_modules/blume/skills/blume/SKILL.md` for documentation.

Create packages when they have a caller. Keep private workspaces unversioned. Use package exports across workspace boundaries and keep tests under a separate `tests/` directory that mirrors `src/`.
