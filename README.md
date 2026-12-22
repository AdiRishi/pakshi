# Pakshi

Pakshi is an application platform for teams that build websites with coding agents. The team owns a TypeScript application, including its server code. A separate Runtime provides content editing, forms, sign-in, payments, and storage through a typed SDK. The design supports the team's own Cloudflare account and managed hosting.

**Project status.** The design and local experiments are ready to explore. The product CLI, SDK, Studio, and hosting service are still in development.

[Documentation](https://adirishi.github.io/pakshi/) · [Architecture](https://adirishi.github.io/pakshi/framework/architecture/) · [Roadmap](https://adirishi.github.io/pakshi/roadmap/) · [Local experiments](https://adirishi.github.io/pakshi/experiments/)

## Run the documentation

Use Node.js 26 and the pnpm version in `package.json`. No Cloudflare account is required.

```sh
pnpm install --frozen-lockfile
pnpm docs:dev
```

Open the address Blume prints. Run `pnpm verify` to check the workspace, validate internal links, and build the site in `dist/`. A successful build on `main` publishes that same output to GitHub Pages.

## Try a working example

The [enquiry experiment](docs/experiments/local.mdx) runs a TanStack Start form, a second Worker, and local D1. Use a separate install inside the experiment.

```sh
cd experiments/local
pnpm install --frozen-lockfile
pnpm dev
```

Submit a request, then follow the guide to find its receipt in the staff inbox.

## Contribute

Read the [design decisions](docs/decisions.mdx) and the [implementation roadmap](docs/roadmap.mdx). The [package map](docs/contributing/package-map.mdx) describes a proposed structure. Add workspaces when their first callers need them.

The initial tooling comes from [Application Platform Starter](https://github.com/AdiRishi/application-platform-starter). The [MIT license](LICENSE) applies to Pakshi. The vendored Oxlint rules include their [upstream license](tooling/oxlint/anti-slop/LICENSE).
