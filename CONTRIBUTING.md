# Working on Pakshi

This repository contains the specification and the workspace for building Pakshi. You can run the documentation and repository checks today. The application packages described in the specification are planned.

## Run the documentation

Use Node.js 26 and the pnpm version pinned in `package.json`. You do not need a Cloudflare account.

```sh
git clone https://github.com/AdiRishi/pakshi.git
cd pakshi
pnpm install --frozen-lockfile
pnpm docs:dev
```

Open the URL Blume prints. The install step adds Effect diagnostics to the local TypeScript and Oxlint tools.

## Change the specification

Write for an engineer responsible for a product behaviour. Explain who calls the operation, what the caller can rely on, and what happens when it fails. Keep each rule on one page. Link to it where another feature depends on it.

Use `docs/` for the specification. Blume takes each page's title and summary from its MDX frontmatter. Set the reading order in the folder's `meta.ts`. Link to site paths such as `/roadmap`. Blume adds the `/pakshi` prefix for GitHub Pages.

Keep research notes, private discussions, and temporary programs outside the repository. When a finding affects the product, describe the requirement or the failure it must prevent.

## Check a change

Run `pnpm verify` before committing. These commands isolate individual stages.

| Command            | Checks                                                           |
| ------------------ | ---------------------------------------------------------------- |
| `pnpm check`       | Oxlint and Oxfmt                                                 |
| `pnpm typecheck`   | TypeScript configuration and workspace type checks               |
| `pnpm test`        | Documentation links and anchors, plus any workspace test scripts |
| `pnpm docs:doctor` | Blume configuration, navigation, and page metadata               |
| `pnpm build`       | Workspace outputs and the static site in `dist/`                 |
| `pnpm docs:audit`  | The built site, after a build                                    |

CI runs `pnpm verify` for pull requests. On `main` it publishes the verified `dist/` artifact to [GitHub Pages](https://adirishi.github.io/pakshi/). Keep `dist/` and `.blume/` out of commits. Use the **Verify and publish** workflow on `main` to repeat a deployment.
