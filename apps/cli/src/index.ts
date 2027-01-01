#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { UsageDays } from "@repo/definition/schema";
import { usageDays } from "@repo/definition/wire";
import { Argument, Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { version } from "../package.json" with { type: "json" };
import { operations } from "./infra/contract.ts";
import { answerWith, AsJson } from "./output.ts";

const prebuilt = Flag.Boolean("prebuilt").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Use the last build instead of building the site now"),
);
const confirm = Flag.String("confirm").pipe(
  Flag.optional,
  Flag.map(Option.getOrNull),
  Flag.withDescription("The site's name, to go on without a question"),
);
const deploy = Command.make(
  "deploy",
  {
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Say what would change, and change nothing"),
    ),
    prebuilt,
    reviewed: Flag.String("reviewed").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription(
        "Deploy only the standalone files matching this review ID, without rebuilding",
      ),
    ),
    confirm,
  },
  answerWith(() => import("./commands/deploy.ts").then(({ deploy }) => deploy)),
).pipe(Command.withDescription("Build the site and put it online"));

const installation = {
  name: Flag.String("name").pipe(
    Flag.withDefault("pakshi"),
    Flag.withDescription("The installation in this account, such as pakshi"),
  ),
};
const host = Command.make(
  "host",
  {
    ...installation,
    turnstile: Flag.Boolean("turnstile").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Enable Turnstile for email codes on an existing console"),
    ),
    publicRegistration: Flag.Boolean("public-registration").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Let anyone sign in and create organizations on a new installation"),
    ),
    withoutCustomerDomains: Flag.Boolean("without-customer-domains").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Install without customer domains or Cloudflare for SaaS"),
    ),
    traffic: Flag.String("traffic").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription(
        "Set the traffic default to observe or pilot. Omit on upgrade to keep it.",
      ),
    ),
    visitsWorker: Flag.String("visits-worker").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription(
        "Use a private Basin reporting Worker for production projects. Omit to keep the current setting or pass none to disconnect.",
      ),
    ),
    approvedRuntimeAdditions: Flag.String("approved-runtime-additions").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription(
        "Replace approvals for all projects with comma-separated SHA-256 hashes of independently reviewed added-modules.js files. Include versions still in use. Use none to clear or omit this flag to keep approvals.",
      ),
    ),
  },
  answerWith(() => import("./commands/host.ts").then(({ host }) => host)),
).pipe(
  Command.withDescription("Install or update Pakshi Cloud in your Cloudflare account"),
  Command.withSubcommands([
    Command.make(
      "token",
      installation,
      answerWith(() => import("./commands/host.ts").then(({ replaceToken }) => replaceToken)),
    ).pipe(Command.withDescription("Replace the Cloudflare account token for the engine")),
    Command.make(
      "admin",
      { ...installation, email: Argument.String("email") },
      answerWith(() => import("./commands/host.ts").then(({ recover }) => recover)),
    ).pipe(Command.withDescription("Make somebody an administrator and give them a sign-in link")),
  ]),
);

const installationFlags = {
  account: Flag.String("account").pipe(Flag.withDescription("The Cloudflare account ID")),
  host: Flag.String("host").pipe(
    Flag.optional,
    Flag.map(Option.getOrNull),
    Flag.withDescription("The installation name from pakshi host, shared by all its sites"),
  ),
  site: Flag.String("site").pipe(
    Flag.optional,
    Flag.map(Option.getOrNull),
    Flag.withDescription("The standalone installation name (up to 36 characters)"),
  ),
  confirm: Flag.String("confirm").pipe(
    Flag.optional,
    Flag.map(Option.getOrNull),
    Flag.withDescription("The state Worker name shown in the preview. Omit to preview only"),
  ),
};

const infrastructure = Command.make("infra").pipe(
  Command.withDescription("Maintain infrastructure for a host or standalone site"),
  Command.withSubcommands([
    Command.make(
      "upgrade",
      installationFlags,
      answerWith(() => import("./commands/infrastructure.ts").then(({ upgrade }) => upgrade)),
    ).pipe(Command.withDescription("Preview or confirm a state Worker upgrade")),
  ]),
);

