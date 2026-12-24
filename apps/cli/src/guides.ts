import { globSync } from "node:fs";

import type { ContentOptions } from "@repo/content-contract";
import type { DataOptions } from "@repo/data-contract";
import type { FormsOptions } from "@repo/forms-contract";
import type { OrdersOptions } from "@repo/orders-contract";
import type { PaymentsOptions } from "@repo/payments-contract";
import type { SiteSettings } from "@repo/protocol";

export function addAuthGuide() {
  const [archive] = globSync("pakshi-packages/pakshi-auth-[0-9]*.tgz");
  const install = archive
    ? `  Install the Auth archive from the site directory.
  pnpm add ./${archive}
  This saves a file dependency. Keep pnpm-workspace.yaml and pakshi-packages with the lockfile.

  If you declare @pakshi/auth by version in package.json, use the version in the archive name.
  Add this entry to the existing overrides in pnpm-workspace.yaml, then run pnpm install.
  "@pakshi/auth": "file:./${archive}"`
    : "  Install @pakshi/auth alongside pakshi.";
  return `Add visitor sign-in
  Studio staff sign in separately. Enable Auth for visitor accounts.
${install}
  Auth sends its codes through Email, so install @pakshi/email in the same way.
  In pakshi.config.ts, import { auth } from "@pakshi/auth" and { email } from "@pakshi/email",
  and add auth: auth() and email: email() to modules.
  Run pnpm exec pakshi docs again for the Worker routes and visitor session calls.`;
}

export function authGuide(client: string) {
  return `Auth
  In src/worker.ts, create a client for each request. Keep any existing guest option.
  const site = createClient(config, this.env, {
    cookie: request.headers.get("Cookie") ?? undefined,
    address: request.headers.get("CF-Connecting-IP") ?? undefined,
  })
  if (new URL(request.url).pathname.startsWith("/__pakshi/auth/")) return ${client}.handle(request)
  Forward Auth requests before calling start.fetch.

  In the browser, use Better Auth's client. Each call returns { data, error }.
  import { createAuthClient } from "@pakshi/auth/client"
  const visitors = createAuthClient()
  await visitors.emailOtp.sendVerificationOtp({ email, type: "sign-in" })
  Ask for the six-digit code as text, including any leading zero.
  await visitors.signIn.emailOtp({ email, otp })
  If data contains twoFactorRedirect, ask for the second code and call
  await visitors.twoFactor.verifyTotp({ code })
  await visitors.getSession()  // data is null when signed out
  await visitors.signOut()
  await visitors.deleteUser({ password })  // Say first that purchases are lost and not refunded.

  Sign-in emails use the page's <html lang>. English is built in. Add other languages in pakshi.config.ts.
  auth: auth({ codeEmails: { fr: { subject: "Votre code", text: "Votre code est {code}." } } })

  Read the visitor in server code.
  const user = await ${client}.currentUser()  // null when signed out
  const member = await ${client}.requireUser()  // throws SignInRequired when signed out
  Codes go out through the Email module, so the site needs email() in modules too.
  Local sign-in codes go to the test inbox printed by pnpm dev.
  Studio lists sign-in emails that failed under Activity, without the visitor's address.`;
}

export const addRecordsGuide = `Add records
  Import { collection, defineSite, select, text } from "pakshi" in pakshi.config.ts and add collections.
  defineSite({
    collections: {
      requests: collection({ label: "Requests", fields: {
        subject: text({ required: true }),
        stage: select(["open", "closed"], { required: true, readOnly: true, default: "open" }),
      } }),
    },
    modules: { ... },
  })
  A default fills a field that a new record leaves out. Adding a required field with a default
  also fills in the records that exist. readOnly fields change only through your code.
  Site code can read and change every record. It decides which ones a visitor may see.
  Set publishing: true on a collection whose entries staff draft and publish.
  Run pnpm exec pakshi docs again for the calls each collection has.`;

