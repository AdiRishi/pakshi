# @pakshi/module

## 0.1.0-alpha.11

### Patch Changes

- Read money and decimal numbers in one way everywhere. Before, KWD `1.250` in a CSV file could become 1.25 or 1,250 dinars, depending on the importer and the character between the columns. ([#1039](https://github.com/AdiRishi/pakshi/pull/1039))

  - `pakshi import` refuses a spreadsheet number that can mean two things, such as `1,250` or `1.250`, and a file that mixes `12.50` with `12,50`. Add `--number-locale en`, `de` or another locale to say how the file writes numbers. Use `en` for files exported from Studio. A dry run shows how each column was read. Product files with prices such as `1,250` worked before and now need the flag.
  - Forms and actions read a typed amount in the language of the page, and no longer in that of the browser. Number inputs work the same in every language. Amounts as text in a webhook's JSON need a point and no other sign, as in `"12.50"`.
  - Account pages show and read amounts in the language of the page.
  - Studio keeps a number that it can't read and says what is wrong. Before, `12,50` in an English Studio became 1,250, and `12.345` was rounded.
  - When staff set prices from an exchange rate, Studio refuses a rate that makes a price too large. A price that Studio can't read stays with its market and shows its mistake until somebody corrects it.
  - `money.times` takes a factor in a text, as in `money.times(price, "0.9")`, and counts it exactly. `money.ratio(price, 1, 12)` is new, for a part of an amount with one rounding. Use them instead of a factor that JavaScript has already rounded, such as `1 / 12`. `money.times` with a number still works.
  - Totals, refunds, invoices and tax are exact even where a sum on the way is too large for a JavaScript number. Two currencies never add up. Time that an unused plan pays for no longer loses a millisecond.
  - Shippo's prices are read from their text. A price that is no number is refused.
  - The sales report counts exchanged goods exactly. Before, a large exchange with returned pieces could stop the report from loading.
  - A workflow refuses to start with an amount that is below zero, not whole, or in another currency than its field.

- Update the packages that Pakshi and new sites use. If your site has a module of its own that imports Effect, install `effect@4.2.3` with this version of `@pakshi/module`. ([#1041](https://github.com/AdiRishi/pakshi/pull/1041))

  When an app's `index.html` hides the pages of Pakshi, the warning in `vite dev` now also names `runWorkerFirst`, the setting in `cloudflare.config.ts`.

## 0.1.0-alpha.10

No changes in this release.

## 0.1.0-alpha.9

No changes in this release.

## 0.1.0-alpha.8

### Patch Changes

- Studio now checks directory assignments for counts and reminders from installed modules. These items stay out of staff email. For other problems, each kind in a module gets its own reminder interval. ([#996](https://github.com/AdiRishi/pakshi/pull/996))

## 0.1.0-alpha.7

### Patch Changes

- New sites and hosting consoles use Cloudflare Turnstile for public forms and email code requests. Existing sites can enable it with `turnstile: true` in `defineSite`. Existing consoles can use `host --turnstile`. Give deployment and Engine tokens Turnstile edit access before enabling protection. ([#965](https://github.com/AdiRishi/pakshi/pull/965))

  Protect individual visitor actions with `turnstile: true`. Set `turnstile: false` on forms that must work without JavaScript. Usage reports separate verification failures, outages and rate limits.

## 0.1.0-alpha.6

### Patch Changes

- Add a translated button to a named email with `action` and a single `"button"` slot in its layout. Studio previews and tests use a fictional URL. Supply the real `actionUrl` when you send the message. Automatic form replies cannot use these messages. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Choose the initial Studio columns for a form, records or content with `views: [{ table: ["company", "date", "agreedDate", "confirmed"] }]`. Studio keeps the row title first and honors saved column choices. Automatic tables now put fields from `todo` first, including checkboxes. ([#941](https://github.com/AdiRishi/pakshi/pull/941))

  For self-hosted sites, update `@pakshi/cli` alongside `pakshi` and redeploy before using an ordered table.

- Keep email audience selection tied to the initiating staff member and live release. Nested site functions cannot change records or start workflows during selection. Studio cannot run an audience yet. ([#948](https://github.com/AdiRishi/pakshi/pull/948))
- Tax providers can supply `recording: { record, reverse, lookup }` in `defineTaxProvider`. Shop records numbered sales and reverses credits with the original provider, even after a change of calculator. Providers that only calculate tax need no changes. ([#936](https://github.com/AdiRishi/pakshi/pull/936))

  Use `operation` as the idempotency key for each write. After a restore or an uncertain reply, Shop asks `lookup` for the reference. Return `{ pending: true }` while the result is unknown and `{ absent: true }` only when Shop can safely repeat the write.

  Staff can read references in `taxes.ofOrder` and see unconfirmed entries in Studio. Keep the original provider installed with its keys for future credits.

- Connect an invoicing authority with `defineInvoiceProvider` from `@pakshi/module`. Install it as `payments.invoiceProvider` to register invoices and credit notes before buyers receive them. Pakshi looks up an unanswered submission before sending the document again. ([#939](https://github.com/AdiRishi/pakshi/pull/939))

  Once a release enables registration, later releases must keep an invoice provider. Resolve outstanding submissions with the original provider before switching. If the connection fails, Pakshi holds the affected copies until the authority accepts them.

- Use `site.system.shop.taxes.providers()` to check installed calculators and `setProvider({ country, provider, expected })` to change the calculator for a destination. Pass the previous choice as `expected`. A null choice uses Pakshi. The staff API exposes the same operations as `taxes.providers` and `taxes.set_provider`. ([#936](https://github.com/AdiRishi/pakshi/pull/936))

  Checkout, drafts and exchanges use the saved choice where the seller collects tax. If the selected service cannot quote, the affected offer is unavailable. Order edits keep the original calculator. Read the accepted quote reference and amounts with `taxes.ofOrder`. Providers can set `expiresAt` in milliseconds since the Unix epoch.

  Delivery tests use the saved choice by default. Pass `calculator: "pakshi"` or an installed ID to compare calculators without changing the choice.

- Define an email audience with `site.audience` in `src/handlers`. Choose a collection, filter and destination, or supply a `recipients` function that returns or yields email addresses and account IDs. This release registers the definitions only. Staff cannot select or send to them yet. ([#948](https://github.com/AdiRishi/pakshi/pull/948))
- New builds use site format 7. Update the CLI, SDK and module SDK together. On Pakshi Cloud, update the Runtime before deploying the new build. ([#936](https://github.com/AdiRishi/pakshi/pull/936))

  Create a tax calculator with `defineTaxProvider` from `@pakshi/module` and register it in `shop.taxProviders`. Pass its ID as `calculator` to `site.system.shop.delivery.tryAddress` or the staff API's `shop.try_delivery`. The preview uses the provider's server credentials and returns its quote reference. A failed quote makes the delivery method unavailable.

- Use `site.dayRange()` to filter a datetime field to the current calendar day in the site's time zone, or pass a date such as `site.dayRange("2027-03-28")`. The result includes the first instant of that day and excludes the start of the next day. ([#950](https://github.com/AdiRishi/pakshi/pull/950))

  Studio preserves the exact time when staff edit another field. Staff can choose either offset when an hour repeats. Forms and imports reject nonexistent times and invalid dates. Include an offset or `Z` for an absolute timestamp. Existing Workers need a compatibility date of 2026-12-01 or later or the `temporal` flag.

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
