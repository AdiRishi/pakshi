# Pakshi

Pakshi lets someone give a coding agent one link and a description, and get back a working website that their team can run.

A coding agent can already write a good-looking site. Pakshi supplies everything behind it, including content editing, forms, sign-in, storage, and payments, through one TypeScript SDK. The same site can run in the team's own Cloudflare account or on Pakshi Cloud, our optional hosting service.

**Pakshi has not been built yet.** This repository contains its technical specification and the workspace we will build it in. The first feature will be a form that a visitor can submit and a staff member can read.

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