export function recordsGuide(collections: DataOptions["collections"]) {
  const listed = Object.entries(collections).map(
    ([name, { fields, actions = {} }]) =>
      `  site.data.${name}: ${Object.keys(fields).join(", ")}` +
      (Object.keys(actions).length ? `. Staff actions: ${Object.keys(actions).join(", ")}` : ""),
  );
  const [name = "requests"] = Object.keys(collections);
  const records = `site.data.${name}`;
  return `Records
${listed.join("\n")}
  const page = await ${records}.list({ where, orderBy, include, limit, cursor })
  for await (const record of ${records}.all({ where, orderBy, include })) { ... }
  list returns one page, 25 records unless you set a limit of up to 100. all reads every page.
  The loop may change or delete records, but don't sort by a field that it changes.
  where matches exactly. A field also takes { gt, gte, lt, lte }, { in: [...] }, { contains: "text" }
  for a text field, null, or { empty: true }, which also finds blank text and empty lists.
  include: { reference: true } adds the record it points at, or null. For a published collection
  it adds the published entry, with its fields under data.
  const record = await ${records}.get(id)
  const total = await ${records}.count(where)
  const result = await ${records}.create(values)
  await ${records}.createIfAbsent(key, values)  // safe to repeat after a lost reply
  await ${records}.update(id, { ifVersion: record.version, changes })
  await ${records}.increment(id, { by: { places: -1 }, if: { places: { gte: 1 } } })
  await ${records}.delete(id)
  Check result.status. Only saved has a record. An invalid write names each field in errors.
  To save several records together, use site.data.batch(), queue the changes, then await commit().
  Before a visitor can save, limit how often: if (!(await site.limit("book"))) return { status: "limited" }
  It counts about 20 calls a minute for each name and visitor. Pass address: request.headers
  .get("CF-Connecting-IP") ?? undefined to createClient in src/worker.ts, or it throws.
  Call it in server functions only, because a job or a staff action has no visitor.
  Site code reads every record. Check who is asking before you return one, and keep private
  responses out of shared caches.`;
}

export const addEmailGuide = `Send email
  Install @pakshi/email. In pakshi.config.ts, import { email } from "@pakshi/email" and add
  email: email() to modules. Run pnpm exec pakshi docs again for the call.`;

export function emailGuide(client: string) {
  return `Email
  await ${client}.send({ to, subject, text })  // also html, replyTo and up to 50 addresses in to
  Call it from server functions, jobs, events, staff actions and workflows.
  It returns once the email is queued. Failures are retried and then listed in Studio under Activity.
  An email can arrive twice. Check any address or text that a visitor supplies before you send.
  Local sites, previews and tests keep email in the test inbox printed by pnpm dev.
  For production, set PAKSHI_EMAIL_FROM on the publisher to an address of a domain that is set up in
  Cloudflare Email Service.`;
}

export function accessGuide(client: string) {
  return `Access
  Check await ${client}.has(resource) before returning private files.
  Use ${client}.hasMany(resources) for a list. Disable shared caching.
  When a signed-in listener asks for help, call await ${client}.reportProblem({ resource, checkoutId }).
  Omit checkoutId if unknown. Give the listener the reference when status is "reported".
  An authorised operator can look up the reference with pakshi inspect.`;
}

export function membershipsGuide(client: string) {
  return `Memberships
  const passes = await ${client}.list()
  Each renewal needs a new payment. Pass the original agreementId when renewing.
  To stop renewals, use ${client}.cancelAtPeriodEnd(agreementId).`;
}

export function storeGuide(client: string) {
  return `Store
  const catalogue = await ${client}.catalogue({ market, currency })
  const cart = await ${client}.cart({ cartId })
  const plan = await ${client}.prepare({ cartId })
  After the buyer accepts a ready quote, pass plan.quote to the checkout's confirm.
  Name a saved quote again with ${client}.quote(quoteId).
  Use ${client}.saveCart with all lines, the last revision and a fresh key for each edit.`;
}

export function ordersGuide(client: string, { path }: OrdersOptions) {
  return `Orders
  const order = await ${client}.byCheckout({ checkoutId })
  Handle private links on ${path} with ${client}.get({ orderId, token }).
  Clear the fragment after reading the order and token. Keep them out of logs.`;
}

/** `visitor` is the site's Auth client, for the offers that need to know who they are for. */
export function checkoutGuide(
  client: string,
  { offers, returnPath }: PaymentsOptions,
  visitor: string,
) {
  const people = {
    access: `, recipient: await ${visitor}.requireUser()`,
    pass: `, subscriber: await ${visitor}.requireUser()`,
    order: "",
  };
  const starts = Object.entries(offers).map(
    ([offer, { fulfilment }]) =>
      `  await ${client}.start({ offer: ${JSON.stringify(offer)}, idempotencyKey${people[fulfilment.kind]} })`,
  );
  return [
    "Checkout",
    ...starts,
    `  Call ${client}.confirm(quote) with a quote that the buyer accepted.`,
    "  Send the guest credential for guest orders.",
    "  Keep the purchase key across retries. Only ready includes a payment action.",
    `  Call ${client}.cancel with the same key or quote to stop an unpaid purchase.`,
    `  On return to ${returnPath}, check await ${client}.status(checkoutId).`,
    "  Only a verified paid checkout with fulfilled delivery completes the purchase.",
    "  Local sites and previews pay through a test page.",
  ].join("\n");
}