const basin = Command.make(
  "basin",
  {
    operation: Argument.Literals("operation", operations).pipe(
      Argument.withDescription("plan, apply, prune or destroy Basin resources"),
    ),
    recover: Flag.String("recover").pipe(
      Flag.atMost(4),
      Flag.withDescription(
        "Resume an interrupted create with a verified catalog=ID, stream=ID, sink=ID or pipeline=ID. Repeat for each resource.",
      ),
    ),
    retireScope: Flag.String("retire-scope").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription(
        "With prune, remove the history of one disconnected VISITS_SITE instead of expiring old rows.",
      ),
    ),
    ...installationFlags,
  },
  answerWith(() => import("./commands/basin.ts").then(({ basin }) => basin)),
).pipe(Command.withDescription("Manage private Basin reporting for one host or standalone site"));

const runtime = Command.make(
  "runtime",
  {},
  answerWith(() => import("./commands/runtime.ts").then(({ runtime }) => runtime)),
).pipe(
  Command.withDescription(
    "Write Pakshi's Runtime into .pakshi/runtime, for a site that you deploy with cf, Wrangler or Alchemy",
  ),
);

const preview = Command.make(
  "preview",
  {
    list: Flag.Boolean("list").pipe(
      Flag.withDefault(false),
      Flag.withDescription("List active previews with their IDs, builds, links and expiry times"),
    ),
    end: Flag.Boolean("end").pipe(
      // Otherwise a partial ID like "1" becomes a boolean and ends the only preview.
      Flag.withOptionalValue("true"),
      Flag.withDefault(false),
      Flag.withDescription(
        "End one preview with --end <id>. Omit the ID only if there is just one",
      ),
    ),
    id: Argument.String("id").pipe(
      Argument.optional,
      Argument.map(Option.getOrNull),
      Argument.withDescription("The preview ID from --list, for use with --end"),
    ),
    prebuilt,
  },
  answerWith(() => import("./commands/preview.ts").then(({ preview }) => preview)),
).pipe(
  Command.withDescription(
    "Build a separate preview on Pakshi Cloud with simulated payments and a test inbox",
  ),
);

const rollback = Command.make(
  "rollback",
  {
    release: Argument.Int("release").pipe(
      Argument.optional,
      Argument.map(Option.getOrNull),
      Argument.withDescription(
        "The number of the release. Without it, the one before the live one",
      ),
    ),
  },
  answerWith(() => import("./commands/rollback.ts").then(({ rollback }) => rollback)),
).pipe(Command.withDescription("Go back to an earlier release. Data stays as it is"));

const add = Command.make(
  "add",
  {
    blocks: Argument.String("block").pipe(
      Argument.variadic(),
      Argument.withDescription("Which ones. Without any, it lists them"),
    ),
  },
  answerWith(() => import("./commands/add.ts").then(({ add }) => add)),
).pipe(
  Command.withDescription(
    "Copy a finished part of a page into the site, such as its header. In an app without Pakshi, add Pakshi to it",
  ),
);

const update = Command.make(
  "update",
  {},
  answerWith(() =>
    import("./commands/update.ts").then(
      ({ update }) =>
        () =>
          update,
    ),
  ),
).pipe(
  Command.withDescription("Join what is new in the copied blocks with your own changes to them"),
);

const dev = Command.make(
  "dev",
  {
    args: Argument.String("args").pipe(
      Argument.variadic(),
      Argument.withDescription(
        "What `wrangler dev` gets, after two dashes, such as `-- --port 9000`",
      ),
    ),
  },
  answerWith(() => import("./commands/dev.ts").then(({ dev }) => dev)),
).pipe(
  Command.withDescription("Run `wrangler dev` with Pakshi beside it, for an app without Vite"),
);

const generate = Command.make(
  "generate",
  {},
  answerWith(() =>
    import("./commands/generate.ts").then(
      ({ generate }) =>
        () =>
          generate,
    ),
  ),
).pipe(
  Command.withDescription(
    "Write src/pakshi.gen.ts again, before Wrangler builds an app without Vite",
  ),
);

const info = Command.make(
  "info",
  {},
  answerWith(() => import("./commands/info.ts").then(({ info }) => info)),
).pipe(
  Command.withDescription("Show the local site's versions, setup, release process and guides"),
);

const check = Command.make(
  "check",
  {},
  answerWith(() =>
    import("./commands/check.ts").then(
      ({ check }) =>
        () =>
          check,
    ),
  ),
).pipe(Command.withDescription("Say what an app that has its own Worker still lacks for Pakshi"));

const doctor = Command.make(
  "doctor",
  {},
  answerWith(() =>
    import("./commands/doctor.ts").then(
      ({ doctor }) =>
        () =>
          doctor,
    ),
  ),
).pipe(Command.withDescription("Say which copied blocks have something new, and change nothing"));

