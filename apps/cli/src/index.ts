#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { launch } from "@repo/local-dev";
import { loadSiteConfig } from "@repo/site-config";
import { Command, Flag } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { version } from "../package.json";
import { auth, login, organizations, projects } from "./cloud.js";
import { domain } from "./domain.js";
import {
  addAuthGuide,
  addRecordsGuide,
  authGuide,
  deploymentGuide,
  jobsGuide,
  staffGuide,
} from "./guides.js";
import { backup, inspect, resetPassword, restore } from "./recovery.js";
import {
  backfill,
  build,
  catalogue,
  deploy,
  publish,
  reconcile,
  rollback,
  upgrade,
} from "./release.js";
import { owner, studioAccess } from "./studio.js";

function localSite(options: {
  readonly fresh: boolean;
  readonly built: boolean;
  readonly storeFile?: Option.Option<string>;
}) {
  return Effect.acquireRelease(
    Effect.tryPromise(async () => {
      const runtimeSource = await readFile(new URL("./runtime.mjs", import.meta.url), "utf8");
      return launch({
        runtimeSource,
        catalogue,
        fresh: options.fresh,
        built: options.built,
        storeFile: options.storeFile && Option.getOrUndefined(options.storeFile),
      });
    }),
    (session) => Effect.promise(() => session.close()),
  );
}

const dev = Command.make(
  "dev",
  {
    owner,
    resetPassword: Flag.String("reset-password").pipe(
      Flag.optional,
      Flag.withDescription("Save a private reset link for this local Studio member's email"),
    ),
    storeFile: Flag.String("seed-store").pipe(
      Flag.optional,
      Flag.withDescription("Load a sample catalogue into a disposable --fresh site"),
    ),
    fresh: Flag.Boolean("fresh").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Start with empty local storage and remove it on exit"),
    ),
    built: Flag.Boolean("built").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Serve the compiled site instead of starting the development server"),
    ),
  },
  (options) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { site, staff, headerFile, buildId, runId, modules } = yield* localSite(options);
        const access = yield* Effect.tryPromise(() =>
          studioAccess(staff, headerFile, options.owner, options.resetPassword),
        );
        yield* Console.log(`Site   ${site}\nStudio ${access.studio}\nStaff  ${staff}`);
        const [endpoint, description] = modules.includes("forms")
          ? (["/submissions", "the inbox"] as const)
          : modules.includes("content")
            ? (["/content", "the collection definitions"] as const)
            : modules.includes("media")
              ? (["/media", "the media library"] as const)
              : (["/modules", "enabled modules"] as const);
        yield* Console.log(
          `Use curl --header "@${headerFile}" "${new URL(endpoint, staff).href}" to read ${description}.`,
        );
        if (modules.includes("auth"))
          yield* Console.log(
            `Read simulated visitor sign-in codes with curl --header "@${headerFile}" "${new URL("/test-auth-inbox", staff).href}".`,
          );
        if (access.inviteFile)
          yield* Console.log(`Open the private invitation in ${access.inviteFile}`);
        if (access.resetFile)
          yield* Console.log(`Open the private password reset link in ${access.resetFile}`);
        yield* Console.log(JSON.stringify({ site, staff, headerFile, runId, buildId, ...access }));
        return yield* Effect.never;
      }),
    ),
).pipe(Command.withDescription("Run the site and its Pakshi Runtime locally"));

const check = Command.make("check", {}, () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* Effect.try(() => {
        // TanStack generates the route tree during the build.
        execFileSync("pnpm", ["run", "build"], { stdio: "inherit" });
        execFileSync("pnpm", ["exec", "tsc", "--noEmit"], { stdio: "inherit" });
        execFileSync("pnpm", ["run", "--if-present", "test"], { stdio: "inherit" });
      });
      const { buildId, checkStaffActions } = yield* localSite({ fresh: true, built: true });
      yield* Effect.tryPromise(checkStaffActions);
      yield* Console.log(`Verified site and staff API for build ${buildId}.`);
    }),
  ),
).pipe(Command.withDescription("Build, typecheck and test the site with a disposable Runtime"));

