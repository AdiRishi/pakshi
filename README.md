# Pakshi

Pakshi is a proposed application platform for teams building websites with coding agents. A team owns a TypeScript application. The platform provides a typed SDK for content, forms, identity, payments, and site data. The design supports a team's own Cloudflare account and managed hosting.

## Run the documentation

Use Node.js 26 and the pnpm version in `package.json`. No Cloudflare account is required.

```sh
pnpm install --frozen-lockfile
pnpm docs:dev
```

Open the address printed by Blume. Run `pnpm verify` to check the workspace and build the static site in `dist/`.

## License

[MIT](LICENSE). The vendored Oxlint rules include their [upstream license](tooling/oxlint/anti-slop/LICENSE).