export function formsGuide(client: string, { definitions, notify, webhook }: FormsOptions) {
  const setting = (name: string) => "PAKSHI_FORMS_" + name.toUpperCase().replaceAll("-", "_");
  const guides = Object.entries(definitions).map(([form, definition]) => {
    const id = JSON.stringify(form);
    return [
      `Forms · ${form}`,
      `  const form = await ${client}.get(${id})`,
      `  await ${client}.submit(${id}, { revision, idempotencyKey, answers${definition.locales ? ", locale" : ""} })`,
      `  Required answers: ${JSON.stringify(definition.required)}`,
      `  Supported controls: ${definition.controls.join(", ")}`,
      ...(definition.locales ? [`  Languages: ${definition.locales.join(", ")}`] : []),
      ...(definition.features?.length ? [`  Features: ${definition.features.join(", ")}`] : []),
      "  Use projectForm(form.questions, answers, locale) to show steps and omit hidden answers.",
      "  Use the displayed revision. Retry a lost reply with the original guest cookie, key and answers.",
      "  Create each key with crypto.randomUUID().",
      "  Handle accepted, changed, invalid, conflict, forbidden and limited. Only accepted includes a receipt.",
    ].join("\n");
  });
  if (notify)
    guides.push(
      `  For production, set ${setting(notify)}_EMAIL to the address that gets notifications.`,
    );
  if (webhook)
    guides.push(`  For production, set ${setting(webhook)}_URL and ${setting(webhook)}_SECRET.`);
  return guides.join("\n");
}

export const bookingsGuide = `Take bookings
  One appointment for each dentist and time, which a cancelled one gives back:
  appointments: collection({
    label: "Appointments",
    fields: {
      patient: text({ required: true }),
      dentist: reference("dentists", { required: true }),
      startsAt: datetime({ required: true }),
      status: select(["booked", "cancelled"], { required: true, readOnly: true, default: "booked" }),
    },
    indexes: [["startsAt"]],
    unique: [{
      fields: ["dentist", "startsAt"],
      when: { status: { booked: true, cancelled: false } },
    }],
  })
  The database enforces the rule for your code and for staff. A write returns status "duplicate"
  when the time is taken. when names required fields, with true or false for each option of a
  select. To cancel, update status to "cancelled". Do not delete the record.

  Site code runs in UTC, so getHours() is not the clinic's hour, and new Date("2027-01-04T09:00") is
  not nine o'clock there. Keep one time zone in your code, and list a day from startOfDay(day) to
  startOfDay(day, 1):
    // src/clinic-time.ts
    export const timeZone = "Europe/London"
    const clock = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" })
    /** The clinic's day and time, such as "2027-07-01" and "17:30:00". */
    export function localTime(at: Date) {
      const [day = "", time = ""] = clock.format(at).split(" ")
      return { day, time }
    }
    /** The moment of a day and time at the clinic, such as "2027-07-01" and "09:00". */
    export function momentAt(day: string, time: string) {
      const wanted = Date.parse(day + "T" + time + "Z")
      const read = (at: number) => {
        const local = localTime(new Date(at))
        return Date.parse(local.day + "T" + local.time + "Z")
      }
      // The clocks may change that day, so try the offsets of the day before and the day after.
      const using = (at: number) => wanted - (read(at) - at)
      const [before, after] = [using(wanted - 86_400_000), using(wanted + 86_400_000)]
      return new Date(read(before) !== wanted && read(after) === wanted ? after : before)
    }
    /** The moment a day starts at the clinic. later moves on by that many days. */
    export function startOfDay(day: string, later = 0) {
      const date = new Date(day)
      date.setUTCDate(date.getUTCDate() + later)
      return momentAt(date.toISOString().slice(0, 10), "00:00")
    }

  Give reception an action above the list that runs your own checks:
    action("appointments", "book", {
      label: "Book an appointment",
      record: false,
      input: {
        patient: text({ required: true }),
        dentist: reference("dentists", { required: true }),
        startsAt: datetime({ required: true }),
      },
      async run({ site, input, key }) {
        const { time } = localTime(input.startsAt)
        if (time < "09:00" || time >= "17:00")
          return { status: "refused", message: "The clinic is open from 09:00 to 17:00." }
        const result = await site.data.appointments.createIfAbsent(key, input)
        if (result.status === "duplicate")
          return { status: "refused", message: "That time is taken." }
        if (result.status === "invalid")
          return { status: "refused", message: "Check " + Object.keys(result.errors).join(", ") }
        if (result.record.status === "cancelled")
          return { status: "refused", message: "That booking was cancelled. Press again to rebook." }
        return { status: "done", message: "Booked " + input.patient }
      },
    })
  key stays the same when staff press the button again after a lost reply, so createIfAbsent finds
  the booking that was saved. On the site, use a key of the form's own. A key keeps finding its
  first record, even a cancelled one, so check record.status and book again with a new key.
  A reference to a published entry must exist and be published, or the write is "invalid".

  Staff need "Manage records". They see Upcoming, Today, Tomorrow and This week for a collection's
  first datetime field, and can filter, search and order by any plain field. Import timeZone from
  src/clinic-time.ts into pakshi.config.ts and pass it to defineSite, or Studio shows each reader the
  time zone of their own browser.

  A unique rule compares start times, not lengths. If lengths differ, add a collection with one
  record for each 15-minute step, unique by dentist and time, with internal: true so that staff cannot change it. Create
  the appointment and its steps in one batch, and delete the steps when it is cancelled.
  A batch that swaps two appointments is a "duplicate". Cancel one, then move both in one batch.
  For a number of places, keep a record with the places left. In a batch, use
  increment(id, { by: { left: -1 }, if: { left: { gte: 1 } } }) with the booking.
  Declare an index for each lookup a page or staff repeat, such as ["startsAt"] or
  ["dentist", "startsAt"]. Queries still work without one.`;