const docs = Command.make("docs", {}, () =>
  Effect.gen(function* () {
    const { config, runtime } = yield* Effect.tryPromise(() => loadSiteConfig());
    yield* Console.log(
      `Pakshi ${version} · Read AGENTS.md for local development and staff access.`,
    );
    for (const [name, module] of Object.entries(config.modules)) {
      const operation = `site[${JSON.stringify(name)}]`;
      if (module.id === "extension") {
        yield* Console.log(`${operation} · ${module.name}@${module.version}`);
        continue;
      }
      if (module.id === "auth") {
        yield* Console.log(authGuide(operation));
        continue;
      }
      if (module.id === "payments") {
        const offers = Object.entries(module.offers).map(([offer, { fulfilment }]) => {
          const role =
            fulfilment.kind === "access"
              ? ", recipient: user"
              : fulfilment.kind === "pass"
                ? ", subscriber: user"
                : "";
          return `  await ${operation}.start({ offer: ${JSON.stringify(offer)}, idempotencyKey${role} })`;
        });
        yield* Console.log(
          [
            "Checkout",
            ...offers,
            ...(runtime.commerce
              ? [
                  `  const plan = await ${operation}.prepare({ cartId })`,
                  `  After the buyer accepts a ready quote, call ${operation}.confirm({ quoteId: plan.quote.id }).`,
                ]
              : []),
            "  Use the current signed-in visitor for personal access. Send the guest credential for guest orders.",
            "  Keep the purchase key across retries. Only ready includes a payment action.",
            `  On return to ${module.returnPath}, check await ${operation}.status(checkoutId).`,
            "  Only a verified paid checkout with fulfilled delivery completes the purchase.",
          ].join("\n"),
        );
        continue;
      }
      if (module.id === "commerce") {
        yield* Console.log(`Store
  const catalogue = await ${operation}.catalogue({ market, currency })
  const cart = await ${operation}.cart({ cartId })
  Use ${operation}.saveCart with all lines, the last revision and a fresh key for each edit.`);
        continue;
      }
      if (module.id === "orders") {
        yield* Console.log(`Orders
  const order = await ${operation}.byCheckout({ checkoutId })
  Handle private links on ${module.path} with ${operation}.get({ orderId, token }).
  Clear the fragment after reading the order and token. Keep them out of logs.`);
        continue;
      }
      if (module.id === "access") {
        yield* Console.log(`Access
  Check await ${operation}.has(resource) before returning private files.
  Use ${operation}.hasMany(resources) for a list. Disable shared caching.
  When a signed-in listener asks for help, call await ${operation}.reportProblem({ resource, checkoutId }).
  Omit checkoutId if unknown. Give the listener the reference when status is "reported".
  An authorised operator can look up the reference with pakshi inspect.`);
        continue;
      }
      if (module.id === "subscriptions") {
        yield* Console.log(`Memberships
  const passes = await ${operation}.list()
  Each renewal needs a new payment. Pass the original agreementId when renewing.
  To stop renewals, use ${operation}.cancelAtPeriodEnd(agreementId).`);
        continue;
      }
      if (module.id === "media") {
        yield* Console.log(
          [
            "Media",
            `  const images = await ${operation}.getMany(ids)`,
            `  const response = await ${operation}.read(id, "small")`,
            "  Public reads require a published reference. Originals stay private.",
          ].join("\n"),
        );
        continue;
      }
      if (module.id === "data") {
        for (const [id, collection] of Object.entries(module.collections)) {
          const client = `${operation}[${JSON.stringify(id)}]`;
          yield* Console.log(
            [
              `Private records · ${collection.label}`,
              `  const page = await ${client}.list()`,
              `  const result = await ${client}.create({ key, values })`,
              `  Visitor fields: ${JSON.stringify(collection.fields)}`,
              `  Staff action fields: ${JSON.stringify(collection.managed)}`,
            ].join("\n"),
          );
        }
        yield* Console.log(staffGuide);
        continue;
      }
      if (module.id === "content") {
        yield* Console.log(
          `Content · ${module.locales.join(", ")} (default ${module.defaultLocale})`,
        );
        for (const [id, collection] of Object.entries(module.collections)) {
          const client = `${operation}[${JSON.stringify(id)}]`;
          yield* Console.log(
            [
              `  const page = await ${client}.list({ locale: ${JSON.stringify(module.defaultLocale)} })`,
              `  const entry = await ${client}.get(id)`,
              `  Fields: ${Object.keys(collection.fields).join(", ")}`,
              "  Public reads only return published entries. Use Studio to edit and publish drafts.",
            ].join("\n"),
          );
        }
        continue;
      }
      for (const [form, definition] of Object.entries(module.definitions)) {
        const id = JSON.stringify(form);
        yield* Console.log(
          [
            `Forms · ${form}`,
            `  const form = await ${operation}.get(${id})`,
            `  await ${operation}.submit(${id}, { revision, idempotencyKey, answers${definition.locales ? ", locale" : ""} })`,
            `  Required answers: ${JSON.stringify(definition.required)}`,
            `  Supported controls: ${definition.controls.join(", ")}`,
            ...(definition.locales ? [`  Languages: ${definition.locales.join(", ")}`] : []),
            ...(definition.features?.length
              ? [`  Features: ${definition.features.join(", ")}`]
              : []),
            "  Use projectForm(form.questions, answers, locale) to show steps and omit hidden answers.",
            "  Use the displayed revision. Retry a lost reply with the original guest cookie, key and answers.",
            "  Handle accepted, changed, invalid, conflict and forbidden. Only accepted includes a receipt.",
          ].join("\n"),
        );
      }
    }
    if (!runtime.auth) yield* Console.log(addAuthGuide());
    if (!runtime.data) yield* Console.log(addRecordsGuide);
    yield* Console.log(jobsGuide);
    yield* Console.log(deploymentGuide);
  }),
).pipe(Command.withDescription("Show this site's SDK, setup and deployment guides"));

Command.make("pakshi").pipe(
  Command.withSubcommands([
    dev,
    check,
    docs,
    login,
    auth,
    projects,
    organizations,
    build,
    deploy,
    publish,
    upgrade,
    backfill,
    rollback,
    reconcile,
    resetPassword,
    domain,
    inspect,
    backup,
    restore,
  ]),
  Command.run({ version }),
  Effect.catchTag("UnknownError", ({ cause }) =>
    Effect.gen(function* () {
      yield* Console.error(cause instanceof Error ? cause.message : String(cause));
      process.exitCode = 1;
    }),
  ),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
