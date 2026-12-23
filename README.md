# Pakshi

Pakshi is a platform for teams that build websites with coding agents. A team owns a full TypeScript application. A separate Runtime provides content editing, forms, identity, storage, and payments. The same application can run in the team's Cloudflare account or on Pakshi Cloud.

This repository contains the **technical specification** and the workspace for implementing it. Product development starts with a group enquiry that reaches staff even if the visitor loses their connection.

## Read the specification

1. [The product contract](https://adirishi.github.io/pakshi/product/) follows a site owner, a developer, and the staff who run the finished site.
2. [System architecture](https://adirishi.github.io/pakshi/system/) defines the responsibilities of site code, the Runtime, and the host.
3. [The implementation roadmap](https://adirishi.github.io/pakshi/roadmap/) explains how the first enquiry grows into a complete platform.

For a particular feature, start with the [task index](https://adirishi.github.io/pakshi/). Coding agents can use the [machine-readable index](https://adirishi.github.io/pakshi/llms.txt).

## Work locally

Use Node.js 26 and the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm docs:dev
```

Run `pnpm verify` to check the workspace and build the docs. GitHub Actions publishes the verified site to GitHub Pages on pushes to `main`.

The workspace tooling is based on [Application Platform Starter](https://github.com/AdiRishi/application-platform-starter).

Pakshi uses the [MIT license](LICENSE). The vendored Oxlint rules include their [upstream license](tooling/oxlint/anti-slop/LICENSE).
