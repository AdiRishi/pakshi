# Pakshi

Pakshi is a proposed open-source TypeScript framework for building sites on Cloudflare Workers. A team gives a coding agent a brief and one link. The agent builds a TanStack Start application with Pakshi modules for features such as content editing, forms, sign-in, and payments.

The team owns the application code. Staff can run the site through Studio, and a different agent can take over development later. The same application runs in the team's Cloudflare account or on Pakshi Cloud.

**The project is at the specification stage.** The workspace and documentation site are ready. The first implementation milestone is a form that a visitor can submit and a staff member can read.

## Read the specification

1. [What Pakshi does](https://adirishi.github.io/pakshi/product/) describes the problem and follows one site from its first brief to a redesign by a different agent.
2. [System architecture](https://adirishi.github.io/pakshi/system/) explains the two Workers behind every site and what each one is trusted with.
3. [Design decisions](https://adirishi.github.io/pakshi/decisions/) gives the reasons for the main choices and lists what still needs testing.
4. [The implementation roadmap](https://adirishi.github.io/pakshi/roadmap/) suggests an order for building it.

The [start page](https://adirishi.github.io/pakshi/) lists which page to read for each kind of task. Coding agents can use the [machine-readable index](https://adirishi.github.io/pakshi/llms.txt).

## Work locally

Use Node.js 26 and the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm docs:dev
```

Run `pnpm verify` to check the workspace and build the docs. GitHub Actions publishes the verified site to GitHub Pages on pushes to `main`.

The workspace tooling is based on [Application Platform Starter](https://github.com/AdiRishi/application-platform-starter).

Pakshi uses the [MIT license](LICENSE). The vendored Oxlint rules include their [upstream license](tooling/oxlint/anti-slop/LICENSE).
