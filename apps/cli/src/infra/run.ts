import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Account, Credentials } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { settings } from "../host/account.ts";
import { Failure, type Request } from "./contract.ts";

export class InstallationError extends Schema.TaggedError<
  InstallationError,
  { readonly brand: unique symbol }
>("@pakshi/cli/InstallationError")("InstallationError", { message: Schema.String }) {}

// The state Worker protocol shipped with @alchemy.run/cloudflare 2.0.0-beta.88.
const protocol = 9;
export const inspectState = Effect.fnUntraced(function* (worker: string) {
  const bindings = yield* settings(worker);
  if (!bindings) return "create" as const;
  const version = Number(bindings.get("ALCHEMY_STATE_STORE_VERSION")?.text);
  if (
    bindings.get("ALCHEMY_STACK_NAME")?.text !== "CloudflareStateStore" ||
    bindings.get("ALCHEMY_STAGE")?.text !== worker ||
    bindings.get("ALCHEMY_CLOUDFLARE_ACCOUNT_ID")?.text !== (yield* Account).id ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    return yield* new InstallationError({
      message: `${worker} is already in use. Pakshi won't change it.`,
    });
  if (version > protocol)
    return yield* new InstallationError({
      message: `${worker} uses a newer state format. Update @pakshi/cli before continuing.`,
    });
  return version < protocol ? ("upgrade" as const) : ("keep" as const);
});

const { PATH, SystemRoot, PAKSHI_BASIN_SINK_TOKEN, PAKSHI_BASIN_READ_TOKEN } = process.env;
export const runStack = Effect.fnUntraced(function* <A>(
  request: Request,
  response: Schema.Codec<A, A>,
) {
  const failed = new InstallationError({
    message: `Pakshi couldn't finish the ${request.stack} changes for ${request.name}. Check access to Workers Scripts and Secrets Store in account ${request.account} and retry.`,
  });
  const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const token = yield* (yield* Credentials).token;
  // The provider reads .env, writes credentials, and logs directly to the terminal.
  const result = yield* Effect.tryPromise({
    try: async (signal) => {
      const installer = fileURLToPath(import.meta.resolve("#infrastructure"));
      await promisify(execFile)(process.execPath, [installer, JSON.stringify(request)], {
        cwd: home,
        signal,
        env: {
          PATH,
          SystemRoot,
          HOME: home,
          ALCHEMY_HOME: home,
          CI: "true",
          CLOUDFLARE_ACCOUNT_ID: request.account,
          CLOUDFLARE_API_TOKEN: Redacted.value(token),
          ...(request.stack === "basin" &&
            ["plan", "install", "apply"].includes(request.action) && {
              PAKSHI_BASIN_SINK_TOKEN,
              PAKSHI_BASIN_READ_TOKEN,
            }),
        },
      });
      return readFile(join(home, "outcome.json"), "utf8");
    },
    catch: () => failed,
  });
  return yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Union([response, Failure])))(
    result,
  ).pipe(Effect.mapError(() => failed));
}, Effect.scoped);
