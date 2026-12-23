import { globSync } from "node:fs";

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
  In pakshi.config.ts, import { auth } from "@pakshi/auth" and add auth: auth() to modules.
  Run pnpm exec pakshi docs again for the Worker routes and visitor session calls.`;
}

export function authGuide(client: string) {
  return `Auth
  In src/worker.ts, create a client for each request. Keep any existing guest option.
  const site = createClient(config, this.env.PAKSHI, { cookie: request.headers.get("Cookie") ?? undefined })
  if (new URL(request.url).pathname.startsWith("/__pakshi/auth/")) return ${client}.handle(request)
  Forward Auth requests before calling start.fetch.

  In the browser, send JSON to the same origin. Use Content-Type: application/json.
  POST /__pakshi/auth/request-code with { email, locale } where locale is "en" or "fr".
  After { ok: true }, ask for the six-digit code as text, including any leading zero.
  POST /__pakshi/auth/verify-code with { email, code }.
  If the response is { mfaRequired: true }, send the second code to
  POST /__pakshi/auth/verify-mfa with { code }.
  A successful sign-in returns { user } and sets the visitor's session cookie.
  To check a lost reply, GET /__pakshi/auth/session. A signed-out visitor gets { user: null }.

  Read the visitor in server code.
  const user = await ${client}.currentUser()  // null when signed out
  const member = await ${client}.requireUser()  // throws SignInRequired when signed out
  Local sign-in codes go to the simulated inbox printed by pnpm dev.
  For production, set PAKSHI_AUTH_EMAIL_FROM on the publisher to a Cloudflare Email Service sender.`;
}

export const addRecordsGuide = `Add private records
  Private records require Auth. Import { data } from "pakshi" and add this entry to modules in pakshi.config.ts.
  data: data({ collections: {
    requests: { label: "Requests", fields: { subject: "text" }, managed: { stage: "text" } },
  } })
  Add staffAction to the default WorkerEntrypoint in src/worker.ts for Studio.
  Run pnpm exec pakshi docs again for your collection clients and a typed staffAction example.`;

export const staffGuide = `Private record access
  Send every visitor field in values. Omit managed fields. Auth sets the owner.
  Use a new key per submission. Reuse the key and values after a lost reply.
  Check result.status for saved, invalid, conflict, forbidden or missing. Only saved has result.record.
  Pass retryOnly: true to recover a previous save without creating a new record.
  list returns { items, nextCursor } for the signed-in visitor. A missing session or invalid cursor returns null.
  Each record has id, owner, createdAt, version and values. Managed values are absent until staff set them.
  Pass a non-null nextCursor to list for the next page. Keep private responses out of shared caches.

Staff actions in src/worker.ts
  Keep the default export, a class that extends WorkerEntrypoint. Add staffAction beside fetch.
  The Runtime calls this method privately after checking records.manage. Do not add a public route.
  Import the types at the top of the file.
  import type { StaffInvocation, StaffDecision } from "pakshi/server"

  This example lets the owner close a request with a text subject and a managed text stage.
  Adapt the collection ID, fields and permissions to your site.
  async staffAction(input: StaffInvocation): Promise<StaffDecision> {
    if (input.collection !== "requests" || !input.actor.owner) return { status: "forbidden" }
    if (input.operation === "list") {
      return {
        status: "allowed",
        cards: input.records.map(({ id, values }) => ({
          id, title: String(values.subject), description: String(values.stage ?? "Open"),
          choices: values.stage ? [] : [{ label: "Close", value: "close" }],
        })),
      }
    }
    if (input.value !== "close") return { status: "invalid" }
    if (input.record.values.stage) return { status: "conflict" }
    return { status: "update", changes: { stage: "Closed" } }
  }

  Both operations receive collection and the verified actor { id, owner }.
  list receives locale and records. Each card must use a distinct ID on that page.
  apply receives the current record and the chosen value. Recheck the choice before returning changes.
  The Runtime checks the reviewed version and saves only managed fields. Reload after a conflict.
  pnpm check calls list with an empty page and accepts a policy refusal.
  Test apply in Studio and verify privacy with a second visitor.`;

export const deploymentGuide = `Deploy to your Cloudflare account
  Set worker.name in cloudflare.config.ts for local development. A built preview uses the saved name.
  Keep the PAKSHI binding to pakshi-runtime with exportName "SiteApi".
  The deploy --name flag selects the live Site Worker. Pakshi connects both Workers.
  Confirm the account and get the owner's approval before creating public resources.
  Use an Alchemy profile or API token with Workers and D1 access. Media and file uploads also need R2.
  Set CLOUDFLARE_ACCOUNT_ID, SITE and OWNER_EMAIL. Choose a unique Worker name for SITE.
  pnpm check
  pnpm exec pakshi deploy --prebuilt --account-id "$CLOUDFLARE_ACCOUNT_ID" --name "$SITE" --owner "$OWNER_EMAIL"
  Use --simulate-email only for a dedicated test site. Keep the owner invitation private.
  Store .pakshi/builds and .pakshi/deployments together in private persistent storage.
  You can add collections, optional Content fields, optional visitor fields and staff-managed fields.
  Keep the installed modules, locales and provider settings unchanged.`;