export function contentGuide(
  client: string,
  { locales, defaultLocale, collections }: ContentOptions,
) {
  const guides = Object.entries(collections).map(([name, { fields }]) => {
    const collection = `${client}[${JSON.stringify(name)}]`;
    return `  const page = await ${collection}.list({ locale: ${JSON.stringify(defaultLocale)} })
  const entry = await ${collection}.get(id)
  Fields: ${Object.keys(fields).join(", ")}`;
  });
  return `Content · ${locales.join(", ")} (default ${defaultLocale})
${guides.join("\n")}
  for await (const entry of collection.all({ where, orderBy })) reads every page of list.
  list, all and get only return what is published. Staff edit and publish drafts in Studio.
  Site code can also write drafts, for an import or to fill in a new field.
  const result = await collection.drafts.update(id, { version, changes })
  Handle saved, invalid, conflict and missing. Pass the version of the draft you read.
  Never show a draft to visitors. Only staff publish and withdraw, one entry at a time in Studio.
  delete(id, { version }) works for an entry that is not live or scheduled and that nothing
  refers to.`;
}

export function mediaGuide(client: string) {
  return `Media
  const images = await ${client}.getMany(ids)
  const response = await ${client}.read(id, "small", request)
  Serve that response at an address of your own, such as /__pakshi/media/<id>/small, from
  src/worker.ts. An image has variants with a size and a width for srcset.
  In src/preview.tsx, draft.previewImages[id] has src and alt for an image in the draft.
  Its Content-Security-Policy needs img-src data:.
  Visitors can only read an image while a published entry shows it. Originals stay private.`;
}

