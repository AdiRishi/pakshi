#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { launch } from "@repo/local-dev";
import { Command, Flag } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { version } from "../package.json";
import { auth, login, organizations, projects } from "./cloud.js";
import { docs } from "./docs.js";
import { domain } from "./domain.js";
import { backup, inspect, pull, resetPassword, restore } from "./recovery.js";
import { build, catalogue, deploy, destroy, publish, rollback } from "./release.js";
import { status } from "./status.js";
import { owner, studioAccess } from "./studio.js";

function localSite(options: {
  readonly fresh: boolean;
  readonly built: boolean;
  readonly needsSettings: boolean;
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
        needsSettings: options.needsSettings,
        storeFile: options.storeFile && Option.getOrUndefined(options.storeFile),
      });
    }),
    (session) => Effect.promise(() => session.close()),
  );
}

/** Stops the site if the process that started it for a test ends first. */
function stopWithParent() {
  process.once("disconnect", () => process.kill(process.pid, "SIGINT"));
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
        yield* Effect.sync(stopWithParent);
        const { site, staff, headerFile, buildId, runId, modules } = yield* localSite({
          ...options,
          needsSettings: true,
        });
        const access = yield* Effect.tryPromise(() =>
          studioAccess(staff, headerFile, options.owner, options.resetPassword),
        );
        yield* Console.log(`Site   ${site}\nStudio ${access.studio}\nStaff  ${staff}`);
        yield* Console.log(
          `Use curl --header "@${headerFile}" "${new URL("/modules", staff).href}" to read enabled modules.`,
        );
        const post = (path: string, input: string) =>
          `curl --header "@${headerFile}" --json '${input}' "${new URL(path, staff).href}"`;
        if (modules.includes("content"))
          yield* Console.log(`Read the collections with ${post("/api/content/config", "null")}.`);
        if (modules.includes("media"))
          yield* Console.log(`Read the image library with ${post("/api/media/list", "{}")}.`);
        if (modules.includes("forms"))
          yield* Console.log(`Read the inbox with ${post("/api/forms/inbox", "{}")}.`);
        if (modules.includes("email"))
          yield* Console.log(
            `Read simulated email and sign-in codes with ${post("/api/email/testInbox", "null")}.`,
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
      const { buildId, checkSiteCalls } = yield* localSite({
        fresh: true,
        built: true,
        needsSettings: false,
      });
      yield* Effect.tryPromise(checkSiteCalls);
      yield* Console.log(`Verified site and staff API for build ${buildId}.`);
    }),
  ),
).pipe(Command.withDescription("Build, typecheck and test the site with a disposable Runtime"));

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
    rollback,
    destroy,
    pull,
    resetPassword,
    domain,
    status,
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
