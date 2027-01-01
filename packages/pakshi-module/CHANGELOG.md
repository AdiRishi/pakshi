# @pakshi/module

## 0.1.0-alpha.5

### Patch Changes

- Concurrent `.left()` calls for the same collection and capacity rule now share Runtime requests. A 14-night calendar can check every night with one request using `Promise.all`. Each call still returns its own count or refusal. Booking a place checks capacity again. ([#929](https://github.com/AdiRishi/pakshi/pull/929))

  For self-hosted sites, update `@pakshi/cli` with `pakshi` and redeploy so the Runtime accepts the new availability request.

- The site SDK checks `staffScope` on records and suggests required single references. The Runtime can prepare these definitions but refuses to activate or serve them until it can enforce staff assignments and require staff review. New builds use site format 6. Update the CLI with the SDK. ([#904](https://github.com/AdiRishi/pakshi/pull/904))
- Extensions can declare staff permissions for actions, reports and tiles. Each site's owner can grant them in Settings under Roles. The default Manager role receives no new extension permissions. Record lists and opened records now show only actions the current staff member can run. ([#901](https://github.com/AdiRishi/pakshi/pull/901))

## 0.1.0-alpha.4

### Patch Changes

- Pass `buyer.billing` to `site.payments.start` to put a business's legal name, billing address and registration numbers on its invoices and credits. Renewals keep the same billing details. The person who buys still receives the receipt and access. ([#874](https://github.com/AdiRishi/pakshi/pull/874))

  Update the SDK and Runtime together. This alpha requires fresh Payments data.

- Event handlers can receive languages and currencies that the site no longer offers. Check a published language before using it to choose a template. A published price is one amount. In a custom event from a site or extension, check each currency in the original price map before reading its amount. ([#832](https://github.com/AdiRishi/pakshi/pull/832))

  Check `needsDetails` for earlier invitations. Invitations and access events can omit fields added since the event. Validate saved JSON before using it as a specific application type.

- `testPaymentProvider` now checks the settled amount after a refund retry. If your provider implements `takenBack`, the test also checks that it lists the refund once with the original ID and amount. Your test company can report a pending refund first. Have it settle the refund by the lookup after the retries. ([#791](https://github.com/AdiRishi/pakshi/pull/791))

## 0.1.0-alpha.3

### Patch Changes

- [#778](https://github.com/AdiRishi/pakshi/pull/778) [`37659c2`](https://github.com/AdiRishi/pakshi/commit/37659c2d6a8c7badcf23bc9fd0cc440993fd6169) Thanks [@AdiRishi](https://github.com/AdiRishi)! - Set `decimals` on number fields to a whole number from 0 to 100. Pakshi now reports the field path when you define a site with invalid precision, before anyone enters a value.

## 0.1.0-alpha.2

### Patch Changes

- pakshi@0.1.0-alpha.2

## 0.1.0-alpha.1

### Patch Changes

- ee2eabe: Use `npm create pakshi my-site` to start a site. The default npm release follows the current alpha, and new sites pin the matching SDK and CLI versions.
- Updated dependencies [ee2eabe]
  - pakshi@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- Publish the first Pakshi alpha. Create a TypeScript site, run it locally with Studio, and deploy it to Cloudflare. Module authors can add their own extensions and providers.

### Patch Changes

- Updated dependencies
  - pakshi@0.1.0-alpha.0
