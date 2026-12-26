import { homedir } from "node:os";
import { join } from "node:path";

import { LoginNeeded } from "@repo/cloud-contract";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

export const cloudAddress = Config.NonEmptyString("PAKSHI_CLOUD").pipe(
  Effect.mapError(
    () =>
      ({
        _tag: "CloudAddressNeeded",
        message:
          "Set PAKSHI_CLOUD to the address of your organization's Pakshi website. You can copy the login command from your account page there.",
      }) as const,
  ),
);

const folder = Config.String("XDG_CONFIG_HOME").pipe(
  Config.withDefault(join(homedir(), ".config")),
  Config.map((base) => join(base, "pakshi")),
);

/** A file outside of every project, which only this person can read. */
const privateFile = <A>(name: string, schema: Schema.Codec<A, unknown>) => {
  const Text = Schema.fromJsonString(schema);
  const path = Effect.map(folder, (base) => join(base, name));
  return {
    /** Fails with `LoginNeeded` if it isn't there. */
    read: Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return yield* Schema.decodeEffect(Text)(yield* fs.readFileString(yield* path));
    }).pipe(Effect.mapError(() => new LoginNeeded())),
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
  Schema.Struct({ site: Schema.String, token: Schema.RedactedFromValue(Schema.String) }),
);

/** From the link of `pakshi login` until somebody types the code that the page shows. */
export const requestFile = privateFile(
  "login-request.json",
  Schema.Struct({ site: Schema.String, secret: Schema.String }),
);