const pull = Command.make(
  "pull",
  {
    project: Argument.String("project").pipe(
      Argument.withDescription("The name of the project on Pakshi Cloud"),
    ),
    folder: Argument.String("folder").pipe(
      Argument.optional,
      Argument.map(Option.getOrNull),
      Argument.withDescription("The new folder. Without it, it has the name of the project"),
    ),
    release: Flag.Int("release").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription("The number of the release. Without it, the live one"),
    ),
  },
  answerWith(() => import("./commands/pull.ts").then(({ pull }) => pull)),
).pipe(Command.withDescription("Get the source of a site on Pakshi Cloud, to go on with it here"));

const status = Command.make(
  "status",
  {},
  answerWith(() =>
    import("./commands/status.ts").then(
      ({ status }) =>
        () =>
          status,
    ),
  ),
).pipe(Command.withDescription("Show what is live, and where"));

const usage = Command.make(
  "usage",
  {
    days: Flag.Int("days").pipe(
      Flag.withSchema(UsageDays),
      Flag.withDefault(usageDays.default),
      Flag.withDescription(
        `Completed UTC days in each comparison period, 1 to ${usageDays.maximum}`,
      ),
    ),
  },
  answerWith(() => import("./commands/usage.ts").then(({ usage }) => usage)),
).pipe(Command.withDescription("Compare usage and list-price estimates on a standalone site"));

const failures = Command.make(
  "failures",
  {
    id: Argument.String("id").pipe(
      Argument.optional,
      Argument.map(Option.getOrNull),
      Argument.withDescription(
        "The ID that Studio shows with an error, for all that the log has about it",
      ),
    ),
    limit: Flag.Int("limit").pipe(
      Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
      Flag.withDefault(20),
      Flag.withDescription("How many to show, from the newest. Without it, 20"),
    ),
  },
  answerWith(() => import("./commands/failures.ts").then(({ failures }) => failures)),
).pipe(Command.withDescription("Show what broke on the live site in the last seven days, and why"));

const link = Command.make(
  "link",
  { project: Argument.String("project") },
  answerWith(() => import("./commands/login.ts").then(({ link }) => link)),
).pipe(Command.withDescription("Save an authorized project and its console in pakshi.json"));

const login = Command.make(
  "login",
  {
    project: Flag.String("project").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription(
        "Ask for access to one site in a separate home directory. Use its project link, such as https://cloud.example/sites/tea-shop",
      ),
    ),
    code: Argument.String("code").pipe(
      Argument.optional,
      Argument.map(Option.getOrNull),
      Argument.withDescription("From the page that the link opens. Without it, you get the link"),
    ),
  },
  answerWith(() => import("./commands/login.ts").then(({ login }) => login)),
).pipe(Command.withDescription("Sign in to Pakshi Cloud for one project or your whole account"));

const logout = Command.make(
  "logout",
  {},
  answerWith(() =>
    import("./commands/login.ts").then(
      ({ logout }) =>
        () =>
          logout,
    ),
  ),
).pipe(Command.withDescription("End the login for Pakshi Cloud on this computer"));

const owner = Command.make(
  "owner",
  {
    email: Argument.String("email").pipe(
      Argument.withDescription("Email address of the first Studio owner"),
    ),
    replace: Flag.String("replace").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription("Withdraw this pending invitation ID and invite the named person"),
    ),
  },
  answerWith(() => import("./commands/owner.ts").then(({ owner }) => owner)),
).pipe(Command.withDescription("Invite the first Studio owner on a standalone site"));