export const callbacksGuide = `Staff actions, jobs and discounts
  Import { action, defineDiscount, defineSite, on, schedule } from "pakshi" in pakshi.config.ts.
  Give defineSite a second argument with the code Pakshi may run.
  export default defineSite({ collections, modules }, [
    action("requests", "close", {
      label: "Close",
      input: { note: text({ label: "Note" }) },
      async run({ site, record, staff, input }) {
        if (!staff.owner) return { status: "refused", message: "Only the owner can close a request." }
        await site.data.requests.update(record.id, { changes: { stage: "closed" } })
        return { status: "done", message: "Request closed" }
      },
    }),
    schedule({
      name: "weekly", cron: "0 9 * * MON", timeZone: "Europe/London",
      run: ({ site, scheduledAt, deliveryId }) => sendReport(site, scheduledAt, deliveryId),
    }),
    on("checkout.paid", ({ site, checkout }) => startJournal(site, checkout)),
    on("visitor.deleted", ({ site, visitor }) => forgetVisitor(site, visitor.id)),
    defineDiscount("group", ({ quantity }) =>
      quantity >= 10 ? { label: "Group", percentOff: 15 } : null),
  ])
  Each one receives the whole site client. Studio shows an action as a button on every record,
  or once above the list with record: false.
  when: { status: { booked: true, cancelled: false } } offers it only on records that match, and the
  Runtime refuses it on others. Name every option. The fields must be required. Save with
  ifVersion: record.version, because the record can change while your code runs.
  A schedule or event can run more than once. Use deliveryId as the key for external calls.
  Throw to try again later.

  In src/worker.ts import { runSiteCall, type SiteCall } from "pakshi/server".
  Add this method beside fetch on the default WorkerEntrypoint. Do not expose it over HTTP.
  pakshi(call: SiteCall) { return runSiteCall(config, this.env, call) }

  Use the staff API with the operator header file for this environment. Every call is a POST with JSON.
  /api/jobs/list with {} returns the schedules and the jobs that failed.
  /api/jobs/run with {"module":"site","name":"weekly","id":"<new UUID>"} starts a run now. Previews only run by hand.
  /api/jobs/retry with {"id":"<job>"} tries a failed job again after a fix.
  /api/data/requests.list with {} reads the records of the requests collection.
  /api/studio/entries with null lists every page and what you can call there.`;

export function settingsGuide(settings: SiteSettings) {
  const declared = Object.entries(settings).map(([name, type]) => `${name} (${type})`);
  return `Settings and secrets for your own code
  ${declared.length ? `This site declares ${declared.join(", ")}.` : "Use these for a key or address of a provider that Pakshi does not support."}
  In pakshi.config.ts, declare names in capitals. The types are text, url, integer and boolean.
  defineSite({ settings: { SMS_KEY: "text", SMS_ON: "boolean" }, ... })
  In cloudflare.config.ts, list each name in env.
  PAKSHI_SITE_SMS_KEY: bindings.secret(),
  Read them on the server, in jobs, actions, events and workflows.
  const { SMS_KEY, SMS_ON } = site.settings
  Put test values in .dev.vars, which Git ignores. pnpm dev picks up changes to it.
  PAKSHI_SITE_SMS_KEY=test-key
  To deploy, set the same names in the environment of pakshi deploy. The site keeps them for later deployments.
  Every declared setting needs a value. Use a boolean for something that can be switched off.
  Never return a setting to the browser, log it, write it into source or put it in an error message. Previews need test values of their own.`;
}

export const deploymentGuide = `Deploy to your Cloudflare account
  Set worker.name in cloudflare.config.ts for local development. A built preview uses the saved name.
  Keep the PAKSHI binding to pakshi-runtime with exportName "SiteApi".
  The deploy --name flag selects the live Site Worker. Pakshi connects both Workers.
  Confirm the account and get the owner's approval before creating public resources.
  Use an Alchemy profile or API token that can edit Workers, D1, R2 and Queues.
  Set CLOUDFLARE_ACCOUNT_ID, SITE and OWNER_EMAIL. Choose a unique Worker name for SITE.
  pnpm check
  pnpm exec pakshi deploy --prebuilt --account-id "$CLOUDFLARE_ACCOUNT_ID" --name "$SITE" --owner "$OWNER_EMAIL"
  Use --simulate-email only for a dedicated test site. Keep the owner invitation private.
  To change the site, its modules or its provider settings, deploy again. Any checkout with the credentials can do it.
  If a command stops, run it again. A PAKSHI_* setting you leave out keeps its value. Set it to nothing to clear it.
  pnpm exec pakshi status --account-id "$CLOUDFLARE_ACCOUNT_ID" --name "$SITE" lists what needs you or the staff.
  pnpm exec pakshi pull my-copy --account-id "$CLOUDFLARE_ACCOUNT_ID" --name "$SITE" saves the live site's source in a new folder.
  pnpm exec pakshi rollback deploys the previous build again and keeps the live data.
  To rename a stored field, set key to its old name. A release is refused if entries still
  use the language or field it takes away, and the message says what to do first.`;
