# @pakshi/cli

## 0.1.0-alpha.4

### Minor Changes

- Run `pakshi info` or `pakshi info --json` to see the installed versions, framework, configured modules, release responsibility and local guides. The report flags missing settings and version mismatches without signing in or deploying. ([#799](https://github.com/AdiRishi/pakshi/pull/799))

### Patch Changes

- Pakshi rechecks saved data before a release goes live, including on rollback. If a late edit leaves a required field empty or uses a block the candidate cannot render, the previous release stays live. Repair the entry by ID and retry. Interrupted checks resume in pages. ([#816](https://github.com/AdiRishi/pakshi/pull/816))
- Invoices can bill a business at its own address and show its tax and registration numbers with the buyer's labels. Individual buyers still need no business details. Shop invoices show the accepted tax calculation ID and keep the rates used for each line. ([#873](https://github.com/AdiRishi/pakshi/pull/873))

  Update the SDK and Runtime together. When reading an invoice, check `buyer.kind` before reading a business buyer's `taxNumber` and `otherNumbers`. Each number includes its name. The new alpha format requires fresh invoice data and archives.

- After staff cancel an unpaid exchange upgrade, they can refund the remaining value of the returned items on the original order. ([#865](https://github.com/AdiRishi/pakshi/pull/865))
- The `money.payment` staff operation now returns confirmed transfers for approved refunds, including each transfer's reference, amount, date and original approval. A bank return keeps the first confirmation on file. Refunds marked complete by hand have no provider reference. ([#860](https://github.com/AdiRishi/pakshi/pull/860))
- The Pakshi Cloud installer now asks for the display name shown on the console and in email. Keep using the installation name from `--name` to confirm changes and update the same Cloudflare resources. ([#839](https://github.com/AdiRishi/pakshi/pull/839))
- The Cloud console shows site pages and actions according to each person's permissions. Owners and installation administrators also need explicit permissions to work on a site. ([#846](https://github.com/AdiRishi/pakshi/pull/846))
- Organization owners can invite the first Studio owner in the Pakshi Cloud console. On the organization page, choose First Studio owner beside a site and enter the person's email address. The page says whether the invitation is queued, an earlier one is still open or the first setup is closed. An owner can replace an open invitation. ([#851](https://github.com/AdiRishi/pakshi/pull/851))
- Billing corrections keep the original supply date, place and tax on the uncredited items. A later return credits the corrected buyer. Credit notes that cover several tax calculations show the invoice number and calculation ID beside each item. ([#879](https://github.com/AdiRishi/pakshi/pull/879))

  Update the SDK and Runtime together to read `calculation` on credit lines. The field is absent for invoices without a saved calculation.

- Pakshi now reports invalid selection defaults when it checks a site definition. Choose a current option for a single selection or a list within the field's limit for multiple selections. Repeated choices count once. ([#827](https://github.com/AdiRishi/pakshi/pull/827))

  Page actions and queries check defaults before passing them to your code, including text and number defaults. For a search box that can be blank, use `optional: true` instead of an empty text default. Clearing an optional list gives the handler an empty list.

- Pass `buyer.billing` to `site.payments.start` to put a business's legal name, billing address and registration numbers on its invoices and credits. Renewals keep the same billing details. The person who buys still receives the receipt and access. ([#874](https://github.com/AdiRishi/pakshi/pull/874))

  Update the SDK and Runtime together. This alpha requires fresh Payments data.

- When a provider collects a renewal that differs from the agreement, staff can see both amounts, check the access deadline and open the Stripe invoice. They can stop billing or close the alert without counting the payment as a renewal. When staff end a subscription after access has closed, Studio shows when access ended and says if the provider still needs to confirm that billing has stopped. A confirmed cancellation stays visible even if the invoice still shows a payment. ([#856](https://github.com/AdiRishi/pakshi/pull/856))
- Keep events and direct webhooks separate when a handler sends identical data with different `once` keys. Reusing a key for the same event or webhook still sends only the first message. ([#781](https://github.com/AdiRishi/pakshi/pull/781))
- When a text field becomes an email field, Pakshi now lowercases addresses saved by older site versions during the rollout. The live site can find those records and form submissions immediately and reject duplicate addresses on unique fields. ([#816](https://github.com/AdiRishi/pakshi/pull/816))
- Pakshi Cloud checks each hosting action against the permissions an organization owner granted for that site. Project logins and deploy keys can only narrow those permissions. Hosted deployments no longer issue Studio owner links. The owner command remains available for standalone sites. ([#846](https://github.com/AdiRishi/pakshi/pull/846))

  The CLI now reports hosted domain changes without requiring permission to read site status. A production login no longer promises preview access.

- Report when an existing Worker calls `withPakshi` but exports the original handler. Run the Worker and check `/pakshi/release` to verify the integration. ([#797](https://github.com/AdiRishi/pakshi/pull/797))

  `pakshi add` and `pakshi generate` now report whether they created, refreshed or kept `src/pakshi.gen.ts`. Both commands refuse to overwrite an unrelated file at that path.

- Signing in to Pakshi Cloud no longer adds people to an organization. New installations start with an administrator and no organizations. Open Organizations and choose New organization before creating the first site. ([#838](https://github.com/AdiRishi/pakshi/pull/838))
- Studio asks whether the shop collects tax in the country of the business address. Changing the address or retrying a rate lookup leaves registrations intact. ([#870](https://github.com/AdiRishi/pakshi/pull/870))

  Update the SDK and Runtime together. The invoice country response now includes `taxNumber.neededForPayments` so editors can ask for a required number even when the shop collects nowhere.

- Use `pakshi owner <email>` to invite the first Studio owner on a standalone site. Studio emails the invitation when the site has mail configured. Otherwise, pass the one-time link to the recipient privately. Deployment credentials can no longer reset a staff password or reopen setup after the last owner leaves. ([#848](https://github.com/AdiRishi/pakshi/pull/848))
- Invoices and credit notes can show the authority's registration number without a QR code. If your site uses `invoices.get`, check `registration?.code` before rendering a QR code. ([#878](https://github.com/AdiRishi/pakshi/pull/878))
- Studio now reports a failed form notification without telling staff that nobody received the message. A retry still skips recipients who already received it. ([#788](https://github.com/AdiRishi/pakshi/pull/788))
- Pakshi checks the live site's required fields, block types and references before restoring records, confirming holds or showing approved copies. Older releases can no longer assign duplicate values to live unique keys. ([#814](https://github.com/AdiRishi/pakshi/pull/814))

  Publishing checks every translation affected by a shared edit. Taking down a translation cannot leave a page online only in languages the live site no longer uses.

  Deleting an entry fails if clearing a reference would reveal a block the site cannot display.

- When the Runtime refuses activation after a hosted deployment or rollback switches visitors, Pakshi Cloud now restores the previous site. A refused first launch stays offline. Fix the reported problem and retry the deployment. ([#819](https://github.com/AdiRishi/pakshi/pull/819))
- On Pakshi Cloud, `secret delete` and `destroy` now report success with just the corresponding delete permission. `destroy` prints the deletion deadline while the site goes offline. The CLI checks access to site status before starting a rollback or rewind so a missing permission leaves the release and records unchanged. ([#854](https://github.com/AdiRishi/pakshi/pull/854))
- Each site on Pakshi Cloud now belongs to one organization. Use Organizations in the console to manage membership. Run `pakshi transfer` with the receiving organization's name. The transfer API and the release field in `pakshi info --json` now use `organization` instead of `team`. ([#841](https://github.com/AdiRishi/pakshi/pull/841))
- Only an owner of the organization hosting a site can nominate its first Studio owner. Studio sends the invitation by email. Transferring a site cancels pending first invitations and preserves existing staff. ([#849](https://github.com/AdiRishi/pakshi/pull/849))
- Keep failed jobs in Studio and out of staff emails when an installed module sets `isQuiet: true`. ([#782](https://github.com/AdiRishi/pakshi/pull/782))
- After a restore, payments staff can see which invoice number two documents share and dismiss the warning. Settings staff still need to confirm the next number. ([#784](https://github.com/AdiRishi/pakshi/pull/784))
- Shop can refund both parcels when a lost parcel arrives after a resend and fills the rest of a prepaid order. Each refund uses its own share of the payments and tax. ([#864](https://github.com/AdiRishi/pakshi/pull/864))
- When a release and a rollback happen in the same millisecond, visitors, Studio and waiting jobs now use the release activated last. ([#811](https://github.com/AdiRishi/pakshi/pull/811))
- Keep local records when moving or copying a Pakshi site. Stop the development server first and include `.pakshi/data` with the source. Each copy can run independently. A source-only clone starts empty. ([#796](https://github.com/AdiRishi/pakshi/pull/796))
- Pakshi now refuses a write from another release if the live site would read a missing required value inside a record or a block it can no longer display. Nested defaults and saved choices still work. ([#812](https://github.com/AdiRishi/pakshi/pull/812))
- Installation administrators can repair a site and change its email limit on the Installation page of Pakshi Cloud without access to that site. The page links to a site only for administrators who can open it. ([#846](https://github.com/AdiRishi/pakshi/pull/846))
- Shop refunds each returned item against the payments that covered its parcel, even when parcels come back out of order. An exchange leaves only the unused portion of each payment available for other refunds on the original order. ([#862](https://github.com/AdiRishi/pakshi/pull/862))
- The Runtime now lists which order fields a receipt link can show. New business-only fields stay private by default. Existing receipts show the same details. ([#804](https://github.com/AdiRishi/pakshi/pull/804))
- Accept or decline each Pakshi Cloud organization invitation in Sites. Signing in alone gives you no membership. Owners and administrators can resend or revoke an invitation. Each invitation expires after seven days. ([#843](https://github.com/AdiRishi/pakshi/pull/843))
- Pakshi Cloud calls organization roles Owner and Member. ([#842](https://github.com/AdiRishi/pakshi/pull/842))

  The administrator who creates an organization becomes its first owner. Add another owner before the last one leaves or changes roles. Leave all organizations and give up administrator access before deleting your console account.

- Shop keeps the original prices, discounts and tax on each order, including exchanges. Staff can read the accepted quote after a change. Credit notes reflect the amounts invoiced, even when the buyer changed the order before paying the balance. ([#861](https://github.com/AdiRishi/pakshi/pull/861))
- The Payments staff API can correct company details on an invoice without changing the payer, place of supply or tax. Future subscription payments use the corrected billing details. Retrying a correction keeps each payment's documents and receipt together. ([#880](https://github.com/AdiRishi/pakshi/pull/880))

  Staff need `payments.record` and an authenticator code to issue a correction. Staff with `payments.read` can still review the buyer. Studio's personal correction form is available only for individual invoices.

- During a rollout, records saved by a different site version must still supply the values the live release requires. This includes a new version serving visitors before activation. Pakshi checks the whole batch before committing it and accepts existing values and live defaults. ([#812](https://github.com/AdiRishi/pakshi/pull/812))
- Pakshi now refuses a draft update that would erase a private field omitted from a group, list item or block. Read the draft with `withPrivate: true` before editing the whole value. To clear a private field in an unfinished draft, send `null` for it. ([#834](https://github.com/AdiRishi/pakshi/pull/834))

  Record updates also protect private fields inside groups in formatted text blocks.

- The built-in account page shows saved choices and email languages the site no longer offers. If someone changes your details while the page is open, saving returns a conflict. Reopen the account page to review the latest details before saving. ([#831](https://github.com/AdiRishi/pakshi/pull/831))
- Staff can correct published content and add translations without replacing retired choices. New entries and withdrawn translations still need current values. Scheduled publications keep the values staff checked, even after another edit. Invalid hidden answers stay in the draft. ([#817](https://github.com/AdiRishi/pakshi/pull/817))
- You can correct a record without replacing a retired choice or changing a saved amount in a withdrawn currency. Keep the item IDs when editing a list or moving its items. New records, upserts and new items still need current values. ([#822](https://github.com/AdiRishi/pakshi/pull/822))
- Staff can see the original refund approval on each payment, even if a provider returns a different amount. One approval covers every receipt used for a return or cancellation. Update the Runtime before reading the new `approval` field on order refunds or `cancellationApproval` on packing details. ([#859](https://github.com/AdiRishi/pakshi/pull/859))
- Shop can refund or exchange a replacement using the payments that funded it. One approval covers the original purchase and any paid upgrades. Earlier refunds reduce what can go back, and each credit note refers to the sale it corrects. ([#866](https://github.com/AdiRishi/pakshi/pull/866))

  When staff cancel a paid exchange, Shop refunds the original payments for undelivered items, including parcels still in transit, along with the remaining upgrade charge. Delivered items and saved returns keep their share of the original payments.

  If staff cancel an unpaid upgrade after an earlier exchange, they can refund the original purchase and each paid upgrade on the orders that collected them.

- Pakshi checks collection defaults before preparing a release, including defaults inside groups, lists and blocks. A retired choice can stay on a saved record, but a new default must use a current choice. ([#815](https://github.com/AdiRishi/pakshi/pull/815))
- Pakshi checks changed fields against saved records, approved copies and published translations before preparing a release. It also refuses a reference that would point to a missing entry. Keep a block renderer until you have migrated the blocks that use it. An options-only edit leaves historical choices readable without scanning the collection. ([#815](https://github.com/AdiRishi/pakshi/pull/815))
- If the Runtime refuses activation after a standalone deploy or rollback, Pakshi returns visitors to the previous release when it is still active and the rejected version still has traffic. If the activation reply is lost, Pakshi checks the site and Runtime before reporting success. ([#818](https://github.com/AdiRishi/pakshi/pull/818))
- Shop keeps the rates, limits and line amounts used to calculate tax for the payment method the buyer chose. Staff can pass the `reviewed` ID of a saved revision to `taxes.ofOrder(order, calculation)` to read that version. Omitting the ID still returns the original sale. ([#872](https://github.com/AdiRishi/pakshi/pull/872))

  Update the SDK and Runtime together. The new alpha storage format requires fresh Shop order data.

- Filtering the sales report by customer keeps the currency menu open if the report finishes loading while you choose a currency. ([#821](https://github.com/AdiRishi/pakshi/pull/821))
- Account edits, imports and invitations can keep a person's saved choices and email language after a site stops offering them. New answers still have to match the current options. Sign-in links and address change notices use a language the site supports. ([#831](https://github.com/AdiRishi/pakshi/pull/831))

  The SDK reads a saved email language as `string | null`. Check that the site still offers it before choosing a template.

- Choose a currency for each seller's goods limit in Studio. If the order uses another currency, market readiness reports unavailable tax and checkout omits that delivery. ([#869](https://github.com/AdiRishi/pakshi/pull/869))

  Update the SDK and Runtime together. In issuer previews and saves, replace bare minor units in `goodsUpTo` with money, for example `money(135, "GBP")` for £135. Keep `null` for no limit.

- Staff can finish translating a list item or block after one of its shared choices retires. Pakshi keeps the choice already published for that item and checks the new translation against the current rules. ([#830](https://github.com/AdiRishi/pakshi/pull/830))

  Review and import checks now flag changes that would empty a required list in another published language. Import checks also run the site's rules in every language the import would publish.

  When an import uses item IDs to keep retired choices, include the same ID in each translation of that item.

- Custom Shop checkouts can ask for a company's billing fields with `checkout.open({ billingCountry })` and pass `billing` and a separate parcel `recipient` to `checkout.place`. The invoice keeps the company details through pickup, delivery corrections, exchanges and late cash collection. Shop and direct payments accept the same `BusinessBilling` value with a name, address and optional registrations. Personal purchases need no extra fields. ([#875](https://github.com/AdiRishi/pakshi/pull/875))

  Customer data copies include business billing details and the delivery recipient for orders and unfinished checkouts. Erasing a customer clears those details from Shop and preserves issued invoices and credit notes.

  Update the SDK and Runtime together. This alpha requires fresh Shop order data.

- Staff with `orders.edit` and a fresh authenticator code can use `orders.correct_invoice` to correct the business billing details on one Shop invoice. The replacement covers only the remaining items. A correction keeps the original tax, delivery details and payments intact. ([#882](https://github.com/AdiRishi/pakshi/pull/882))
- Studio lets staff correct a delivery recipient separately from the buyer, including while a balance is due. Sent parcels keep their original labels. When a lost parcel arrives after cancellation, the late cash invoice names the buyer at dispatch. ([#877](https://github.com/AdiRishi/pakshi/pull/877))
- Pakshi Cloud records individual hosting permissions for each site. Organization owners can grant or revoke a permission for an accepted member. Leaving an organization or transferring a site ends its grants. ([#845](https://github.com/AdiRishi/pakshi/pull/845))
- Organization owners can choose what each person may do with a site. On the organization page in the Pakshi Cloud console, choose a site under Site permissions, then a person. These permissions cover hosting and never give access to Studio. ([#846](https://github.com/AdiRishi/pakshi/pull/846))
- Staff can correct the company on an invoice from its page in Studio. For a personal purchase, they can bill a company instead. The form asks for the legal name, billing address and the registration numbers of the company's country. Shop invoices need `orders.edit` and Payments invoices need `payments.record`. Both ask for an authenticator code. ([#883](https://github.com/AdiRishi/pakshi/pull/883))

  If the reply is lost, Studio repeats the same request and opens the invoice that was issued. When one credit note covers several invoices, each invoice shows only its own part as credited.

- Studio now reports failed list refreshes and lets staff retry. Empty lists no longer give a false all-clear. If rows are already visible, they keep their selection and keyboard focus. ([#803](https://github.com/AdiRishi/pakshi/pull/803))
- Use `get` to read a top-level transcript. Lists, draft lists and included products omit it. A transcript with `from` can be `null` after staff replace the source file. Check it before reading the captions. Required transcripts without a source still return their text on published entries. ([#837](https://github.com/AdiRishi/pakshi/pull/837))
- You can transfer a site on Pakshi Cloud after its first deployment was refused. Once the site goes live, the receiving organization can invite its first Studio owner. ([#850](https://github.com/AdiRishi/pakshi/pull/850))
- Pass `{ ifAccountsActive: [{ id, verifiedEmail }] }` as the second argument to `site.system.batch` to check an account when the changes are saved. Pakshi refuses the whole batch with `condition` if the account cannot sign in or the address is unverified or has changed. Omit `verifiedEmail` to check sign-in eligibility alone. ([#843](https://github.com/AdiRishi/pakshi/pull/843))
- Payment alerts now show the provider's payment reference and collection time when the amount differs from the agreed debit. Staff can still check the original receipt after a correction or reversal. ([#855](https://github.com/AdiRishi/pakshi/pull/855))
- When an entry stays online past its scheduled end, Studio tells staff who can publish that collection. They can retry or dismiss the failed withdrawal. ([#784](https://github.com/AdiRishi/pakshi/pull/784))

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
