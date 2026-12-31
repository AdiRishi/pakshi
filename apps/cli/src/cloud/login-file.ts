import { homedir } from "node:os";
import { join } from "node:path";

import { LoginNeeded, ProjectGrant, Refused } from "@repo/cloud-contract";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const ConsoleOrigin = Schema.String.check(
  Schema.makeFilter((address) => {
    const url = URL.parse(address);
    return (
      (url?.origin === address &&
        (url.protocol === "https:" ||
          (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)))) ||
      "Use the HTTPS origin of your Pakshi Cloud console without a path, such as https://console.example"
    );
  }),
);

const environment = Config.option(Config.schema(ConsoleOrigin, "PAKSHI_CLOUD")).pipe(
  Effect.map(Option.getOrUndefined),
  Effect.mapError(
    () =>
      new Refused({
        reason: "Set PAKSHI_CLOUD to the HTTPS origin of your Pakshi Cloud console without a path.",
      }),
  ),
);

export const consoleAddress = Effect.fnUntraced(function* (
  origin: string | undefined,
  credential: { readonly site: string | undefined } | { readonly deployKey: true },
) {
  const configured = yield* environment;
  const site = "deployKey" in credential ? configured : (credential.site ?? configured ?? origin);
  if (!site)
    return yield* new Refused({
      reason:
        "deployKey" in credential
          ? "Set PAKSHI_CLOUD to the console origin that issued PAKSHI_DEPLOY_KEY."
          : "Set origin in pakshi.json or set PAKSHI_CLOUD to the HTTPS origin of your Pakshi Cloud console.",
    });
  if (origin && site !== origin)
    return yield* new Refused({
      reason: `pakshi.json names ${origin}, but this command would use ${site}. Check the destination and sign in to the matching console.`,
    });
  if (configured && configured !== site)
    return yield* new Refused({
      reason: `PAKSHI_CLOUD names ${configured}, but this command would use ${site}. Check the console address.`,
    });
  return site;
});

const folder = Config.String("XDG_CONFIG_HOME").pipe(
  Config.withDefault(join(homedir(), ".config")),
  Config.map((base) => join(base, "pakshi")),
);

/** A file outside of every project, which only this person can read. */
const privateFile = <A>(name: string, schema: Schema.Codec<A, unknown>) => {
  const Text = Schema.fromJsonString(schema);
  const path = Effect.map(folder, (base) => join(base, name));
  const read = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* Schema.decodeEffect(Text)(yield* fs.readFileString(yield* path));
  });
  return {
    read: read.pipe(Effect.mapError(() => new LoginNeeded())),
    optional: read.pipe(
      Effect.catchIf(
        (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
      Effect.mapError(
        () =>
          new Refused({
            reason: `Pakshi can't read ${name}. Check your login files or run \`npx pakshi logout\` to clear them.`,
          }),
      ),
    ),
    write: Effect.fnUntraced(function* (value: A) {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(yield* folder, { recursive: true, mode: 0o700 });
      // The mode only counts for a new file, so an old one goes first.
      yield* fs.remove(yield* path, { force: true });
      yield* fs.writeFileString(yield* path, yield* Schema.encodeEffect(Text)(value), {
        mode: 0o600,
      });
    }, Effect.orDie),
    remove: Effect.gen(function* () {
      yield* (yield* FileSystem.FileSystem).remove(yield* path, { force: true });
    }).pipe(Effect.orDie),
  };
};

export const loginFile = privateFile(
  "login.json",
  Schema.Struct({
    site: ConsoleOrigin,
    token: Schema.RedactedFromValue(Schema.String),
    grant: Schema.optionalKey(ProjectGrant),
  }),
);

/** From the link of `pakshi login` until somebody types the code that the page shows. */
export const requestFile = privateFile(
  "login-request.json",
  Schema.Struct({
    site: ConsoleOrigin,
    secret: Schema.String,
    project: Schema.optionalKey(Schema.String),
  }),
);
