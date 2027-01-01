# create-pakshi

## 0.1.0-alpha.11

### Patch Changes

- Update the packages that Pakshi and new sites use. If your site has a module of its own that imports Effect, install `effect@4.2.3` with this version of `@pakshi/module`. ([#1041](https://github.com/AdiRishi/pakshi/pull/1041))

  When an app's `index.html` hides the pages of Pakshi, the warning in `vite dev` now also names `runWorkerFirst`, the setting in `cloudflare.config.ts`.

## 0.1.0-alpha.10

No changes in this release.

## 0.1.0-alpha.9

### Patch Changes

- The agent guide and new sites' `AGENTS.md` now plan for the owner's Cloudflare account unless the brief names a Pakshi Cloud console. They tell an agent with a fresh clone to install the packages before running `npx pakshi info --json`, and what to leave for the next agent. ([#1033](https://github.com/AdiRishi/pakshi/pull/1033))

## 0.1.0-alpha.8

No changes in this release.

## 0.1.0-alpha.7

### Patch Changes

- New sites and hosting consoles use Cloudflare Turnstile for public forms and email code requests. Existing sites can enable it with `turnstile: true` in `defineSite`. Existing consoles can use `host --turnstile`. Give deployment and Engine tokens Turnstile edit access before enabling protection. ([#965](https://github.com/AdiRishi/pakshi/pull/965))

  Protect individual visitor actions with `turnstile: true`. Set `turnstile: false` on forms that must work without JavaScript. Usage reports separate verification failures, outages and rate limits.

## 0.1.0-alpha.6

No changes in this release.

## 0.1.0-alpha.5

### Patch Changes

- Hosted sites keep the console origin alongside the project name in `pakshi.json`. If the file only has `cloud`, confirm the console with the owner and add `origin` before signing in. For a new site, pass `--origin` to the starter, run `npx pakshi login`, then select a project with `npx pakshi link <project>`. Deploy keys still require a matching `PAKSHI_CLOUD` in CI. ([#895](https://github.com/AdiRishi/pakshi/pull/895))

## 0.1.0-alpha.4

### Patch Changes

- Run `pakshi info` or `pakshi info --json` to see the installed versions, framework, configured modules, release responsibility and local guides. The report flags missing settings and version mismatches without signing in or deploying. ([#799](https://github.com/AdiRishi/pakshi/pull/799))

## 0.1.0-alpha.3

No changes in this release.

## 0.1.0-alpha.2

No changes in this release.

## 0.1.0-alpha.1

### Patch Changes

- ee2eabe: Use `npm create pakshi my-site` to start a site. The default npm release follows the current alpha, and new sites pin the matching SDK and CLI versions.

## 0.1.0-alpha.0

### Minor Changes

- Publish the first Pakshi alpha. Create a TypeScript site, run it locally with Studio, and deploy it to Cloudflare. Module authors can add their own extensions and providers.
