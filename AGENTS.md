# Working on Pakshi

Check `$(git rev-parse --git-common-dir)/pakshi-context.md` for a local design handoff. When present, read and follow it before continuing work, including after compaction and in delegated tasks. Keep private discussions outside the repository.

Read `docs/product.mdx` and `docs/system.mdx` to establish the product and trust boundaries. For implementation sequencing use `docs/roadmap.mdx`. Find the relevant operation in `docs/index.mdx` before changing its contract. Follow `docs/contributing/workspaces.mdx` for package boundaries and `docs/contributing/development.mdx` for test placement and verification.

Use `CONTRIBUTING.md` for working commands. The product examples in the specification describe the target interfaces. Run `pnpm verify` before committing.

For Turbo changes start with `node_modules/turbo/docs/README.md`. For Blume changes start with `node_modules/blume/skills/blume/SKILL.md`. Keep the specification focused on what a new contributor needs to build. Describe a failure through its effect on a caller and the required recovery.
