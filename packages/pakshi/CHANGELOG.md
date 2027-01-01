# pakshi

## 0.1.0-alpha.5

### Patch Changes

- Concurrent `.left()` calls for the same collection and capacity rule now share Runtime requests. A 14-night calendar can check every night with one request using `Promise.all`. Each call still returns its own count or refusal. Booking a place checks capacity again. ([#929](https://github.com/AdiRishi/pakshi/pull/929))

  For self-hosted sites, update `@pakshi/cli` with `pakshi` and redeploy so the Runtime accepts the new availability request.

- The site SDK checks `staffScope` on records and suggests required single references. The Runtime can prepare these definitions but refuses to activate or serve them until it can enforce staff assignments and require staff review. New builds use site format 6. Update the CLI with the SDK. ([#904](https://github.com/AdiRishi/pakshi/pull/904))
- Extensions can declare staff permissions for actions, reports and tiles. Each site's owner can grant them in Settings under Roles. The default Manager role receives no new extension permissions. Record lists and opened records now show only actions the current staff member can run. ([#901](https://github.com/AdiRishi/pakshi/pull/901))
- Pakshi stores a compressed private copy of ordinary email for 31 days. Set `email.archiveDays` to a whole number of days or use `0` to turn off copies. Copies of order and payment emails keep the wording and mark where Pakshi removed private links. Pakshi skips sensitive messages and any email with links it cannot safely remove. Backups omit the private copies. ([#885](https://github.com/AdiRishi/pakshi/pull/885))
- Hosted sites keep the console origin alongside the project name in `pakshi.json`. If the file only has `cloud`, confirm the console with the owner and add `origin` before signing in. For a new site, pass `--origin` to the starter, run `npx pakshi login`, then select a project with `npx pakshi link <project>`. Deploy keys still require a matching `PAKSHI_CLOUD` in CI. ([#895](https://github.com/AdiRishi/pakshi/pull/895))
- Use `pakshi host --public-registration` on a new installation to let anyone sign in and create organizations. Signing in alone grants no membership. Private registration remains the default, and upgrades keep the original policy. ([#894](https://github.com/AdiRishi/pakshi/pull/894))
- Studio owners can use the staff client to review how a prepared release would change record access and approve that change. An approval does not deploy the site. Changes to the team, assignments or reviewed records require a fresh review. Scoped releases still cannot activate. ([#918](https://github.com/AdiRishi/pakshi/pull/918))
- Studio owners can use the staff client to list and save role assignments for individual directory records or all current and future records. Assignments appear in activity and backup checks. They do not yet grant access to records or change anyone's site role. ([#902](https://github.com/AdiRishi/pakshi/pull/902))
- Staff apps can ask for the destinations where a member can create a scoped record. Lists and open records report the member's edit and delete rights at the saved destination. Custom Studio pages can read the available actions and version on each record. Scoped sites still cannot activate. ([#923](https://github.com/AdiRishi/pakshi/pull/923))
- The Runtime keeps versioned list prices and provider readings separate from daily usage. Standalone backups omit this reporting data. A missing price or charge leaves the cost unknown. ([#890](https://github.com/AdiRishi/pakshi/pull/890))
- The Runtime reserves the module name `usage` for daily usage summaries. Standalone backups omit these summaries. A restored site needs fresh measurements before it can report past usage. ([#889](https://github.com/AdiRishi/pakshi/pull/889))

## 0.1.0-alpha.4

### Patch Changes

- Invoices can bill a business at its own address and show its tax and registration numbers with the buyer's labels. Individual buyers still need no business details. Shop invoices show the accepted tax calculation ID and keep the rates used for each line. ([#873](https://github.com/AdiRishi/pakshi/pull/873))

  Update the SDK and Runtime together. When reading an invoice, check `buyer.kind` before reading a business buyer's `taxNumber` and `otherNumbers`. Each number includes its name. The new alpha format requires fresh invoice data and archives.

- The Pakshi Cloud installer now asks for the display name shown on the console and in email. Keep using the installation name from `--name` to confirm changes and update the same Cloudflare resources. ([#839](https://github.com/AdiRishi/pakshi/pull/839))
- Organization owners can invite the first Studio owner in the Pakshi Cloud console. On the organization page, choose First Studio owner beside a site and enter the person's email address. The page says whether the invitation is queued, an earlier one is still open or the first setup is closed. An owner can replace an open invitation. ([#851](https://github.com/AdiRishi/pakshi/pull/851))
- Billing corrections keep the original supply date, place and tax on the uncredited items. A later return credits the corrected buyer. Credit notes that cover several tax calculations show the invoice number and calculation ID beside each item. ([#879](https://github.com/AdiRishi/pakshi/pull/879))

  Update the SDK and Runtime together to read `calculation` on credit lines. The field is absent for invoices without a saved calculation.

- Pakshi now reports invalid selection defaults when it checks a site definition. Choose a current option for a single selection or a list within the field's limit for multiple selections. Repeated choices count once. ([#827](https://github.com/AdiRishi/pakshi/pull/827))

  Page actions and queries check defaults before passing them to your code, including text and number defaults. For a search box that can be blank, use `optional: true` instead of an empty text default. Clearing an optional list gives the handler an empty list.

- Pass `buyer.billing` to `site.payments.start` to put a business's legal name, billing address and registration numbers on its invoices and credits. Renewals keep the same billing details. The person who buys still receives the receipt and access. ([#874](https://github.com/AdiRishi/pakshi/pull/874))

  Update the SDK and Runtime together. This alpha requires fresh Payments data.

- Pakshi Cloud checks each hosting action against the permissions an organization owner granted for that site. Project logins and deploy keys can only narrow those permissions. Hosted deployments no longer issue Studio owner links. The owner command remains available for standalone sites. ([#846](https://github.com/AdiRishi/pakshi/pull/846))

  The CLI now reports hosted domain changes without requiring permission to read site status. A production login no longer promises preview access.

- Before running a handler, Pakshi checks the fields saved with the event. If a required field is missing or has changed shape, the job reports the field path and follows the usual retry rules. New defaults never replace missing answers. Extension handlers now receive the original collection name for published content and form submissions. ([#832](https://github.com/AdiRishi/pakshi/pull/832))
- Event handlers can receive languages and currencies that the site no longer offers. Check a published language before using it to choose a template. A published price is one amount. In a custom event from a site or extension, check each currency in the original price map before reading its amount. ([#832](https://github.com/AdiRishi/pakshi/pull/832))

  Check `needsDetails` for earlier invitations. Invitations and access events can omit fields added since the event. Validate saved JSON before using it as a specific application type.

- Signing in to Pakshi Cloud no longer adds people to an organization. New installations start with an administrator and no organizations. Open Organizations and choose New organization before creating the first site. ([#838](https://github.com/AdiRishi/pakshi/pull/838))
- Studio asks whether the shop collects tax in the country of the business address. Changing the address or retrying a rate lookup leaves registrations intact. ([#870](https://github.com/AdiRishi/pakshi/pull/870))

  Update the SDK and Runtime together. The invoice country response now includes `taxNumber.neededForPayments` so editors can ask for a required number even when the shop collects nowhere.

- Use `pakshi owner <email>` to invite the first Studio owner on a standalone site. Studio emails the invitation when the site has mail configured. Otherwise, pass the one-time link to the recipient privately. Deployment credentials can no longer reset a staff password or reopen setup after the last owner leaves. ([#848](https://github.com/AdiRishi/pakshi/pull/848))
- Invoices and credit notes can show the authority's registration number without a QR code. If your site uses `invoices.get`, check `registration?.code` before rendering a QR code. ([#878](https://github.com/AdiRishi/pakshi/pull/878))
- On Pakshi Cloud, `secret delete` and `destroy` now report success with just the corresponding delete permission. `destroy` prints the deletion deadline while the site goes offline. The CLI checks access to site status before starting a rollback or rewind so a missing permission leaves the release and records unchanged. ([#854](https://github.com/AdiRishi/pakshi/pull/854))
- Each site on Pakshi Cloud now belongs to one organization. Use Organizations in the console to manage membership. Run `pakshi transfer` with the receiving organization's name. The transfer API and the release field in `pakshi info --json` now use `organization` instead of `team`. ([#841](https://github.com/AdiRishi/pakshi/pull/841))
- Only an owner of the organization hosting a site can nominate its first Studio owner. Studio sends the invitation by email. Transferring a site cancels pending first invitations and preserves existing staff. ([#849](https://github.com/AdiRishi/pakshi/pull/849))
- `field.json<T>()` now uses `T` only to check what your code writes. Records, including the result of `create`, and handler inputs return `Json`. Import `type Json` from `pakshi` and check the shape before reading properties or passing the value to a typed write. See the example in `pakshi/docs/actions.md`. Existing JSON stays unchanged. ([#833](https://github.com/AdiRishi/pakshi/pull/833))
- Accept or decline each Pakshi Cloud organization invitation in Sites. Signing in alone gives you no membership. Owners and administrators can resend or revoke an invitation. Each invitation expires after seven days. ([#843](https://github.com/AdiRishi/pakshi/pull/843))
- Pakshi Cloud calls organization roles Owner and Member. ([#842](https://github.com/AdiRishi/pakshi/pull/842))

  The administrator who creates an organization becomes its first owner. Add another owner before the last one leaves or changes roles. Leave all organizations and give up administrator access before deleting your console account.

- Run `pakshi info` or `pakshi info --json` to see the installed versions, framework, configured modules, release responsibility and local guides. The report flags missing settings and version mismatches without signing in or deploying. ([#799](https://github.com/AdiRishi/pakshi/pull/799))
- Query results now reflect which fields, references and totals you requested. Check conditional fields before using them. Select `version` when passing a projected record to `update`. If `by` can be omitted, narrow the result of `count` or `sum` before reading grouped rows. ([#826](https://github.com/AdiRishi/pakshi/pull/826))
- Order status help in the editor now explains when a buyer pays at the door and what happens if a parcel returns or goes missing. The SDK derives order statuses, receipt news and line details from the shop contract. ([#804](https://github.com/AdiRishi/pakshi/pull/804))
- Staff can see the original refund approval on each payment, even if a provider returns a different amount. One approval covers every receipt used for a return or cancellation. Update the Runtime before reading the new `approval` field on order refunds or `cancellationApproval` on packing details. ([#859](https://github.com/AdiRishi/pakshi/pull/859))
- Shop keeps the rates, limits and line amounts used to calculate tax for the payment method the buyer chose. Staff can pass the `reviewed` ID of a saved revision to `taxes.ofOrder(order, calculation)` to read that version. Omitting the ID still returns the original sale. ([#872](https://github.com/AdiRishi/pakshi/pull/872))

  Update the SDK and Runtime together. The new alpha storage format requires fresh Shop order data.

- Account edits, imports and invitations can keep a person's saved choices and email language after a site stops offering them. New answers still have to match the current options. Sign-in links and address change notices use a language the site supports. ([#831](https://github.com/AdiRishi/pakshi/pull/831))

  The SDK reads a saved email language as `string | null`. Check that the site still offers it before choosing a template.

- Saved selections now read as strings or readonly lists of strings. Filters and reports accept earlier choices. New assignments still use the options you declare. Import `currentOption` from `pakshi` on the server or `pakshi/react` in a component. Before using a saved value as a key in a lookup for current options, call `currentOption(options, value)` and handle `undefined` when the choice is absent or no longer offered. ([#823](https://github.com/AdiRishi/pakshi/pull/823))
- Choose a currency for each seller's goods limit in Studio. If the order uses another currency, market readiness reports unavailable tax and checkout omits that delivery. ([#869](https://github.com/AdiRishi/pakshi/pull/869))

  Update the SDK and Runtime together. In issuer previews and saves, replace bare minor units in `goodsUpTo` with money, for example `money(135, "GBP")` for £135. Keep `null` for no limit.

- Custom Shop checkouts can ask for a company's billing fields with `checkout.open({ billingCountry })` and pass `billing` and a separate parcel `recipient` to `checkout.place`. The invoice keeps the company details through pickup, delivery corrections, exchanges and late cash collection. Shop and direct payments accept the same `BusinessBilling` value with a name, address and optional registrations. Personal purchases need no extra fields. ([#875](https://github.com/AdiRishi/pakshi/pull/875))

  Customer data copies include business billing details and the delivery recipient for orders and unfinished checkouts. Erasing a customer clears those details from Shop and preserves issued invoices and credit notes.

  Update the SDK and Runtime together. This alpha requires fresh Shop order data.

- Studio lets staff correct a delivery recipient separately from the buyer, including while a balance is due. Sent parcels keep their original labels. When a lost parcel arrives after cancellation, the late cash invoice names the buyer at dispatch. ([#877](https://github.com/AdiRishi/pakshi/pull/877))
- Organization owners can choose what each person may do with a site. On the organization page in the Pakshi Cloud console, choose a site under Site permissions, then a person. These permissions cover hosting and never give access to Studio. ([#846](https://github.com/AdiRishi/pakshi/pull/846))
- Use `get` to read a top-level transcript. Lists, draft lists and included products omit it. A transcript with `from` can be `null` after staff replace the source file. Check it before reading the captions. Required transcripts without a source still return their text on published entries. ([#837](https://github.com/AdiRishi/pakshi/pull/837))
- Draft reads now reflect unfinished fields inside groups, list items, blocks and formatted text. Check for `null` before using a draft value, even if publication requires it. Lists and blocks always return arrays, so you can loop over them directly. ([#835](https://github.com/AdiRishi/pakshi/pull/835))

  You can save a partially filled group, list item, block or formatted text back to a draft. Unfinished fields can stay empty.

- Pass `{ ifAccountsActive: [{ id, verifiedEmail }] }` as the second argument to `site.system.batch` to check an account when the changes are saved. Pakshi refuses the whole batch with `condition` if the account cannot sign in or the address is unverified or has changed. Omit `verifiedEmail` to check sign-in eligibility alone. ([#843](https://github.com/AdiRishi/pakshi/pull/843))
- Pass a saved record or `{ id, version }` to `update` on a collection or in a batch to keep earlier selections and multi-currency amounts when replacing nested values. If someone else changed the record, the write fails with `condition`. Reload the record and reconcile the changes before saving again. ([#825](https://github.com/AdiRishi/pakshi/pull/825))
- Workflow starts now refuse selections outside the current options or count limits, including choices inside lists and blocks. Repeated choices count once. Workflow handlers receive empty lists for omitted optional lists and the address supplied at start. Check `address.lines` before using it because the caller can omit it. ([#828](https://github.com/AdiRishi/pakshi/pull/828))

## 0.1.0-alpha.3

### Patch Changes

- [#778](https://github.com/AdiRishi/pakshi/pull/778) [`37659c2`](https://github.com/AdiRishi/pakshi/commit/37659c2d6a8c7badcf23bc9fd0cc440993fd6169) Thanks [@AdiRishi](https://github.com/AdiRishi)! - Set `decimals` on number fields to a whole number from 0 to 100. Pakshi now reports the field path when you define a site with invalid precision, before anyone enters a value.

- [#780](https://github.com/AdiRishi/pakshi/pull/780) [`d479c38`](https://github.com/AdiRishi/pakshi/commit/d479c3883b3b69e00b10f7efc87e09690639e037) Thanks [@AdiRishi](https://github.com/AdiRishi)! - `ActionForm` confirms a successful submission without clearing text or files changed while waiting. If you set `thanks`, the message appears below the edited form. A refusal leaves focus where the visitor is editing.

## 0.1.0-alpha.2

### Patch Changes

- Updated dependencies [051f4b1]
- Updated dependencies [1af977c]
- Updated dependencies [a3dc8e0]
- Updated dependencies [0d5ed07]
  - @pakshi/cli@0.1.0-alpha.2

## 0.1.0-alpha.1

### Patch Changes

- ee2eabe: Use `npm create pakshi my-site` to start a site. The default npm release follows the current alpha, and new sites pin the matching SDK and CLI versions.
- Updated dependencies [ee2eabe]
- Updated dependencies [ee2eabe]
  - @pakshi/cli@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- Publish the first Pakshi alpha. Create a TypeScript site, run it locally with Studio, and deploy it to Cloudflare. Module authors can add their own extensions and providers.

### Patch Changes

- Updated dependencies
  - @pakshi/cli@0.1.0-alpha.0
