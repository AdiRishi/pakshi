import {
  FileError,
  ImageError,
  InvalidRelease,
  type Environment,
  type Files,
  type Images,
  type Limiter,
  type Secrets,
} from "@pakshi/runtime";
import { settingPrefix } from "@repo/protocol";
import { untilt, withoutMetadata } from "@repo/static-image";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

function attempt<A>(run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch: (error) =>
      new FileError({ message: error instanceof Error ? error.message : "The bucket failed." }),
  });
}

export type Bucket = Pick<
  R2Bucket,
  "put" | "get" | "delete" | "createMultipartUpload" | "resumeMultipartUpload"
>;

export function moduleFiles(bucket: Bucket, module: string): Files["Service"] {
  const path = (key: string) => `${module}/${key}`;
  return {
    put: (key, body) => Effect.asVoid(attempt(() => bucket.put(path(key), body))),
    get: (key, range) => attempt(() => bucket.get(path(key), range && { range })),
    delete: (keys) => attempt(() => bucket.delete(keys.map(path))),
    multipart: {
      start: (key) => attempt(async () => (await bucket.createMultipartUpload(path(key))).uploadId),
      put: (key, upload, part, body) =>
        attempt(async () => {
          const { etag } = await bucket
            .resumeMultipartUpload(path(key), upload)
            .uploadPart(part, body);
          return etag;
        }),
      finish: (key, upload, tags) =>
        Effect.asVoid(
          attempt(() =>
            bucket
              .resumeMultipartUpload(path(key), upload)
              .complete(tags.map((etag, index) => ({ partNumber: index + 1, etag }))),
          ),
        ),
      cancel: (key, upload) =>
        attempt(() => bucket.resumeMultipartUpload(path(key), upload).abort()),
    },
  };
}

/** Cloudflare's codes for a used-up plan, and for an image in a format it cannot read. */
const overQuota = 9422;
const unreadable = [9520, 9523];
/** A damaged PNG gets 9516, which Cloudflare also uses for its own faults. */
const damaged = /error during decoding/u;

export function images(binding: Pick<ImagesBinding, "input">): Images["Service"] {
  return {
    resize: (image, { width }) =>
      Effect.tryPromise({
        try: async () => {
          // Cloudflare's documentation does not say whether it turns a photo by itself.
          const { bytes, turn } = untilt(image);
          const copy = await binding
            .input(new Blob([bytes]).stream())
            .transform({ ...turn, width, fit: "scale-down" })
            .output({ format: "image/webp" });
          return withoutMetadata(new Uint8Array(await copy.response().arrayBuffer()));
        },
        catch: (error) => {
          const code = error instanceof Error && "code" in error ? Number(error.code) : 0;
          const message = error instanceof Error ? error.message : "Cloudflare Images failed.";
          const cannotRead = unreadable.includes(code) || damaged.test(message);
          return new ImageError({
            message,
            reason: code === overQuota ? "quota" : cannotRead ? "unreadable" : "failed",
          });
        },
      }),
  };
}

/**
 * One visitor can use every address in an IPv6 /64, so a limit on a single address would not
 * stop them. An IPv4 address keeps its plain form, even when it arrives inside an IPv6 one.
 */
export function visitorNetwork(address: string) {
  // The URL parser writes every form of an IPv6 address in the same way.
  const host = URL.parse(`http://[${address}]`)?.hostname.slice(1, -1);
  if (!host) return address;
  const [start = [], end = []] = host.split("::").map((side) => (side ? side.split(":") : []));
  const zeros = Array<string>(8 - start.length - end.length).fill("0");
  const groups = [...start, ...zeros, ...end];
  if (groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff")
    return groups
      .slice(6)
      .flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255])
      .join(".");
  return groups.slice(0, 4).join(":") + "::/64";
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

const encoder = new TextEncoder();

/** A module asked for a saved setting that only the new Runtime can read. */
export class SavedSetting extends InvalidRelease {}

export function moduleSecrets(
  secrets: Readonly<Record<string, string>>,
  saved: readonly string[],
  environmentSecret: string,
  module: string,
  mode: Environment["Service"]["mode"],
  asked: Set<string>,
): Secrets["Service"] {
  const read = <A>(name: string, value: Schema.Codec<A, string>, expects: string) => {
    const setting = settingPrefix(module) + name;
    asked.add(setting);
    if (mode === "simulated")
      return new InvalidRelease({
        message: `${module} cannot read ${setting}, because a simulated environment has no operator settings. The module must check Environment.mode first.`,
      });
    if (saved.includes(setting))
      return new SavedSetting({
        message: `${module} must read ${setting} in make, because the CLI can't read it back.`,
      });
    return Schema.decodeUnknownEffect(value)(secrets[setting]).pipe(
      // The value is private, so the message must not repeat it.
      Effect.mapError(() => new InvalidRelease({ message: `Set ${setting} to ${expects}.` })),
    );
  };
  return {
    key: (name) =>
      Effect.promise(async () => {
        const secret = encoder.encode(environmentSecret);
        const source = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
        const info = encoder.encode(`${module}:${name}`);
        const derivation = { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info };
        return new Uint8Array(await crypto.subtle.deriveBits(derivation, source, 256)).toHex();
      }),
    get: read,
    find: (name, value, expects) => {
      const setting = settingPrefix(module) + name;
      asked.add(setting);
      const missing =
        mode === "live" && !Object.hasOwn(secrets, setting) && !saved.includes(setting);
      return missing ? Effect.succeed(null) : read(name, value, expects);
    },
  };
}