const client = Flag.String("client").pipe(
  Flag.withDescription(
    "Client ID of your own private Cloudflare OAuth client with only Memberships Read",
  ),
);
const recover = Command.make("recover").pipe(
  Command.withDescription(
    "Replace a Studio owner who can't act on a standalone site, as Super Administrator of its Cloudflare account",
  ),
  Command.withSubcommands([
    Command.make(
      "status",
      {},
      answerWith(() =>
        import("./commands/recover.ts").then(
          ({ status }) =>
            () =>
              status,
        ),
      ),
    ).pipe(Command.withDescription("Show the request, its deadline and what comes next")),
    Command.make(
      "request",
      {
        email: Argument.String("email").pipe(
          Argument.withDescription("Email address of the new owner"),
        ),
        replace: Flag.String("replace").pipe(
          Flag.optional,
          Flag.map(Option.getOrNull),
          Flag.withDescription("Email address of the owner who loses access. Omit if none is left"),
        ),
        reason: Flag.String("reason").pipe(
          Flag.withDescription("Why no Studio owner can make this change"),
        ),
        client,
      },
      answerWith(() => import("./commands/recover.ts").then(({ request }) => request)),
    ).pipe(Command.withDescription("Ask for a new owner. Owners then have 24 hours to object")),
    Command.make(
      "invite",
      {
        client,
        link: Flag.Boolean("link").pipe(
          Flag.withDefault(false),
          Flag.withDescription("Show a private link in your browser instead of emailing it"),
        ),
        withoutNotice: Flag.Boolean("without-notice").pipe(
          Flag.withDefault(false),
          Flag.withDescription(
            "Go on although no notice to the owners is confirmed. Studio records this",
          ),
        ),
      },
      answerWith(() => import("./commands/recover.ts").then(({ invite }) => invite)),
    ).pipe(Command.withDescription("After the wait, invite the new owner for one hour")),
    Command.make(
      "finish",
      { client },
      answerWith(() => import("./commands/recover.ts").then(({ finish }) => finish)),
    ).pipe(Command.withDescription("Make the change, after the new owner has accepted")),
    Command.make(
      "cancel",
      { client },
      answerWith(() => import("./commands/recover.ts").then(({ cancel }) => cancel)),
    ).pipe(Command.withDescription("Withdraw the request and its invitation")),
  ]),
);

const signIn = Command.make(
  "sign-in",
  {
    email: Argument.String("email").pipe(
      Argument.withDescription("Whose account it is. Where anyone can join, it can be a new one"),
    ),
    local: Flag.Boolean("local").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Sign in on the site that `npm run dev` runs, not on the live one"),
    ),
  },
  answerWith(() => import("./commands/sign-in.ts").then(({ signIn }) => signIn)),
).pipe(
  Command.withDescription(
    "Make a link that signs a visitor in on the website, for trying it before emails work",
  ),
);

const runJob = Command.make(
  "run-job",
  {
    name: Argument.String("name").pipe(
      Argument.withDescription(
        'What the site calls it, such as reminders in site.job("reminders")',
      ),
    ),
  },
  answerWith(() => import("./commands/run-job.ts").then(({ runJob }) => runJob)),
).pipe(
  Command.withDescription(
    "Run a job now, on the site that `npm run dev` runs, without waiting for its time",
  ),
);

const secretName = {
  name: Argument.String("name").pipe(Argument.withDescription("Such as STRIPE_SECRET_KEY")),
};
const secret = Command.make("secret").pipe(
  Command.withDescription("Manage the keys and passwords that the site and Pakshi need"),
  Command.withSubcommands([
    Command.make(
      "set",
      secretName,
      answerWith(() => import("./commands/secret.ts").then(({ setSecret }) => setSecret)),
    ).pipe(
      Command.withDescription("Save a secret. It asks for the value, or reads it from a pipe"),
    ),
    Command.make(
      "list",
      {},
      answerWith(() =>
        import("./commands/secret.ts").then(
          ({ listSecrets }) =>
            () =>
              listSecrets,
        ),
      ),
    ).pipe(Command.withDescription("List the names. Nobody can read the values again")),
    Command.make(
      "delete",
      secretName,
      answerWith(() => import("./commands/secret.ts").then(({ deleteSecret }) => deleteSecret)),
    ).pipe(Command.withDescription("Delete a secret")),
    Command.make(
      "renew",
      { confirm },
      answerWith(() => import("./commands/secret.ts").then(({ renewKey }) => renewKey)),
    ).pipe(
      Command.withDescription("Give the site another key of its own, which signs everybody out"),
    ),
  ]),
);

const hostname = Argument.String("hostname").pipe(
  Argument.withDescription("Such as www.example.com"),
);
const domain = Command.make("domain").pipe(
  Command.withDescription("Manage the domains of the site"),
  Command.withSubcommands([
    Command.make(
      "add",
      {
        hostname,
        main: Flag.Boolean("main").pipe(
          Flag.withDefault(false),
          Flag.withDescription("Use it in emails and for the way back from a payment"),
        ),
      },
      answerWith(() => import("./commands/domain.ts").then(({ addDomain }) => addDomain)),
    ).pipe(
      Command.withDescription("Connect a domain, or see how far it is. The first is the main one"),
    ),
    Command.make(
      "remove",
      { hostname },
      answerWith(() => import("./commands/domain.ts").then(({ removeDomain }) => removeDomain)),
    ).pipe(Command.withDescription("Disconnect a domain")),
    Command.make(
      "list",
      {},
      answerWith(() =>
        import("./commands/domain.ts").then(
          ({ listDomains }) =>
            () =>
              listDomains,
        ),
      ),
    ).pipe(Command.withDescription("List the domains, and whether they show the site yet")),
  ]),
);

