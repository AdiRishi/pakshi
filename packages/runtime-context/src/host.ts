import { FileError, InvalidRelease, type Files, type Limiter, type Secrets } from "@pakshi/runtime";
import { settingPrefix } from "@repo/protocol";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

function attempt<A>(run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch: (error) =>
      new FileError({ message: error instanceof Error ? error.message : "The bucket failed." }),
  });
}

export type Bucket = Pick<R2Bucket, "put" | "get" | "delete">;

export function moduleFiles(bucket: Bucket, module: string): Files["Service"] {
  const path = (key: string) => `${module}/${key}`;
  return {
    put: (key, body) => Effect.asVoid(attempt(() => bucket.put(path(key), body))),
    get: (key) => attempt(() => bucket.get(path(key))),
    delete: (keys) => attempt(() => bucket.delete(keys.map(path))),
  };
}

/** Workers that share a namespace share its counts, so the key names the environment. */
export function moduleLimiter(
  limiter: RateLimit,
  environment: string,
  module: string,
): Limiter["Service"] {
  return {
    allow: (key) =>
      Effect.promise(
        async () => (await limiter.limit({ key: `${environment}:${module}:${key}` })).success,
      ),
  };
}

export function moduleSecrets(
  secrets: Readonly<Record<string, string>>,
  module: string,
): Secrets["Service"] {
  return {
    get: (name, value, expects) => {
      const setting = settingPrefix(module) + name;
      return Schema.decodeUnknownEffect(value)(secrets[setting]).pipe(
        // The value is private, so the message must not repeat it.
        Effect.mapError(() => new InvalidRelease({ message: `Set ${setting} to ${expects}.` })),
      );
    },
  };
}
