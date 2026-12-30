import { type RuntimeBuild, runtimeCompatibility } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Asset = Schema.Struct({ path: Schema.String, hash: Schema.String, size: Schema.Int });

/** What each deployment has to know. */
export const About = Schema.Struct({
  enforcesStaffScope: Schema.optionalKey(Schema.Boolean),
  accepts: Schema.Struct({ oldest: Schema.Int, newest: Schema.Int }),
  compatibility: Schema.Struct({ date: Schema.String, flags: Schema.Array(Schema.String) }),
  studio: Schema.Array(Asset),
});
/**
 * The code and Studio. They are one object, because each deployment of a Runtime reads all of it,
 * and Studio alone has almost two hundred files.
 */
export const Files = Schema.Struct({
  /** The one file that is this version of the Runtime. */
  code: Schema.Uint8ArrayFromBase64,
  studio: Schema.Array(Schema.Struct({ ...Asset.fields, bytes: Schema.Uint8ArrayFromBase64 })),
});

/** The two files that are kept of a version. */
export const packRuntime = Effect.fnUntraced(function* ({
  accepts,
  code,
  studio,
  enforcesStaffScope,
}: RuntimeBuild) {
  const compatibility = runtimeCompatibility;
  return yield* Effect.orDie(
    Effect.all({
      about: Schema.encodeEffect(Schema.fromJsonString(About))({
        accepts,
        compatibility,
        studio,
        enforcesStaffScope,
      }),
      files: Schema.encodeEffect(Schema.fromJsonString(Files))({
        code: new Uint8Array(code),
        studio,
      }),
    }),
  );
});
