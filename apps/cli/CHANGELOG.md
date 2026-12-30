# @pakshi/cli

## 0.1.0-alpha.2

### Patch Changes

- 051f4b1: Use `pakshi basin` to preview, provision, or remove a private Visits stream and R2 bucket for a host or standalone site. Each installation has its own state Worker. Run `pakshi infra upgrade` to review state maintenance separately from site deployments.
- 1af977c: Use Distilled for Cloudflare API calls when deploying, backing up and managing sites and hosts. The CLI keeps using your existing Cloudflare sign-in.
- a3dc8e0: `pakshi host` now provisions the hosting Workers, storage, dispatch namespaces, DNS, routes and email through Alchemy. Each installation has its own state Worker and needs Secrets Store edit access. Use `pakshi infra upgrade` to preview a state upgrade.
- 0d5ed07: Use Alchemy to provision site Workers, buckets, Workflows, private search indexes and custom domains. Pakshi keeps existing resource names and checks ownership in Cloudflare each time, so you can resume an interrupted deployment on another computer.

## 0.1.0-alpha.1

### Patch Changes

- ee2eabe: Use `npm create pakshi my-site` to start a site. The default npm release follows the current alpha, and new sites pin the matching SDK and CLI versions.
- ee2eabe: Keep the site's port free when Studio starts before Wrangler, even if Studio used that port on the previous run.

## 0.1.0-alpha.0

### Minor Changes

- Publish the first Pakshi alpha. Create a TypeScript site, run it locally with Studio, and deploy it to Cloudflare. Module authors can add their own extensions and providers.
