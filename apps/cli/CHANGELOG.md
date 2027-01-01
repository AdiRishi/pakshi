# @pakshi/cli

## 0.1.0-alpha.11

### Minor Changes

- Studio now asks the site what became of a save whose reply was lost, instead of guessing from a list. Stock adjustments, counts, transfers and deliveries, pickup locations, returns, cancelled parcels, exchanges and refund approvals say whether the earlier try was saved. Staff who changed a number since then see that, and nothing is added or refunded a second time. ([#1038](https://github.com/AdiRishi/pakshi/pull/1038))

  **Duplicate** makes the whole copy in one step, with every translation and a product's prices. Trying again after a lost connection opens that copy, including what a colleague has written in it since. Copying a product now checks the same field permissions as writing one.

  `stock.save_location` accepts an optional `once` key. Retrying with the same key and details returns the first answer, even if somebody has changed the location since. Deploying adds one column to the site's database. Sites built earlier keep working.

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

### Minor Changes

- If no Studio owner of a standalone site can act, a Super Administrator of its Cloudflare account can now appoint another with `pakshi recover`. Pakshi emails the owners if the site has email, and they have 24 hours to object. Without a confirmed notice, the administrator has to say that they go on anyway, and Studio records it. The new owner sets up their own sign-in before the change. Cloudflare asks the administrator to approve each step through a private OAuth client that they create, and the site's Runtime checks their role itself. A deployment token can't approve it. Deploy the site with this version before you need the command. The deploy guide has the steps. ([#1036](https://github.com/AdiRishi/pakshi/pull/1036))

## 0.1.0-alpha.9

### Patch Changes

- Inventory says that units are held for checkouts or draft orders. Before, it described the units in an unsent draft as being paid for. ([#1030](https://github.com/AdiRishi/pakshi/pull/1030))
- Studio waits for the currency of another market before you can edit its promotions and price lists. Typing an amount while the page was still loading could save ¥2,500 instead of ¥25. ([#1030](https://github.com/AdiRishi/pakshi/pull/1030))
- Someone invited to become a Studio owner can now cancel the required authenticator setup and return to it on the same page. Studio shows "Accept ownership" only after they connect the app. If more than ten minutes pass after they sign in, the page asks them to sign in again so they can still accept. ([#1031](https://github.com/AdiRishi/pakshi/pull/1031))

## 0.1.0-alpha.8

### Patch Changes

- When staff change the currency of a bill, an amount field or a tax limit, Studio keeps the number they typed, so 25 pounds become 25 yen. It asks for the amount again if the other currency cannot say it, such as 25.99 in yen. A bill used to turn £25 into ¥2,500. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- Print `npx @pakshi/cli` in the commands that `basin` and `secret set` tell you to run, so they work without a global installation. For a host, the follow-up command names the account and the installation. ([#1014](https://github.com/AdiRishi/pakshi/pull/1014))
- Keep Pakshi's corrections to a copied block after a Git merge that took the newer `pakshi.blocks.json` but the older file. `npx pakshi update` reported the block as current, and a later update removed the corrections. It now leaves the file alone and explains how to continue. ([#1014](https://github.com/AdiRishi/pakshi/pull/1014))
- A browser agent that moves an event in a Studio calendar must now give a full date and time. A date alone used to move the event to midnight, and 25:00 moved it to the next day. The agent is also told at once when the clocks skip that time. ([#1011](https://github.com/AdiRishi/pakshi/pull/1011))
- A calendar of records in Studio now says when it couldn't refresh and offers to try again. It keeps the events that it already had. Without any, it shows the error in place of days that look free. ([#1011](https://github.com/AdiRishi/pakshi/pull/1011))
- The calendar of records in Studio shows a loading sign until every booking of the chosen days has arrived. It used to show empty days that looked free. **Download** in this view is now called **Download all dates**, because the file is not limited to the days on screen. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- Ask for `origin` and `cloud` in `pakshi.json` when CI has `PAKSHI_DEPLOY_KEY` and the file is missing. The command asked for a Cloudflare API token, which a project on Pakshi Cloud doesn't need. ([#1014](https://github.com/AdiRishi/pakshi/pull/1014))
- Staff can close a return they approved, for example when the buyer keeps the items. Before, the request stayed in **Return requests** for good, and the buyer could not ask to return those items again. Items you already received stay recorded and can still be refunded. The buyer's email says what arrived and whether return shipping is still deducted. ([#1015](https://github.com/AdiRishi/pakshi/pull/1015))

  If you cancel an order with an open return request, you can decline or close the request and the buyer gets your reply by email. You can no longer approve it.

  In a staff app, call `decideReturn` with the new decision `"closed"`. `"declined"` still only answers a pending request, so it cannot undo an approval that a colleague made in the meantime.

- If staff say that a parcel was not sent after all, Studio now asks them to tell a buyer who already has the dispatch email. It used to say that the buyer gets no email, also after that email had gone out. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- Retry emails automatically while Cloudflare finishes setting up the sending domain. Previously they stopped with an unclear result that staff could not retry. ([#1016](https://github.com/AdiRishi/pakshi/pull/1016))
- Keep a private copy when staff successfully retry an email after the failed attempt's copy has expired. Previously the saved copy was unavailable on sites with a short `email.archiveDays`. ([#1016](https://github.com/AdiRishi/pakshi/pull/1016))
- Send an email when staff retry a failure after its delivery history has expired. Previously the problem disappeared and nothing was sent. ([#1016](https://github.com/AdiRishi/pakshi/pull/1016))
- An organization now shows which invitations can't be accepted any more, for example because the person who sent one is no longer an owner. Resend it to invite the person again. If the person changed their email address, revoke it and invite the new one. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- `entries.find` on `pakshi/staff` now refuses a collection that the member of staff can't read, unless one of your `accounts.fields` points at it. Before, someone with only `people.edit` could look up names in an enquiry form that their role doesn't include. ([#1017](https://github.com/AdiRishi/pakshi/pull/1017))

  When staff choose an entry from a collection that they can't read, the search now looks only at its title. Before, typing a phone number could tell them which family has it. This also covers `records.choices` and `content.choices`.

- Delete all invoices and credit notes on the night their retention ends. The nightly job handled 50 documents and failed when it deleted the files of more than 16 at once. On a busy site, buyers' names and addresses stayed longer than the business chose. ([#1013](https://github.com/AdiRishi/pakshi/pull/1013))
- Refuse `npx pakshi failures --limit` below 1. With 0, the command reported that nothing had failed. ([#1014](https://github.com/AdiRishi/pakshi/pull/1014))
- The nightly cleanup deletes all abandoned checkouts after 30 days again. It used to stop at an unpaid order that staff had edited or partly refunded, for example after they recorded money that never came. That order and the checkouts after it then kept names and addresses. The next nightly run deletes them. An order with an approved refund stays, because its credit note is part of your accounts. ([#1015](https://github.com/AdiRishi/pakshi/pull/1015))
- The email about a form answer names each choice as visitors see it. It no longer shows a title from a private field, an unpublished draft or a change that waits for approval. If a branch and a class both have the ID `leeds`, each now has its own name. ([#1017](https://github.com/AdiRishi/pakshi/pull/1017))
- Studio's home page now says when its latest check for work failed and offers to try again. It used to keep saying that nothing was waiting. ([#1011](https://github.com/AdiRishi/pakshi/pull/1011))
- Set daily limits in Pakshi Cloud for notices, letters, their combined recipients and sign-in codes. Site readers can check capacity and retry times in Usage. Upgrade the host first to keep existing settings and active windows, then roll out the Runtime. Standalone sites can also report attempts and provider acceptances after redeployment. ([#972](https://github.com/AdiRishi/pakshi/pull/972))
- On Pakshi Cloud, errors from Cloudflare or a site's Runtime no longer tell people to check their connection, open the Cloudflare dashboard or set `CLOUDFLARE_API_TOKEN`. They say what failed. If the Engine token is rejected or lacks a permission, they name the command that replaces it for this installation. A site's problems page shows this too. ([#1021](https://github.com/AdiRishi/pakshi/pull/1021))
- On Pakshi Cloud, Studio now shows the address that readers see on emails, such as school@mail.sites.example, in place of the `email.from` address in the site's code. If Cloudflare refuses that address, staff read that the host has to set it up, and not the site. Upgrade the host before the sites. An older host cannot answer this question. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- Choose `observe` or `pilot` for traffic when installing Pakshi Cloud. Upgrades keep the saved default and older installations start in observation mode. Administrators can review burst samples and change a site's limits under **Installation**, **Usage**. The pilot limits site CPU and subrequests and refuses bursts per Cloudflare location. Test checkout and callbacks before using it on a public site. ([#971](https://github.com/AdiRishi/pakshi/pull/971))
- Enter or paste amounts as Pakshi writes them, such as ₹1,23,456.78, in Studio, product price files and the site's forms and actions. Studio also reads ₹4,999, and pasting several prices into the product list now accepts the currency sign. An amount with the sign of another currency is refused. Before, a visitor or a member of staff who wrote £50 in a rupee field got ₹50. ([#1010](https://github.com/AdiRishi/pakshi/pull/1010))
- After you save a stock count, Studio shows how many items or sets you can sell, even if you go back to the inventory list while the count saves. ([#981](https://github.com/AdiRishi/pakshi/pull/981))
- Keep the original reason in `access.ended` when a gift is withdrawn or a payment is refunded after access has already expired. ([#1002](https://github.com/AdiRishi/pakshi/pull/1002))
- Keep accounts created with `site.system.accounts.add` when a visitor has verified their email but left the sign-in questions unanswered. Nightly cleanup could delete these accounts after a day. ([#1002](https://github.com/AdiRishi/pakshi/pull/1002))
- Keep a failed invoice or credit note in Studio until staff try it again or dismiss it. Pakshi forgot the failure after 30 days and what the document needs after 60, so a later retry did nothing. Once staff have fixed the cause and try again, the buyer still gets the document by email. ([#1013](https://github.com/AdiRishi/pakshi/pull/1013))
- Number a late invoice in the format the business uses today. An invoice that was refused because its number was too long kept the format from the day of the sale, so changing it in Studio did not help. The seller's details still come from the day of the sale. ([#1013](https://github.com/AdiRishi/pakshi/pull/1013))
- Studio's media library now ignores accents and capitals when staff search names and descriptions. Typing "ecole" or "école" finds "École.jpg", as it already does in lists of content. ([#1007](https://github.com/AdiRishi/pakshi/pull/1007))
- Text from `html()`, `markdown()` and imported product descriptions keeps where a linked picture leads. A ticket button that links to your booking page no longer opens the picture of the button. ([#1004](https://github.com/AdiRishi/pakshi/pull/1004))
- Keep Studio and the local data open in `vite dev` and `npx pakshi dev` when an added module or tax calculator can't start in the Workers runtime, for example because it makes a random ID while it loads. Pakshi goes on with the version from before, says what is wrong and loads the corrected file. Before, you had to restart the server. ([#1014](https://github.com/AdiRishi/pakshi/pull/1014))
- If a domain has stopped working since you opened the page, **Make it the main address** now says that the main address hasn't changed. It used to confirm the change. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- Pakshi Cloud administrators can limit managed file storage for live sites, pooled previews, organizations and the installation. Uploads reserve space before the first part arrives. Reads, cleanup, invoices and backups stay available at the limit. Upgrade the host and roll out the Runtime before relying on the counts. Standalone owners can check storage in Studio and with `pakshi usage`. ([#977](https://github.com/AdiRishi/pakshi/pull/977))
- Staff can find a country for a market without typing its accents, such as "reunion" for Réunion. ([#1011](https://github.com/AdiRishi/pakshi/pull/1011))
- **Undo** after you take an entry out of a menu in Studio now puts back only that entry. It used to restore the whole menu and lose what you changed since. It does nothing if the entry is there again, such as after **Discard**. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- mIPS now checks the currency code and decimal places in both the merchant settings and payment replies. If mIPS returns a symbol or an unknown code, Pakshi keeps the payment unresolved and checks again. ([#999](https://github.com/AdiRishi/pakshi/pull/999))
- Studio now checks directory assignments for counts and reminders from installed modules. These items stay out of staff email. For other problems, each kind in a module gets its own reminder interval. ([#996](https://github.com/AdiRishi/pakshi/pull/996))
- Before you move a hosted site to another of your organizations, the console says if Pakshi has no saved source for the live release. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- Show and filter number fields with all the decimal places that they allow. A latitude with `decimals: 6` no longer reads as -20.165 in Studio lists and form emails. Typing -20.164722 into its filter no longer searches from -20. Limits read exactly as the site wrote them, so 0.0001 no longer reads as 0. ([#1010](https://github.com/AdiRishi/pakshi/pull/1010))
- Canceling an upload in Studio now takes effect at once, even while the connection is down or a request gets no answer. It used to hold back later uploads. Staff can also send a canceled file again right away, without the cancellation stopping the new upload halfway. ([#1011](https://github.com/AdiRishi/pakshi/pull/1011))
- Refuse `npx pakshi restore` and `npx pakshi secret set` for a site with `ownTool: true` before its first upload. They could create Workers that the site's own deployment tool manages. `restore` also checks the backup folder before it builds the site. ([#1014](https://github.com/AdiRishi/pakshi/pull/1014))
- Search payments by amount and currency. In Studio, "12.50 EUR" now finds only euro payments. An amount without a currency code still finds it in every currency the site takes. ([#1013](https://github.com/AdiRishi/pakshi/pull/1013))
- On Pakshi Cloud, a preview's email inbox asks the reviewer to try again in a minute when the preview doesn't answer. Before, the request failed without a reason. ([#1021](https://github.com/AdiRishi/pakshi/pull/1021))
- When a private job fails and its public details are `null`, the Runtime keeps the private payload out of the failure record and Studio. ([#995](https://github.com/AdiRishi/pakshi/pull/995))
- The **Problems** page of a hosted site now says when it couldn't check for stopped jobs. It used to say that nothing broke, or to show no log at all if the installation's Cloudflare token lacked a permission. It also stays readable during a release, when it used to run into its own limit and show a refusal in place of the errors. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- Studio shows the market and currency when you edit prices in the product list. You can now change regular prices during a sale. The list edits the main market even when you filter by availability in another market. To change prices for another market, open the product. ([#1000](https://github.com/AdiRishi/pakshi/pull/1000))
- Staff who can no longer see a record also can't see, change or delete a saved list that filters by it, and Activity hides that list's name. This also applies after a release removes the field that the list filtered by. ([#1009](https://github.com/AdiRishi/pakshi/pull/1009))
- The sign-in page of a public Pakshi Cloud installation no longer asks for an address from an allowed domain. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- Pakshi now follows Razorpay's next page of disputes even when the previous page was short. This keeps the same disputes in account history and individual refund checks. ([#999](https://github.com/AdiRishi/pakshi/pull/999))
- Issue the credit note when a refund happens before its invoice. If an invoice failed and the payment was refunded in the meantime, the buyer later got the full invoice and nothing took it back. The refund now waits for the invoice and credits it. Studio also names the missing invoice or credit note instead of pointing staff to the payment provider's keys. ([#1013](https://github.com/AdiRishi/pakshi/pull/1013))
- Studio no longer offers to remove a file while its replacement uploads. The removal was lost when the upload finished. Cancel the upload first, as with a picture. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- **Update all records** and **Keep the live version** now leave a site alone if somebody deployed it while Pakshi was comparing. The repair names the site, so you can run it again. It used to put the earlier release back into the site's record and history. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- **Activity** now says whether **Update all records** finished for every site. **Apply the site record** has its own line, because it changes Cloudflare and not the record. Lines about copies, trials and rollouts say what was started or handed out. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- A reply that staff start from a form answer in Studio no longer quotes private answers or private links, and no longer goes to a private email address. It uses the first email address that the form doesn't mark as private. It also leaves out entries and people that an answer names, because staff can see titles that aren't published yet. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- Pakshi Cloud now reserves the site name `new`. That address opens the site creation form, so owners could not open a site with that name in the console. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- A rollback of a hosted site now asks you to try again if Pakshi couldn't check which releases are stored. It used to say that no other release could come back. The **Releases** page says so too, and it used to leave out the button. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- A price list in Studio now checks every discount code of its market before it says that none runs at the same time. It used to check the newest 50. While price lists, codes or customer groups load or fail to load, the page says so instead of claiming that there are none. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- Studio and `pakshi import` can now upload the same file over 2 MB to two places at once. The second upload used to fail with a message about storage. ([#1011](https://github.com/AdiRishi/pakshi/pull/1011))
- **Installation** keeps the step **Second administrator** open until the invited person has signed in, and links to the invitation. That includes somebody whom an organization invited. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- Change only the Workers that hold the secret when you run `npx pakshi secret delete`. If a site's Runtime was missing, the command created an empty one. ([#1014](https://github.com/AdiRishi/pakshi/pull/1014))
- When you go from one site to another in the console, the next one no longer opens at the last one's place in the activity list. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- Let staff sign in to Studio even if the cookie that remembers their browser is damaged. Studio treats the browser as new. ([#1002](https://github.com/AdiRishi/pakshi/pull/1002))
- When you choose what a product uses, Studio waits for the stock search to succeed before offering to add a new item. This helps you avoid creating a duplicate while the existing item is still loading. ([#994](https://github.com/AdiRishi/pakshi/pull/994))
- Staff can now reach every item that matches a search in a transfer or a set. The list used to repeat the first 20. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- The payment provider guide and Studio now list the Stripe Billing operations to check before enabling card renewals, including cancellation and voiding unpaid renewal invoices. ([#999](https://github.com/AdiRishi/pakshi/pull/999))
- After a restore, Pakshi waits for Stripe to confirm a delayed debit before reporting an unknown payment or pausing automatic renewals. Payment alerts show the amount Stripe captured. ([#999](https://github.com/AdiRishi/pakshi/pull/999))
- If Studio loses the connection while duplicating an entry, choose **Try again** to finish the same draft. If someone has changed the copy, Studio lets you open it without overwriting their edits. ([#1001](https://github.com/AdiRishi/pakshi/pull/1001))
- Studio keeps your pickup address edits for review when a colleague saves a different address. If the shop saved your changes but the reply never arrived, retrying still confirms the save even when the shop reformatted the postcode. If Studio reloads the location first, such as after you reconnect, it shows the saved address instead of offering it as someone else's change. ([#1003](https://github.com/AdiRishi/pakshi/pull/1003))
- Studio keeps commas in product options such as "Blue, Grey". To enter several values at once, separate them with semicolons or paste one per line. For products with many combinations, choose the values of the variant you want to add. ([#991](https://github.com/AdiRishi/pakshi/pull/991))

  Use `variantLabel(options, title)` from `pakshi/react` to show the same labels as Studio and the cart, checkout and order blocks. Omit the title to show just the options.

- The example beside a tax rate in Studio now follows the lower rate for cheap goods. It shows one price on each side of the limit and rounds like an order does. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- Studio shows the last test of an email only for the language that staff sent it in. A test in English no longer makes the French version look tested. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- Set daily transcription limits for sites, organizations and the installation in Pakshi Cloud. New pieces wait for capacity while completed transcripts stay readable. Update the host and roll out the Runtime to start the shared UTC counters. Standalone sites report submitted audio seconds after redeployment. ([#974](https://github.com/AdiRishi/pakshi/pull/974))
- After you take the records of a hosted site back, the **Records** page offers the exact undo for 30 days from that moment, also if somebody asked for another time later and that never began. The Overview still shows it for the first day. The confirmation also says that payments, sent emails and deleted files stay as they are. ([#1023](https://github.com/AdiRishi/pakshi/pull/1023))
- Studio no longer says "Not there any more" about what a person can open while its name is loading. The preview of an invoice also shows an error and offers to try again when it cannot load. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- If nothing has gone out yet with the current `email.from`, Studio now says so. It used to say that nothing was ever sent from the address, which is wrong on Pakshi Cloud, where that address stays the same. ([#1022](https://github.com/AdiRishi/pakshi/pull/1022))
- When the Runtime can't record usage or measure stored files, its log now gives the kind of error and where it happened. It used to say only that the reading failed. The log still leaves out the error's message, which can contain saved data. ([#1019](https://github.com/AdiRishi/pakshi/pull/1019))
- Remove expired visitor histories and undelivered visit events on time even when the reporting service is unavailable. ([#1016](https://github.com/AdiRishi/pakshi/pull/1016))
- Log the kind of error when the reporting Worker cannot answer an event report. ([#1016](https://github.com/AdiRishi/pakshi/pull/1016))
- Owners can still read a waiting webhook's last reply after a nightly cleanup that found nothing to erase. Erasing an account or records still clears replies that could contain personal information. ([#995](https://github.com/AdiRishi/pakshi/pull/995))
- When you revoke a data permission or remove a member on Pakshi Cloud, their keys for backups, imports and restores end even if Cloudflare fails at that moment. Pakshi Cloud tries again every minute. Before, such a key could go on working for up to 15 minutes. ([#1024](https://github.com/AdiRishi/pakshi/pull/1024))

  The previews that end with a removed member also end if the request is interrupted. If Cloudflare doesn't respond, they can stay open until it does. Pakshi Cloud tries again every five minutes.

- Set limits for workflow starts and open runs in Pakshi Cloud. When a limit is reached, new runs wait and active runs continue. Upgrade the host and roll out the Runtime to report job attempts. Redeploy standalone sites to report workflow and job attempts in Studio and the CLI. ([#975](https://github.com/AdiRishi/pakshi/pull/975))
- Name the workflows whose waiting runs stay out of a backup under `workflowsWithoutRuns` in the JSON output of `npx pakshi backup` and `npx pakshi restore`. Only the text output named them. ([#1014](https://github.com/AdiRishi/pakshi/pull/1014))

## 0.1.0-alpha.7

### Patch Changes

- Visits automatically records button and link clicks on interactive pages. The Runtime records submitted forms and first payments separately. Cross-visit history requires `analytics.identity: "consent"` and a visitor's agreement with `setAnalyticsConsent`. ([#967](https://github.com/AdiRishi/pakshi/pull/967))

  Record custom events with `site.track` and the choices declared in `analytics.events`. Update private reporting before the Runtime. Add the nullable event columns in the packaged Visits stream schema to manually managed tables and streams. Earlier page views still count.

- Pakshi Cloud can show Cloudflare account usage and USD usage charges in Installation under Usage. To opt in, set two secrets on the Engine Worker. Set `BILLING_OPERATOR` to one installation administrator's email address and `BILLING_TOKEN` to a separate token with Billing Read for the installation account. Leave the deployment token unchanged. Cloudflare restricts access to these reports. Missing readings stay unknown and a failed refresh preserves earlier readings with their age. ([#962](https://github.com/AdiRishi/pakshi/pull/962))
- Update Pakshi Cloud to see recorded remote search attempts in Usage. Installation administrators can rank sites by recorded usage or increase. People with permission to see a site can compare its current owner's usage across two periods of up to 31 full UTC days. The report keeps the open day separate and flags incomplete or stale readings. ([#955](https://github.com/AdiRishi/pakshi/pull/955))
- When `cf` stores an encrypted login, Pakshi now explains how to use `CLOUDFLARE_API_TOKEN`. Keep encryption enabled. Browser approval for `pakshi host` uses a temporary profile and leaves your saved settings alone. ([#969](https://github.com/AdiRishi/pakshi/pull/969))
- Pakshi Cloud administrators can set limits for sites, previews and deploy attempts, review the impact and undo a change. Existing installations keep their limits. Site members can check available capacity in Usage. Recovery and rollback remain available when new releases have to wait. ([#968](https://github.com/AdiRishi/pakshi/pull/968))
- Pakshi Cloud administrators can review and change monthly remote search limits for sites, organizations and the installation. The host counts each remote page, including failed attempts. Once a limit is reached, visitors can still search by word. Existing installations keep counting without a ceiling until an administrator applies one. ([#959](https://github.com/AdiRishi/pakshi/pull/959))
- Update Pakshi Cloud and redeploy sites with the updated Runtime to count remote search requests on the host. Each request stays with the organization that owned the site when it started. Searches keep local matches while ownership changes or the host cannot confirm it. Older Runtime uploads can leave gaps in these counts. ([#949](https://github.com/AdiRishi/pakshi/pull/949))
- Pakshi Cloud now shows site readers how many remote search requests remain and when counts reset. Installation administrators and affected organization owners get grouped email warnings when a monthly allowance reaches 80% or runs out. Visitors can still search by word. ([#961](https://github.com/AdiRishi/pakshi/pull/961))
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

- Visits now records stream acceptances, JSON bytes and Basin SQL attempts in Usage. Upgrade the reporting Worker and redeploy the Runtime to collect these measurements. For hosted sites, upgrade the host first. Reports distinguish query attempts from billable scans. ([#964](https://github.com/AdiRishi/pakshi/pull/964))

## 0.1.0-alpha.6

### Patch Changes

- When you recover an installation administrator, the console emails the other administrators so they can review the account in People. If the console can't queue a message, it retries without restoring access that another administrator has since removed. ([#944](https://github.com/AdiRishi/pakshi/pull/944))
- Staff can confirm a saved email draft for a reviewed audience through `email.send_draft`. Pakshi checks the recipients again before accepting the send. If a reply is lost, retry the same request in the same session to recover the communication ID. A fresh preview and confirmation starts another send. ([#948](https://github.com/AdiRishi/pakshi/pull/948))
- Pakshi can now activate sites with staff access by branch. Update the SDK, CLI, and module SDK together. Before adding the first `staffScope` to an existing site, deploy the current definition with a compatible Runtime. Wait for `npx pakshi status` to show that release as live, then deploy the restriction. A new site can start with restrictions. ([#930](https://github.com/AdiRishi/pakshi/pull/930))

  If deployment or rollback stops for access review, give the release number to a Studio owner. In the live Studio, open **Settings**, then **Team**, and choose **Review a release**. Check who gains or loses access. After approval, retry the deployment or rollback. New bookings can still arrive. Moving an existing booking to another branch or changing the branch directory can require another review.

  Pakshi blocks incompatible Runtimes. If Pakshi cannot verify live restrictions, retry when the Runtime answers or deploy a compatible Runtime with the current restrictions.

  When you return to a record or list in Studio, you see only the records you can still open.

  This update also fixes a Runtime startup error in local development and site tests.

- Guests and signed-in buyers can choose **I'm buying for a company** on the direct payment page. The invoice names the company. The buyer keeps their receipt and access. The choice works without JavaScript and appears for new purchases with `payments.tax` and a main seller in Studio. If the site already supplied `buyer.billing`, the payment link keeps those details private. ([#937](https://github.com/AdiRishi/pakshi/pull/937))
- Staff can add pictures from Media to shared email drafts and preview them with descriptions in HTML and plain text. A saved draft keeps its pictures from being replaced or deleted until staff remove them or discard the draft. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Shop now lists fully paid orders under `paid` when a dispute puts fulfilment on hold. The `unpaid` filter excludes these orders. Staff still have to wait for the hold to clear before dispatch. ([#940](https://github.com/AdiRishi/pakshi/pull/940))
- The hosting console now warns that removing a person or email address can leave a site without a Studio owner. For a planned departure, confirm that the successor can sign in as an owner first. You can still remove access immediately. Removing the last owner does not reopen first setup. ([#944](https://github.com/AdiRishi/pakshi/pull/944))
- Pakshi Cloud now gives the live Runtime the installation and project ID for its search index on the next deployment. Site code and dedicated previews don't receive this information. ([#947](https://github.com/AdiRishi/pakshi/pull/947))
- When running a Pakshi site with `vite dev`, put dummy values for a tax calculator's declared keys in `.dev.vars` and restart the server. Studio can check the calculator and try a quote. The calculator runs offline, so use a fixture that can answer without contacting a service. Hosted previews receive no keys. ([#936](https://github.com/AdiRishi/pakshi/pull/936))
- Add a translated button to a named email with `action` and a single `"button"` slot in its layout. Studio previews and tests use a fictional URL. Supply the real `actionUrl` when you send the message. Automatic form replies cannot use these messages. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Use `layout` in a named site email to order the heading, greeting, note and groups of facts. Receipts can show a table with a total that staff edits cannot remove. Automatic form replies can group answers but cannot include a total. Existing messages keep their order. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Nightly backups keep the email template text saved when the backup started, even if staff edit it while the backup runs. ([#945](https://github.com/AdiRishi/pakshi/pull/945))
- Use `optional: ["room"]` in a named email to omit the room row in HTML and plain text when you send a booking without a room. Totals and placeholders still require values. Studio flags saved wording that uses a newly optional value and falls back to the site's wording for that field. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Studio keeps your edits when a colleague changes an order. Review the latest buyer, delivery or pickup details, then reapply your edits before saving. ([#940](https://github.com/AdiRishi/pakshi/pull/940))

  Callers of `orders.change_buyer` must now pass the `revision` from the `orders.get` result used to fill the form. If the order changes, review the new details before trying again.

- Choose the initial Studio columns for a form, records or content with `views: [{ table: ["company", "date", "agreedDate", "confirmed"] }]`. Studio keeps the row title first and honors saved column choices. Automatic tables now put fields from `todo` first, including checkboxes. ([#941](https://github.com/AdiRishi/pakshi/pull/941))

  For self-hosted sites, update `@pakshi/cli` alongside `pakshi` and redeploy before using an ordered table.

- Staff with settings access and permission to select an audience can preview it for a saved email draft through the staff API. The preview returns recipient counts and a comparison value. It never returns addresses or sends mail. ([#948](https://github.com/AdiRishi/pakshi/pull/948))
- Staff apps can use `email.preview_draft` to preview an unsaved one-off email. Staff with `settings.edit` can review its subject, branded HTML and plain text without saving or sending it. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Keep email audience selection tied to the initiating staff member and live release. Nested site functions cannot change records or start workflows during selection. Studio cannot run an audience yet. ([#948](https://github.com/AdiRishi/pakshi/pull/948))
- `pakshi host admin` now rechecks the installation after you confirm. If the target changes, run the command again and review the details. The CLI saves a private sign-in file only for the confirmed console. If recovery stops after the administrator change, it warns that access may already have changed and explains how to retry. ([#944](https://github.com/AdiRishi/pakshi/pull/944))
- Tax providers can supply `recording: { record, reverse, lookup }` in `defineTaxProvider`. Shop records numbered sales and reverses credits with the original provider, even after a change of calculator. Providers that only calculate tax need no changes. ([#936](https://github.com/AdiRishi/pakshi/pull/936))

  Use `operation` as the idempotency key for each write. After a restore or an uncertain reply, Shop asks `lookup` for the reference. Return `{ pending: true }` while the result is unknown and `{ absent: true }` only when Shop can safely repeat the write.

  Staff can read references in `taxes.ofOrder` and see unconfirmed entries in Studio. Keep the original provider installed with its keys for future credits.

- Before a rewind or restore, the CLI now shows the UTC cutoff and explains what happens to later changes. A rewind by time can discard changes from a few minutes before the requested time. Neither command reverses payments, recalls messages or cancels shipments. ([#945](https://github.com/AdiRishi/pakshi/pull/945))
- Connect an invoicing authority with `defineInvoiceProvider` from `@pakshi/module`. Install it as `payments.invoiceProvider` to register invoices and credit notes before buyers receive them. Pakshi looks up an unanswered submission before sending the document again. ([#939](https://github.com/AdiRishi/pakshi/pull/939))

  Once a release enables registration, later releases must keep an invoice provider. Resolve outstanding submissions with the original provider before switching. If the connection fails, Pakshi holds the affected copies until the authority accepts them.

- A Studio owner can verify with a fresh code and replace a colleague's inaccessible membership. The invitation carries the reviewed role and branch assignments. The colleague gets a new account and the old sessions and links stop working. ([#943](https://github.com/AdiRishi/pakshi/pull/943))
- After each restore or rewind, Shop starts a fresh series of order numbers. Existing orders keep their numbers. In Studio, search for the complete number with or without the leading `#`. ([#946](https://github.com/AdiRishi/pakshi/pull/946))

  Sales reports now return order numbers as text. Keep the full number in reports and use the order ID for integrations.

- Pakshi refuses a rewind or undo that would reopen or extend private access or lift an account block. A rewind can still remove access from a later purchase. Check the payment and any refunds before granting that access again in Studio. ([#945](https://github.com/AdiRishi/pakshi/pull/945))
- Staff with settings access can save, reopen and discard shared one-off email drafts through the staff API. If someone else edits or discards a draft, the API refuses changes based on the older revision. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Guests can tick **I'm buying for a company** in the built-in Shop checkout and give its legal name, billing address and the registrations of its country. The invoice names the company, while the contact and the delivery stay as they are. Leaving the box unticked removes a company saved earlier in that checkout. Personal buyers see no company fields. The choice appears once the shop has seller details in Studio, because the shop issues no invoices without them. ([#937](https://github.com/AdiRishi/pakshi/pull/937))

  The form also has an optional recipient name for an order that goes to somebody else. Everything works without JavaScript.

- Use `site.system.shop.taxes.providers()` to check installed calculators and `setProvider({ country, provider, expected })` to change the calculator for a destination. Pass the previous choice as `expected`. A null choice uses Pakshi. The staff API exposes the same operations as `taxes.providers` and `taxes.set_provider`. ([#936](https://github.com/AdiRishi/pakshi/pull/936))

  Checkout, drafts and exchanges use the saved choice where the seller collects tax. If the selected service cannot quote, the affected offer is unavailable. Order edits keep the original calculator. Read the accepted quote reference and amounts with `taxes.ofOrder`. Providers can set `expiresAt` in milliseconds since the Unix epoch.

  Delivery tests use the saved choice by default. Pass `calculator: "pakshi"` or an installed ID to compare calculators without changing the choice.

- Define an email audience with `site.audience` in `src/handlers`. Choose a collection, filter and destination, or supply a `recipients` function that returns or yields email addresses and account IDs. This release registers the definitions only. Staff cannot select or send to them yet. ([#948](https://github.com/AdiRishi/pakshi/pull/948))
- On sites with email, Studio now notifies staff when they reset their password, even if they stop before entering their two-factor code. ([#943](https://github.com/AdiRishi/pakshi/pull/943))
- After redeployment, standalone sites keep a daily count of remote search requests in their own database. Each page and retry counts when the Runtime starts it, even if the reply times out. The count can be incomplete and does not show what Cloudflare billed. ([#947](https://github.com/AdiRishi/pakshi/pull/947))
- After redeploying a standalone site, Studio owners can open **Usage** under **Reports**. Or run `pakshi usage` with the site's Cloudflare credentials to compare the last seven completed UTC days with the previous seven. Today's readings appear separately. Use `--days` to compare periods of 1 to 31 days or `--json` for the full report. The report flags gaps and stale readings. Prices, when available, are estimates before allowances. ([#947](https://github.com/AdiRishi/pakshi/pull/947))
- Staff can choose a site audience for a saved draft in Studio. They can review eligible recipients and exclusions, confirm the send and retry the same request if the response is lost. ([#948](https://github.com/AdiRishi/pakshi/pull/948))
- In Studio, staff with settings access can compose a one-off email with text, buttons and pictures from the library. They can share unfinished drafts, preview unsaved changes and send themselves a test of a saved draft. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Studio now explains how to sign in after losing your phone, replace your authenticator app and save new recovery codes. If you use your last recovery code to sign in, you still need the app to turn off the phone code or get new codes. ([#943](https://github.com/AdiRishi/pakshi/pull/943))
- Studio reminds a site's only owner to invite another trusted owner and review password reset email and recovery codes. First owners see a warning during setup if the site cannot send password reset links. ([#943](https://github.com/AdiRishi/pakshi/pull/943))
- Studio owners can make a password link for a colleague only on sites without email configured. The dialog explains how to share the link privately and reminds owners when the colleague still needs a second factor. ([#943](https://github.com/AdiRishi/pakshi/pull/943))
- In Studio, owners can review and change the site role and branch assignments before replacing a colleague's account. If access changes before the colleague joins, review the pending replacement in Team to issue a new link. ([#943](https://github.com/AdiRishi/pakshi/pull/943))
- Staff who can edit settings choose Pakshi or an installed tax calculator for each country under Settings, Tax. Studio names the countries where a missing, disconnected or removed calculator stops orders, and staff can switch back to Pakshi there. Settings, Connections lists the keys that each calculator still needs. ([#936](https://github.com/AdiRishi/pakshi/pull/936))
- New builds use site format 7. Update the CLI, SDK and module SDK together. On Pakshi Cloud, update the Runtime before deploying the new build. ([#936](https://github.com/AdiRishi/pakshi/pull/936))

  Create a tax calculator with `defineTaxProvider` from `@pakshi/module` and register it in `shop.taxProviders`. Pass its ID as `calculator` to `site.system.shop.delivery.tryAddress` or the staff API's `shop.try_delivery`. The preview uses the provider's server credentials and returns its quote reference. A failed quote makes the delivery method unavailable.

- Use `site.dayRange()` to filter a datetime field to the current calendar day in the site's time zone, or pass a date such as `site.dayRange("2027-03-28")`. The result includes the first instant of that day and excludes the start of the next day. ([#950](https://github.com/AdiRishi/pakshi/pull/950))

  Studio preserves the exact time when staff edit another field. Staff can choose either offset when an hour repeats. Forms and imports reject nonexistent times and invalid dates. Include an offset or `Z` for an absolute timestamp. Existing Workers need a compatibility date of 2026-12-01 or later or the `temporal` flag.

- Staff with settings access can send a test of a saved one-off email to their own address. The test keeps its pictures until delivery history cleanup, even if someone changes or discards the draft. ([#942](https://github.com/AdiRishi/pakshi/pull/942))
- Studio now asks owners for a fresh authenticator or recovery code before removing a team member. Removal signs the member out on all devices immediately. ([#943](https://github.com/AdiRishi/pakshi/pull/943))

## 0.1.0-alpha.5

### Patch Changes

- When your app controls sign-in, Studio now asks staff to disable sign-in and end sessions in the app before deleting one or more Pakshi profiles. An active app session can create a new profile on the next visit. ([#928](https://github.com/AdiRishi/pakshi/pull/928))
- Deployment now checks whether a release can run the jobs it would wake. A missing handler stops the switch and leaves the current release online. ([#917](https://github.com/AdiRishi/pakshi/pull/917))
- Concurrent `.left()` calls for the same collection and capacity rule now share Runtime requests. A 14-night calendar can check every night with one request using `Promise.all`. Each call still returns its own count or refusal. Booking a place checks capacity again. ([#929](https://github.com/AdiRishi/pakshi/pull/929))

  For self-hosted sites, update `@pakshi/cli` with `pakshi` and redeploy so the Runtime accepts the new availability request.

- The site SDK checks `staffScope` on records and suggests required single references. The Runtime can prepare these definitions but refuses to activate or serve them until it can enforce staff assignments and require staff review. New builds use site format 6. Update the CLI with the SDK. ([#904](https://github.com/AdiRishi/pakshi/pull/904))
- Restore and rewind now stop if a collection's staff access depends on a different reference or directory. Renaming a reference with `renamedFrom` keeps its stored identity. ([#913](https://github.com/AdiRishi/pakshi/pull/913))
- Staff apps can filter email history by communication and find delivery problems across the full 31 days. Each recipient counts once, even after retries. Staff can follow a delivery back to its record while they still have access. The Runtime now clears expired history nightly. Start with a fresh alpha database because the email schema has changed. ([#884](https://github.com/AdiRishi/pakshi/pull/884))
- Extensions can declare staff permissions for actions, reports and tiles. Each site's owner can grant them in Settings under Roles. The default Manager role receives no new extension permissions. Record lists and opened records now show only actions the current staff member can run. ([#901](https://github.com/AdiRishi/pakshi/pull/901))
- When a release introduces staff restrictions, the Runtime cancels pending staff edits and withholds results read under the previous rules. Older releases and deployment candidates can still update unrelated fields, but they cannot change a protected record's directory assignment or edit its directory without the live restriction. ([#919](https://github.com/AdiRishi/pakshi/pull/919))
- Pakshi Cloud now confirms the source commit and its `pakshi.json` before launching a deployment, publishing a preview or restoring a backup. If the source is missing or doesn't match, the current release stays live. Rebuild with Git and retry. A preview with a source warning remains available for review. If the source service stops responding during a deployment, Pakshi Cloud retries automatically. ([#898](https://github.com/AdiRishi/pakshi/pull/898))

  A transfer offer identifies the live release and its saved commit, or warns when the original files are missing.

  A decision to discard a waiting deployment applies only to the source revision the reviewer saw.

- See which sites updated, are waiting, were skipped or went back to their previous version during a Pakshi rollout. Installation shows each site's current and target version with the reason it missed the update. It keeps asking for attention while a site has missed the update or is stuck, even if the rollout continues. ([#900](https://github.com/AdiRishi/pakshi/pull/900))
- When you use Put back on a single field in Studio, History keeps the draft you replaced. You can recover it even if another editor saved it moments ago. Both the restore and the recovery stay private until you publish. ([#925](https://github.com/AdiRishi/pakshi/pull/925))
- Rebuild after changing hosted projects or consoles. The CLI refuses to upload a prebuilt snapshot whose `pakshi.json` names another destination. ([#895](https://github.com/AdiRishi/pakshi/pull/895))
- If you run a private reporting Worker, redeploy it and every connected Runtime with the same CLI release. Visits can fail to load while their versions differ. ([#887](https://github.com/AdiRishi/pakshi/pull/887))

  Studio marks reports incomplete after a Runtime restart or database rewind if the site might have lost page views. It shows known counts and leaves unknown counts blank. If a refresh fails, Studio shows the last successful report and its age while the Runtime still has it in memory.

- Pakshi stores a compressed private copy of ordinary email for 31 days. Set `email.archiveDays` to a whole number of days or use `0` to turn off copies. Copies of order and payment emails keep the wording and mark where Pakshi removed private links. Pakshi skips sensitive messages and any email with links it cannot safely remove. Backups omit the private copies. ([#885](https://github.com/AdiRishi/pakshi/pull/885))
- Hosted sites keep the console origin alongside the project name in `pakshi.json`. If the file only has `cloud`, confirm the console with the owner and add `origin` before signing in. For a new site, pass `--origin` to the starter, run `npx pakshi login`, then select a project with `npx pakshi link <project>`. Deploy keys still require a matching `PAKSHI_CLOUD` in CI. ([#895](https://github.com/AdiRishi/pakshi/pull/895))
- Use `pakshi host --public-registration` on a new installation to let anyone sign in and create organizations. Signing in alone grants no membership. Private registration remains the default, and upgrades keep the original policy. ([#894](https://github.com/AdiRishi/pakshi/pull/894))
- Restore and rewind stop if records have moved between staff assignments, an assigned directory record is unavailable, or the saved staff restrictions disagree with the live release. ([#920](https://github.com/AdiRishi/pakshi/pull/920))
- Release preparation now tracks changes to the records covered by staff assignments. Access reviews can detect when two records swap branches or a branch is recreated with the same ID. Scoped releases still cannot activate. ([#915](https://github.com/AdiRishi/pakshi/pull/915))
- Check current staff assignments when staff open, reuse or transcribe private files from scoped records. A saved link keeps working while the staff member can read a record that still uses the file. Scoped sites still cannot activate. ([#911](https://github.com/AdiRishi/pakshi/pull/911))
- The Runtime checks staff assignments when reading scoped records, including search results, saved views, totals and waiting counts. Scoped sites still cannot activate while write and indirect access checks are incomplete. ([#905](https://github.com/AdiRishi/pakshi/pull/905))
- Check the linked record's staff assignment when showing or choosing a reference, searching inherited titles and saving new links. Staff can choose assigned directory labels without gaining access to other directory fields. Scoped sites still cannot activate. ([#908](https://github.com/AdiRishi/pakshi/pull/908))
- Check the assigned role and the record version when staff save, delete or restore scoped records. Bulk changes require edit access both when staff select the records and when each change runs. Scoped collections remain unavailable for activation. ([#906](https://github.com/AdiRishi/pakshi/pull/906))
- The Runtime rechecks the staff member's access when an action or its workflow calls the site API. This also applies to sites without `staffScope`. If the member leaves the team or loses read access or a required permission, the workflow can no longer continue. Renaming or removing an unscoped button preserves the original permission requirements for work already started. ([#907](https://github.com/AdiRishi/pakshi/pull/907))

  Scoped actions require the assigned role and the displayed record version. An action can update its own record, queue events in the same batch and read the result while access lasts. Scoped sites still cannot activate until the Runtime supports staff review.

- Studio checks current record assignments before showing activity, counting bulk changes or letting staff read and write notes. The Runtime withholds saved reference text when it cannot establish access to the original record. Scoped sites still cannot activate. ([#909](https://github.com/AdiRishi/pakshi/pull/909))
- Staff reports, dashboard tiles and record downloads respect current assignments. A report can show directory labels that staff can read through different collections. Save checks keep their directory access. The Runtime cancels pending results when access changes or a record moves. Studio drops stale scoped results after a failed refresh. Scoped sites still cannot activate. ([#912](https://github.com/AdiRishi/pakshi/pull/912))
- Studio owners can use the staff client to review how a prepared release would change record access and approve that change. An approval does not deploy the site. Changes to the team, assignments or reviewed records require a fresh review. Scoped releases still cannot activate. ([#918](https://github.com/AdiRishi/pakshi/pull/918))
- Studio owners can use the staff client to list and save role assignments for individual directory records or all current and future records. Assignments appear in activity and backup checks. They do not yet grant access to records or change anyone's site role. ([#902](https://github.com/AdiRishi/pakshi/pull/902))
- Staff apps can ask for the destinations where a member can create a scoped record. Lists and open records report the member's edit and delete rights at the saved destination. Custom Studio pages can read the available actions and version on each record. Scoped sites still cannot activate. ([#923](https://github.com/AdiRishi/pakshi/pull/923))
- Studio shows the edit, delete, restore and site buttons that a staff member can use on each record of a scoped collection. A new record starts with the only place they can add to, or asks them to choose one. The place is fixed after that. When a record moves or their access changes, Studio closes the confirmation, reads the records again and says that nothing was done. Scoped sites still cannot activate. ([#924](https://github.com/AdiRishi/pakshi/pull/924))
- Deployment previews report how many staff members a change to record access affects and whether a staff administrator must review it. The preview also counts records that would change destination or lack a live destination. Scoped releases still cannot activate. ([#914](https://github.com/AdiRishi/pakshi/pull/914))
- Owners can review a prepared release in Studio under Settings, Team. Choose **Review a release** and enter its number to compare what each person can do now and after the release, by branch or other assigned record. The page counts records that move or have no assigned place. Approving asks for a code from the authenticator app and does not deploy the site. ([#921](https://github.com/AdiRishi/pakshi/pull/921))
- Studio now keeps your search when you open an item before the results arrive and use the link back to the list. ([#892](https://github.com/AdiRishi/pakshi/pull/892))
- Studio now shows dates and times in the site's time zone as soon as you accept an invitation or reset your password. You no longer need to reload the page. ([#926](https://github.com/AdiRishi/pakshi/pull/926))
- Owners can change staff assignments in Studio. On a site where records depend on assignments, **Settings**, **Team** links each person to a page with their role on the site and their assignments. An owner can choose single branches or other records with a role for each, or one role for everything, including what is added later. The page shows which records an assignment opens and what each role can do with them. If somebody else changed access in the meantime, nothing is overwritten and Studio shows the current assignments. Other sites keep the same Team page. Releases with `staffScope` still cannot activate. ([#922](https://github.com/AdiRishi/pakshi/pull/922))
- The Runtime keeps versioned list prices and provider readings separate from daily usage. Standalone backups omit this reporting data. A missing price or charge leaves the cost unknown. ([#890](https://github.com/AdiRishi/pakshi/pull/890))
- The Runtime reserves the module name `usage` for daily usage summaries. Standalone backups omit these summaries. A restored site needs fresh measurements before it can report past usage. ([#889](https://github.com/AdiRishi/pakshi/pull/889))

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
