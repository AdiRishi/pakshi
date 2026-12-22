# Local experiments

Each directory is a self-contained project with a lockfile. Start in the experiment directory, run `pnpm install --frozen-lockfile`, then run `pnpm test`. Use Node.js 26 and pnpm 12. The booking and migration exercises start a temporary PostgreSQL server on Linux x86-64 and require a non-root user.

[Choose an experiment](https://adirishi.github.io/pakshi/experiments/) or open its guide in [docs/experiments](../docs/experiments/). Start with [the enquiry site](../docs/experiments/local.mdx) for a form you can submit in a browser.

These programs capture evidence for individual design decisions. They use separate toolchains and sometimes compare alternatives that the product will omit. They stay outside the main pnpm workspace and production builds.
