# @pakshi/cli

## 0.1.0-alpha.3

### Patch Changes

- [#776](https://github.com/AdiRishi/pakshi/pull/776) [`4ca020e`](https://github.com/AdiRishi/pakshi/commit/4ca020e40a011673def6aebb83467c94d425b19a) Thanks [@AdiRishi](https://github.com/AdiRishi)! - `pakshi import` now reports the line of each CSV row with a value beyond the last column and saves nothing until you fix the file. Product imports now accept empty trailing cells.

- [#778](https://github.com/AdiRishi/pakshi/pull/778) [`37659c2`](https://github.com/AdiRishi/pakshi/commit/37659c2d6a8c7badcf23bc9fd0cc440993fd6169) Thanks [@AdiRishi](https://github.com/AdiRishi)! - Set `decimals` on number fields to a whole number from 0 to 100. Pakshi now reports the field path when you define a site with invalid precision, before anyone enters a value.

- [#779](https://github.com/AdiRishi/pakshi/pull/779) [`58e87c8`](https://github.com/AdiRishi/pakshi/commit/58e87c8febcd43d6c9c3ded120bb16679b1c3c22) Thanks [@AdiRishi](https://github.com/AdiRishi)! - Studio now reports nightly shop cleanup failures to staff who can edit site settings. Previously it told product publishers that a product might be missing from search.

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
