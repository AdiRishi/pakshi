# Working on Pakshi

Check `$(git rev-parse --git-common-dir)/pakshi-context.md` for a local design handoff. When present, read and follow it before continuing work, including after compaction and in delegated tasks. Keep private discussions outside the repository.

Read `docs/product.mdx` and `docs/system.mdx` first. Before you replace a design choice, check `docs/decisions.mdx` for the reason behind it and for what is still untested. For the build order use `docs/roadmap.mdx`. Find the page for your task in `docs/index.mdx` before changing the behaviour it specifies. Follow `docs/contributing/workspaces.mdx` for package boundaries and `docs/contributing/development.mdx` for test placement and verification.

The product examples in the specification describe the target interfaces. Run `pnpm verify` before committing.

For Turbo changes start with `node_modules/turbo/docs/README.md`. For Blume changes start with `node_modules/blume/skills/blume/SKILL.md`. Keep the specification focused on what a new contributor needs to build.

## Writing the specification

Write for a reader who has seen none of the design discussion.

- Write for engineers implementing Pakshi. Blume displays the description below the title. Use it to define the scope, then open the body with the decision, example, or failure that explains the design.
- Separate what Pakshi guarantees from a site's policy, a proposed implementation, and an operator's procedure. Name the site when a rule belongs to an example.
- State what a measurement establishes. Distinguish local results from behaviour that still needs verification on a deployed site.
- Name who acts in each requirement, such as the Runtime, the CLI, or the site author. Use a bare command only when the person building Pakshi is the one who does it.
- Give the reason with the rule, usually by saying what goes wrong without it.
- Use the terms in `docs/glossary.mdx` with the meanings given there. Add a term there before you use a new one.
- When a design choice changes, or a test on Cloudflare settles an open question, update `docs/decisions.mdx`.
