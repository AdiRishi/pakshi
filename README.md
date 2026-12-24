# Pakshi

Pakshi is a TypeScript framework for sites on Cloudflare Workers. Run the same TanStack Start site locally, in your Cloudflare account or on a [private managed host](tooling/managed/README.md). A separate Pakshi Runtime owns the D1 database. Give [this guide](https://adirishi.github.io/pakshi/agents.md) and a brief to your coding agent, or try the examples below.

![Studio shows the selected enquiry, contact address, answers, and delivery status beside the inbox.](docs/screenshots/studio-inbox.png)

## Try it locally

Use Node 26 and pnpm 12.30.1 in the Pakshi checkout.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

The terminal prints links to the English and French calendars for Weekend Walks. Follow the link in the private invitation file to set up Studio. Open **Request a date**, enter `walker@example.com`, then run the printed sign-in command in another terminal to read the simulated email code. Request a date and confirm it in Studio under **Bookings**.

Use `pnpm demo repair-shop` for bicycle repairs or `pnpm demo starter` for a framing workshop. Each run installs the local packages in a temporary project. Press Ctrl+C to delete it. You can also run `pnpm demo` inside a generated project without changing its saved data.

## Create a site to keep

Choose an empty directory outside this checkout.

```sh
pnpm preview:local ../my-site
cd ../my-site
pnpm dev --owner owner@example.com
```

The default site is a framing workshop. Follow the private invitation in `inviteFile` to create a Studio account. Add a service with a name and starting price. Preview the draft, publish it and reload the home page. The [starter guide](examples/starter/README.md) shows where to change the rest of the page.

Omit the directory to use a temporary project. Keep the unpublished packages in `pakshi-packages` with the lockfile when moving the site.

## Run a bicycle repair shop

In the Pakshi checkout, create a site with customer accounts and private repair histories.

```sh
pnpm preview:local ../bikes --example repair-shop
cd ../bikes
pnpm check
pnpm dev --owner owner@example.com
```

Publish a service and price in Studio. Sign in as a rider, book a drop-off, then check the bike in and issue an estimate in Studio. The rider sees the estimate in **My repairs**. The [shop guide](examples/repair-shop/README.md) explains the remaining steps. The site's [repair rules](examples/repair-shop/src/repairs.ts) decide which changes staff can make.

## Try Weekend Walks

For the calendar, forms and private bookings, start a separate project from the Pakshi checkout.

```sh
pnpm preview:local ../club --example weekend-walks
cd ../club
pnpm dev --owner owner@example.com
```

1. Open the site address and request five places. Copy the receipt.
2. Open the link in the private file named by `inviteFile`. Choose a name and a password of at least 12 characters. Find the receipt in Studio and archive the enquiry.
3. Stop the server and run `pnpm dev` again. Open the new Studio address, sign in and find the enquiry under Archived.

On a phone, tap a request to [see the answers and notification status](docs/screenshots/studio-inbox-fr.png). Open the account menu to switch between English and French. Changing Studio's language leaves the questions and answers as written.

The first owner link expires after 48 hours. Running with `--owner` again replaces an unused owner link. Once someone claims the account, invite other staff through Team. Share each invitation privately with the intended recipient. This preview does not send invitations by email or verify control of the address. Existing users must enter their current password. Five failed attempts trigger a 60-second cooldown.

If a local member forgets their password, stop the server and run `pnpm dev --reset-password owner@example.com` with that member's email. Open the private link in `resetFile` while the server is running. It works once and expires after 30 minutes. The [Studio recovery guide](docs/capabilities/identity.mdx#reset-a-studio-password) covers both hosts, including projects with only one owner.

The printed curl command uses a separate credential with full staff access. The CLI replaces it on each local launch. Keep both the header and invitation files private.

In the generated project, `pnpm exec pakshi docs` shows the installed form contract. Use `pnpm exec pakshi dev --fresh` for a disposable session. Run `pnpm check` to build, typecheck and start the compiled site against an empty database. The local `--built` flag checks the compiled output against the saved build and uses that build's configuration.

## Try visitor sign-in

Open **Account** on the walk calendar. Enter a fictional address such as `camille@example.com`. Use the launcher's simulated sign-in inbox command and enter the six-digit code on the site. Reload the page, switch to French and sign out. Try **Create password** or set up an authenticator app under **How you sign in**. Save your backup codes before signing out. This account has no access to Studio. See the [visitor sign-in guide](docs/capabilities/identity.mdx) for the SDK calls.

## Publish a walk

1. Open **Content**, then **Walks** in Studio. Create an English entry with a title, meeting point and future start time. Add a route block and save the draft.
2. Choose **Preview**. The site opens the saved revision in another tab. Check the public calendar at `/en/walks`. The draft stays private.
3. Review and publish the entry. Open `/fr/walks` to see the English fallback. Switch the entry to French in Studio and publish a translated title and meeting point.
4. Correct the start time in English. Publishing that shared field updates both calendars. A pending French translation stays private. Withdraw French to hide the entry on that calendar while keeping English live.

Compare the [English draft in Studio](docs/screenshots/studio-walk.png) with the [published French page](docs/screenshots/translated-walk.png). Studio accepts times in your local time zone. The example calendar shows UK time. The [publication guide](docs/capabilities/content.mdx) covers scheduling, history and preview access.

## Add an image

Open **Images** in Studio and upload a photo. Open the [image details](docs/screenshots/studio-image.png) to edit its folder and alt text. Choose it on a walk, set the translated photo description and preview the draft. Publish the walk to make its resized photo available to visitors. Archiving alone keeps published images visible. See the [image library guide](docs/capabilities/media.mdx) for access rules and file limits.

## Try a conditional form

In Studio, open [Forms](docs/screenshots/studio-forms.png) and add a tick box labelled "Call me". Add a second step with a required phone number. Show the phone question only when the visitor ticks "Call me". Add a French label for each question and try both paths in the visitor preview. Review the changes and publish.

Open `/fr/private-walks`. Ask for a call, enter a number, then go back and untick the box. Send the enquiry. Check the Inbox to confirm that the number stayed private. See [the French form](docs/screenshots/enquiry-steps.png) and the [form guide](docs/capabilities/forms.mdx).

## Test a failed notification

Set `staff` and `headerFile` from the launcher's JSON output. Make the local email provider unavailable, then submit another enquiry through the site.

```sh
curl --fail --header "@$headerFile" --json '{"available":false}' "${staff%/}/api/email/setTestInbox"
```

Set `receipt` to the new reference. The submission stays readable while the notification waits for its next attempt, and its status shows the reason. Read it, then restore the provider.

```sh
curl --fail --header "@$headerFile" --json "{\"receipt\":\"$receipt\"}" "${staff%/}/api/forms/open"
curl --fail --header "@$headerFile" --json '{"available":true}' "${staff%/}/api/email/setTestInbox"
curl --fail --header "@$headerFile" --json 'null' "${staff%/}/api/email/testInbox"
```

The first retry comes after 20 seconds, and each later wait is twice as long. The notification then reaches the test inbox. No email leaves the machine.

## Deploy to your own Cloudflare account

In the generated site, use an Alchemy profile or API token with Workers, D1 and R2 access. Choose a unique Worker name and set `CLOUDFLARE_ACCOUNT_ID`. These commands create live resources. The site is public on workers.dev. Studio runs on the Runtime address. Use the owner link as you did locally.

```sh
pnpm build
pnpm exec pakshi deploy --prebuilt --account-id "$CLOUDFLARE_ACCOUNT_ID" --name "$SITE" --simulate-email --owner owner@example.com
```

Without `--prebuilt`, deploy builds the site first. To use an earlier build, run one of the following commands.

```sh
pnpm exec pakshi publish "$BUILD_ID" --account-id "$CLOUDFLARE_ACCOUNT_ID" --name "$SITE" --simulate-email
pnpm exec pakshi rollback --account-id "$CLOUDFLARE_ACCOUNT_ID" --name "$SITE"
```

A later deployment can change the site's modules, forms, languages and provider settings. Any checkout with the account's credentials can run it. The CLI keeps the release history, secrets and sealed builds in private storage in that account. If a command stops, [run it again](docs/operations/releases.mdx#recover-from-an-interrupted-deployment). To upgrade Pakshi, install a newer CLI in the site project and deploy.

When you finish with a test site, delete it and all of its data.

```sh
pnpm exec pakshi destroy --account-id "$CLOUDFLARE_ACCOUNT_ID" --name "$SITE" --confirm "$SITE"
```

The examples use a test inbox. For [Cloudflare Email Service](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/), configure the sending domain and set `PAKSHI_AUTH_EMAIL_FROM`, `PAKSHI_EMAIL_FROM` and `PAKSHI_FORMS_DUTY_EMAIL` in the shell that runs the deployment. The last one is the address for the form's `notify: "duty"`. Omit `--simulate-email`. Later deployments keep these values unless you set new ones. Notifications include a receipt and omit the answers. A lost provider acknowledgement can cause a duplicate email.

## Verify the packaged site

Run these commands in the repository.

```sh
pnpm --filter @repo/journeys exec playwright install chromium --only-shell
pnpm exec turbo run test --filter=@repo/journeys
```

The [Forms acceptance test](docs/capabilities/forms.mdx#acceptance-test) covers guest retries, staff access, notification failures, and changing the published questions. See the [live release check](tooling/journeys/README.md) for deployment and rollback, and the [roadmap](docs/roadmap.mdx) for Studio and the remaining work.

### Check a live deployment

This check creates a public test site in your Cloudflare account. It deploys the site, then adds a collection, a form, schedules, a workflow and a module with a setting from a second checkout. It stops deployments halfway, deletes the Runtime and repairs it, rolls back twice, takes a backup and deletes everything it created. Choose a name that no site uses. The check stops at once if one does. It takes about 15 minutes, or up to 30 if Cloudflare is slow to start the site's timer. Add `--domain` once or twice with unused hostnames in the account to check custom domains too.

```sh
pnpm check:live --account-id "$CLOUDFLARE_ACCOUNT_ID" --name pakshi-live-check
```
