# pakshi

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

## 0.1.0-alpha.10

No changes in this release.

## 0.1.0-alpha.9

### Patch Changes

- A custom order page now gets the same return outcome as Pakshi's own page and email. When staff close a return after some items arrived, `returnRequests.requests` from `site.shop.orders.get` has the state `"closed"`. Before, it was `"declined"`. Each request also has `deducts`, which says whether the shop takes the agreed return shipping off the refund. It is false when the shop declined the request before anything arrived, and when the order is cancelled. ([#1034](https://github.com/AdiRishi/pakshi/pull/1034))

  If your order page shows its own text for each return state, add one for `"closed"`, and show `deduction` only when `deducts` is true.

- The agent guide and new sites' `AGENTS.md` now plan for the owner's Cloudflare account unless the brief names a Pakshi Cloud console. They tell an agent with a fresh clone to install the packages before running `npx pakshi info --json`, and what to leave for the next agent. ([#1033](https://github.com/AdiRishi/pakshi/pull/1033))
- The failure guide now explains how to check whether a failed job already did its work before staff retry it. It no longer sends staff to **View details** for a failed job, because only connected apps have that link. It also covers how to finish an interrupted deployment on a standalone site or on Pakshi Cloud. ([#1033](https://github.com/AdiRishi/pakshi/pull/1033))
- The module guides now explain how to keep a module's tables in nightly backups, how to test a package in a site, and where a site sets a payment, invoice, email, courier or tax provider. Use `ON CONFLICT ... DO UPDATE` instead of `INSERT OR REPLACE` in a module. A replaced row can be missing from the nightly copy. ([#1033](https://github.com/AdiRishi/pakshi/pull/1033))
- The operator guides now cover upgrading a standalone site, resuming a stopped rewind and replacing a lost Studio owner on Pakshi Cloud. They name the site permissions you need to read failures, roll back, rewind and restore. A standalone site has no command to replace a lost Studio owner, so keep at least two. ([#1033](https://github.com/AdiRishi/pakshi/pull/1033))

## 0.1.0-alpha.8

### Patch Changes

- The copied account block now says to leave out `optional` for the details in `accounts.required`. Without that change, the block doesn't compile on a site that requires a name or a phone number. ([#1018](https://github.com/AdiRishi/pakshi/pull/1018))
- Staff can close a return they approved, for example when the buyer keeps the items. Before, the request stayed in **Return requests** for good, and the buyer could not ask to return those items again. Items you already received stay recorded and can still be refunded. The buyer's email says what arrived and whether return shipping is still deducted. ([#1015](https://github.com/AdiRishi/pakshi/pull/1015))

  If you cancel an order with an open return request, you can decline or close the request and the buyer gets your reply by email. You can no longer approve it.

  In a staff app, call `decideReturn` with the new decision `"closed"`. `"declined"` still only answers a pending request, so it cannot undo an approval that a colleague made in the meantime.

- The limits guide now covers return requests on the private order page and one-off notices to an audience. The error guide lists the current messages for search settings, rewind times and missing project access. Links about delivery, tax, cash and payment setup open the guide with the steps. ([#1006](https://github.com/AdiRishi/pakshi/pull/1006))
- Use `local.emails()` in site tests to check the HTML body and reply address alongside the subject and plain text. The email, reminder and sailing club guides now test private messages, unanswered requests and confirmed refunds. ([#980](https://github.com/AdiRishi/pakshi/pull/980))
- The guides now explain who can still read a collection with `staff: "hidden"`. Staff with `people.export` get its records and files when they download someone's personal data. Owners and the default Manager role have that permission. Check those roles before you promise a visitor a private journal. ([#1006](https://github.com/AdiRishi/pakshi/pull/1006))
- Enter or paste amounts as Pakshi writes them, such as ₹1,23,456.78, in Studio, product price files and the site's forms and actions. Studio also reads ₹4,999, and pasting several prices into the product list now accepts the currency sign. An amount with the sign of another currency is refused. Before, a visitor or a member of staff who wrote £50 in a rupee field got ₹50. ([#1010](https://github.com/AdiRishi/pakshi/pull/1010))
- A job that calls `site.shop.markets()` now names `site.system.shop` in its error. It used to name a part that doesn't exist. An invalid day in `site.dayRange()` now gets an example of `dayRange` instead of `site.at()`. The editor help for `site.job` shows the business client. ([#1018](https://github.com/AdiRishi/pakshi/pull/1018))
- Text from `html()`, `markdown()` and imported product descriptions keeps where a linked picture leads. A ticket button that links to your booking page no longer opens the picture of the button. ([#1004](https://github.com/AdiRishi/pakshi/pull/1004))
- Studio shows the market and currency when you edit prices in the product list. You can now change regular prices during a sale. The list edits the main market even when you filter by availability in another market. To change prices for another market, open the product. ([#1000](https://github.com/AdiRishi/pakshi/pull/1000))
- The sailing club guide now refunds a sailor only until the trip leaves, even from a page they left open. If you copied its `cancel` action, add the departure check before the refund. Ask the owner who can cancel, until when and how much money goes back. ([#1006](https://github.com/AdiRishi/pakshi/pull/1006))
- The compiler now rejects a file or image in the input of a `query` and points to `action`. Before, the call failed in the browser. The editor help for `query` says that it can run again at any time, so booking, email and charges belong in an action. ([#1018](https://github.com/AdiRishi/pakshi/pull/1018))
- The payment provider guide and Studio now list the Stripe Billing operations to check before enabling card renewals, including cancellation and voiding unpaid renewal invoices. ([#999](https://github.com/AdiRishi/pakshi/pull/999))
- Studio keeps commas in product options such as "Blue, Grey". To enter several values at once, separate them with semicolons or paste one per line. For products with many combinations, choose the values of the variant you want to add. ([#991](https://github.com/AdiRishi/pakshi/pull/991))

  Use `variantLabel(options, title)` from `pakshi/react` to show the same labels as Studio and the cart, checkout and order blocks. Omit the title to show just the options.

- After you take the records of a hosted site back, the **Records** page offers the exact undo for 30 days from that moment, also if somebody asked for another time later and that never began. The Overview still shows it for the first day. The confirmation also says that payments, sent emails and deleted files stay as they are. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- TypeScript now catches form inputs for hidden groups and visitor account edits to fields protected by `changeNeeds`. Use a staff action or an authorized business update for those fields. ([#998](https://github.com/AdiRishi/pakshi/pull/998))

  Let TypeScript infer the field options and the return types of helpers that build fields. For example, replace `field.select<Role, true>({ options, optional: true, changeNeeds: "staff.edit" })` with `field.select({ options, optional: true, changeNeeds: "staff.edit" })`. Type the choices as `readonly Role[]` if needed.

- Set limits for workflow starts and open runs in Pakshi Cloud. When a limit is reached, new runs wait and active runs continue. Upgrade the host and roll out the Runtime to report job attempts. Redeploy standalone sites to report workflow and job attempts in Studio and the CLI. ([#975](https://github.com/AdiRishi/pakshi/pull/975))

## 0.1.0-alpha.7

### Patch Changes

- Visits automatically records button and link clicks on interactive pages. The Runtime records submitted forms and first payments separately. Cross-visit history requires `analytics.identity: "consent"` and a visitor's agreement with `setAnalyticsConsent`. ([#967](https://github.com/AdiRishi/pakshi/pull/967))

  Record custom events with `site.track` and the choices declared in `analytics.events`. Update private reporting before the Runtime. Add the nullable event columns in the packaged Visits stream schema to manually managed tables and streams. Earlier page views still count.

- When no Studio owner can act, an organization owner can request an independent review on Pakshi Cloud. After a 24-hour objection period, a verified installation administrator can invite one named successor. The requester confirms the change after acceptance. Update the installation and site Runtime together. Standalone first setup and ordinary invitations stay separate. ([#966](https://github.com/AdiRishi/pakshi/pull/966))

  Use `site.system.restoreId()` to invalidate pending approvals after a restore or rewind.

- New sites and hosting consoles use Cloudflare Turnstile for public forms and email code requests. Existing sites can enable it with `turnstile: true` in `defineSite`. Existing consoles can use `host --turnstile`. Give deployment and Engine tokens Turnstile edit access before enabling protection. ([#965](https://github.com/AdiRishi/pakshi/pull/965))

  Protect individual visitor actions with `turnstile: true`. Set `turnstile: false` on forms that must work without JavaScript. Usage reports separate verification failures, outages and rate limits.

- Staff can propose changes to outstanding order items, hold the extra stock until a deadline and record direct agreement. Buyers can accept or decline on the private order page. Custom storefronts can use `site.shop.orders.respond` with the proposal shown by `site.shop.orders.get`. ([#951](https://github.com/AdiRishi/pakshi/pull/951))
- Set `shop.returns` to let buyers request a return on their private order page or through `site.shop.orders.requestReturn`. Studio lists open requests and lets staff record a request, approve or decline it, and inspect partial arrivals at a chosen location. Approval leaves stock and payments unchanged. Refund reviews apply the agreed shipping deduction once across the request. ([#953](https://github.com/AdiRishi/pakshi/pull/953))
- Run `pakshi basin plan` to preview the private reporting Worker, stream, catalog, bucket, sink and pipeline. Provide separate sink and reader credentials before applying. After an interrupted create, preview recovery with `--recover` and the verified resource ID. Connect the printed Worker name and redeploy the Runtime. Operators can use `pakshi basin prune` to expire old rows or retire one disconnected site's history. ([#964](https://github.com/AdiRishi/pakshi/pull/964))
- Review an audience send in Studio, find problems across 31 days of email history and open a recipient's record for follow-up. Give staff with `settings.edit` the additional `settings.email_copies` permission to review saved wording. Pakshi checks current record access before showing a copy. ([#954](https://github.com/AdiRishi/pakshi/pull/954))
- Choose how Pakshi indexes each published field and how each search matches it. A site that uses only `fullText` needs no AI Search instance. ([#960](https://github.com/AdiRishi/pakshi/pull/960))

  Replace arrays such as `search: { stories: ["title", "notes"] }` with `search: { stories: { title: "both", notes: "fullText" } }`. Use `fullText` for private fields. Use `semantic` for fields that only AI Search should match. Add `mode: "hybrid"` to existing `find` and `like` options to keep combined results, or choose `fullText` or `semantic`. Replace `exact: true` on `find` with `mode: "exact"`.

  Deploy the updated Runtime and site together. Pakshi rebuilds the index from published content and withdraws passages that no longer belong in AI Search.

- The account and subscription pages now show a pending refund until the provider confirms it or staff record repayment. Use `payment.goingBack`, `payment.confirmed` and `payment.disputed` to show the same amounts on your site. The existing `payment.refunded` total includes all three. A payer or record owner can see these amounts without seeing the other person's details. ([#956](https://github.com/AdiRishi/pakshi/pull/956))

  Replace `payment.refunded` handlers with `refund.approved` for decisions or `refund.succeeded` for provider confirmations. Each original payment in a decision shares the same `approval` ID. A provider dashboard transfer can settle several approvals. Each success reports that approval's share with the same transfer `reference`. The provider's timestamp `at` can precede confirmation. A free cancellation sends only the decision. A provider confirmation does not tell you when the buyer's bank credits the money. The `refund.` prefix is now reserved for Pakshi events.

- In Studio, open Visits and choose Explore events to build shared dashboards. You can group events, follow funnels and journeys, credit referrals, and check who returns. Give staff `website.analytics` for site-wide reports. Amounts still require `payments.read`. Cross-visit reports need the site's consent policy and the visitor's agreement. ([#970](https://github.com/AdiRishi/pakshi/pull/970))

  Update the private reporting Worker before the Runtime. The new reader uses the same Basin event columns as collection.

## 0.1.0-alpha.6

### Patch Changes

- Studio pages can check report names, columns, record actions and initial values at compile time. Add the types returned by `site.report` and `site.action` to `Register` as `reports` and `actions`. Existing pages can keep using dynamic names without changes. ([#941](https://github.com/AdiRishi/pakshi/pull/941))
- The copied checkout block lets a guest tick **I'm buying for a company** and give its legal name, billing address and the registrations of its country, which can differ from the delivery country. A separate field names whoever receives the parcel. Personal buyers get no extra required fields, and unticking the box removes a company saved earlier in that checkout. ([#937](https://github.com/AdiRishi/pakshi/pull/937))

  To add this to a checkout you have already copied, run `npx pakshi update` and review the merge.

- Pakshi can now activate sites with staff access by branch. Update the SDK, CLI, and module SDK together. Before adding the first `staffScope` to an existing site, deploy the current definition with a compatible Runtime. Wait for `npx pakshi status` to show that release as live, then deploy the restriction. A new site can start with restrictions. ([#930](https://github.com/AdiRishi/pakshi/pull/930))

  If deployment or rollback stops for access review, give the release number to a Studio owner. In the live Studio, open **Settings**, then **Team**, and choose **Review a release**. Check who gains or loses access. After approval, retry the deployment or rollback. New bookings can still arrive. Moving an existing booking to another branch or changing the branch directory can require another review.

  Pakshi blocks incompatible Runtimes. If Pakshi cannot verify live restrictions, retry when the Runtime answers or deploy a compatible Runtime with the current restrictions.

  When you return to a record or list in Studio, you see only the records you can still open.

  This update also fixes a Runtime startup error in local development and site tests.

- Guests and signed-in buyers can choose **I'm buying for a company** on the direct payment page. The invoice names the company. The buyer keeps their receipt and access. The choice works without JavaScript and appears for new purchases with `payments.tax` and a main seller in Studio. If the site already supplied `buyer.billing`, the payment link keeps those details private. ([#937](https://github.com/AdiRishi/pakshi/pull/937))
- The hosting console now warns that removing a person or email address can leave a site without a Studio owner. For a planned departure, confirm that the successor can sign in as an owner first. You can still remove access immediately. Removing the last owner does not reopen first setup. ([#944](https://github.com/AdiRishi/pakshi/pull/944))
- Add a translated button to a named email with `action` and a single `"button"` slot in its layout. Studio previews and tests use a fictional URL. Supply the real `actionUrl` when you send the message. Automatic form replies cannot use these messages. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Use `layout` in a named site email to order the heading, greeting, note and groups of facts. Receipts can show a table with a total that staff edits cannot remove. Automatic form replies can group answers but cannot include a total. Existing messages keep their order. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Use `optional: ["room"]` in a named email to omit the room row in HTML and plain text when you send a booking without a room. Totals and placeholders still require values. Studio flags saved wording that uses a newly optional value and falls back to the site's wording for that field. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Studio keeps your edits when a colleague changes an order. Review the latest buyer, delivery or pickup details, then reapply your edits before saving. ([#940](https://github.com/AdiRishi/pakshi/pull/940))

  Callers of `orders.change_buyer` must now pass the `revision` from the `orders.get` result used to fill the form. If the order changes, review the new details before trying again.

- Choose the initial Studio columns for a form, records or content with `views: [{ table: ["company", "date", "agreedDate", "confirmed"] }]`. Studio keeps the row title first and honors saved column choices. Automatic tables now put fields from `todo` first, including checkboxes. ([#941](https://github.com/AdiRishi/pakshi/pull/941))

  For self-hosted sites, update `@pakshi/cli` alongside `pakshi` and redeploy before using an ordered table.

- Keep email audience selection tied to the initiating staff member and live release. Nested site functions cannot change records or start workflows during selection. Studio cannot run an audience yet. ([#948](https://github.com/AdiRishi/pakshi/pull/948))
- Tax providers can supply `recording: { record, reverse, lookup }` in `defineTaxProvider`. Shop records numbered sales and reverses credits with the original provider, even after a change of calculator. Providers that only calculate tax need no changes. ([#936](https://github.com/AdiRishi/pakshi/pull/936))

  Use `operation` as the idempotency key for each write. After a restore or an uncertain reply, Shop asks `lookup` for the reference. Return `{ pending: true }` while the result is unknown and `{ absent: true }` only when Shop can safely repeat the write.

  Staff can read references in `taxes.ofOrder` and see unconfirmed entries in Studio. Keep the original provider installed with its keys for future credits.

- Before a rewind or restore, the CLI now shows the UTC cutoff and explains what happens to later changes. A rewind by time can discard changes from a few minutes before the requested time. Neither command reverses payments, recalls messages or cancels shipments. ([#945](https://github.com/AdiRishi/pakshi/pull/945))
- Connect an invoicing authority with `defineInvoiceProvider` from `@pakshi/module`. Install it as `payments.invoiceProvider` to register invoices and credit notes before buyers receive them. Pakshi looks up an unanswered submission before sending the document again. ([#939](https://github.com/AdiRishi/pakshi/pull/939))

  Once a release enables registration, later releases must keep an invoice provider. Resolve outstanding submissions with the original provider before switching. If the connection fails, Pakshi holds the affected copies until the authority accepts them.

- After each restore or rewind, Shop starts a fresh series of order numbers. Existing orders keep their numbers. In Studio, search for the complete number with or without the leading `#`. ([#946](https://github.com/AdiRishi/pakshi/pull/946))

  Sales reports now return order numbers as text. Keep the full number in reports and use the order ID for integrations.

- Guests can tick **I'm buying for a company** in the built-in Shop checkout and give its legal name, billing address and the registrations of its country. The invoice names the company, while the contact and the delivery stay as they are. Leaving the box unticked removes a company saved earlier in that checkout. Personal buyers see no company fields. The choice appears once the shop has seller details in Studio, because the shop issues no invoices without them. ([#937](https://github.com/AdiRishi/pakshi/pull/937))

  The form also has an optional recipient name for an order that goes to somebody else. Everything works without JavaScript.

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