function isLocale(tag: string) {
  try {
    return Intl.NumberFormat.supportedLocalesOf(tag).length > 0;
  } catch {
    return false;
  }
}

const importEntries = Command.make(
  "import",
  {
    collection: Argument.String("collection").pipe(
      Argument.withDescription(
        "The name of what it goes into in src/site.ts: a content(), a single() or records()",
      ),
    ),
    folder: Argument.String("folder").pipe(
      Argument.withDescription(
        "Has a .json file for each entry, and its pictures. Products can also be in products.csv, with a row for each size",
      ),
    ),
    local: Flag.Boolean("local").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Import into the site that `npm run dev` runs, not into the live one"),
    ),
    publish: Flag.Boolean("publish").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Only with --local. Publish drafts and approve moderated records. On live sites staff do this in Studio",
      ),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Check everything, say what would change and how numbers were read, and change nothing",
      ),
    ),
    numberLocale: Flag.String("number-locale").pipe(
      Flag.filter(isLocale, (tag) => `"${tag}" is no locale, such as en, de or fr-CA`),
      Flag.optional,
      Flag.map(Option.getOrUndefined),
      Flag.withDescription(
        "How a spreadsheet writes its numbers, such as en for 1,250.50 or de for 1.250,50. Use en for a file that Pakshi exported",
      ),
    ),
  },
  answerWith(() => import("./commands/import.ts").then(({ importEntries }) => importEntries)),
).pipe(
  Command.withDescription("Bring content from files and records from a spreadsheet into the site"),
);

const folder = Argument.String("folder").pipe(
  Argument.withDescription("A folder on this computer, outside of the site's repository"),
);
const backup = Command.make(
  "backup",
  {
    folder,
    night: Flag.String("night").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription("Download a nightly backup by UTC date, such as 2026-12-26"),
    ),
  },
  answerWith(() => import("./commands/backup.ts").then(({ backup }) => backup)),
).pipe(
  Command.withDescription(
    "Copy the site's records and files to this computer, while the site goes on",
  ),
);

const restore = Command.make(
  "restore",
  { folder },
  answerWith(() => import("./commands/restore.ts").then(({ restore }) => restore)),
).pipe(Command.withDescription("Put the site online as a new one, with the data of a backup"));

const rewind = Command.make(
  "rewind",
  {
    time: Argument.String("time").pipe(
      Argument.withDescription(
        "Such as 2026-12-26T09:15Z. A local time must occur exactly once on this computer.",
      ),
    ),
    bookmark: Flag.String("bookmark").pipe(
      Flag.optional,
      Flag.map(Option.getOrNull),
      Flag.withDescription(
        "The exact state, from the command that an earlier rewind printed to undo it",
      ),
    ),
    confirm,
  },
  answerWith(() => import("./commands/rewind.ts").then(({ rewind }) => rewind)),
).pipe(Command.withDescription("Take the records back to an earlier time, up to 30 days ago"));

const transfer = Command.make(
  "transfer",
  {
    organization: Argument.String("organization").pipe(
      Argument.optional,
      Argument.map(Option.getOrNull),
      Argument.withDescription("Name of the receiving organization"),
    ),
    cancel: Flag.Boolean("cancel").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Withdraw a pending transfer offer"),
    ),
    confirm,
  },
  answerWith(() => import("./commands/transfer.ts").then(({ transfer }) => transfer)),
).pipe(Command.withDescription("Move a project on Pakshi Cloud to another organization"));

const destroy = Command.make(
  "destroy",
  { confirm },
  answerWith(() => import("./commands/destroy.ts").then(({ destroy }) => destroy)),
).pipe(
  Command.withDescription(
    "Delete the site with all of its data and files. On Pakshi Cloud, the data goes a week later",
  ),
);

Command.make("pakshi").pipe(
  Command.withDescription(
    "Puts a Pakshi site online, in its owner's Cloudflare account or on Pakshi Cloud",
  ),
  Command.withSubcommands([
    add,
    update,
    doctor,
    info,
    check,
    dev,
    generate,
    deploy,
    host,
    basin,
    infrastructure,
    runtime,
    preview,
    rollback,
    pull,
    status,
    usage,
    failures,
    owner,
    recover,
    signIn,
    runJob,
    secret,
    domain,
    importEntries,
    backup,
    restore,
    rewind,
    transfer,
    destroy,
    login,
    link,
    logout,
  ]),
  Command.withGlobalFlags([AsJson]),
  Command.run({ version }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
