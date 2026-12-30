import { createAssetUpload, createAssetUploadSession } from "@distilled.cloud/cloudflare/workers";
import { createDispatchNamespaceScriptAssetUploadSession } from "@distilled.cloud/cloudflare/workers-for-platforms";
import * as Effect from "effect/Effect";
import * as Mime from "effect/http/Mime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call } from "./client.ts";

const permission = "Workers Scripts: Edit";

/** A file for the browser, by the hash that Cloudflare keeps it under. */
export interface Asset {
  readonly path: string;
  readonly hash: string;
  readonly size: number;
}
/** A file that Cloudflare may not have. It is only read if Cloudflare asks for it. */
export interface NewAsset<E, R> extends Asset {
  readonly read: Effect.Effect<Uint8Array, E, R>;
}

const Session = Schema.Struct({
  jwt: Schema.Redacted(Schema.String),
  buckets: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
});
const Uploaded = Schema.Struct({ jwt: Schema.optionalKey(Schema.Redacted(Schema.String)) });

/** Whose files they are. */
export interface AssetsOwner {
  readonly name: string;
  readonly namespace?: string;
}

/** On Pakshi Cloud this runs in a Worker, which has 128 MB of memory. */
const bytesAtOnce = 10_000_000;
const requestsAtOnce = 2;

/** Cloudflare's groups can have almost 50 MB, and it also takes one in several requests. */
function splitGroup<File extends Asset>(files: readonly File[]) {
  const requests: File[][] = [];
  let bytes = Infinity;
  for (const file of files) {
    bytes += file.size;
    if (bytes > bytesAtOnce) {
      requests.push([]);
      bytes = file.size;
    }
    requests.at(-1)?.push(file);
  }
  return requests;
}

/**
 * Gives Cloudflare the files of a version. It only asks for those that it doesn't have. `earlier`
 * are files of an earlier version, and those that Cloudflare no longer has are left out.
 */
export const uploadAssets = Effect.fn("uploadAssets")(function* <E = never, R = never>(
  { name: worker, namespace }: AssetsOwner,
  files: readonly NewAsset<E, R>[],
  earlier: readonly Asset[] = [],
) {
  const { id } = yield* Account;
  const known = new Map(files.map((file) => [file.hash, file]));
  const open = (assets: readonly Asset[]) => {
    const upload = {
      accountId: id,
      scriptName: worker,
      manifest: Object.fromEntries(assets.map(({ path, hash, size }) => [path, { hash, size }])),
    };
    return call({
      doing: `take the files of ${worker}`,
      permission,
      operation:
        namespace === undefined
          ? createAssetUploadSession(upload)
          : createDispatchNamespaceScriptAssetUploadSession({
              ...upload,
              dispatchNamespace: namespace,
            }),
      answer: Session,
    });
  };

  let kept = earlier;
  let session = yield* open([...files, ...kept]);
  const forgotten = new Set(session.buckets?.flat().filter((hash) => !known.has(hash)));
  if (forgotten.size) {
    kept = earlier.filter(({ hash }) => !forgotten.has(hash));
    session = yield* open([...files, ...kept]);
  }

  const { jwt, buckets = [] } = session;
  const answers = yield* Effect.forEach(
    buckets.flatMap((hashes) => splitGroup(hashes.flatMap((hash) => known.get(hash) ?? []))),
    Effect.fnUntraced(function* (wanted) {
      const parts = yield* Effect.forEach(
        wanted,
        Effect.fnUntraced(function* ({ hash, path, read }) {
          const type = Option.getOrElse(Mime.getType(path), () => "application/octet-stream");
          const text = Buffer.from(yield* read).toString("base64");
          return [hash, new File([text], hash, { type })] as const;
        }),
        { concurrency: 6 },
      );
      return yield* call({
        doing: `take the files of ${worker}`,
        permission,
        operation: createAssetUpload({
          accountId: id,
          base64: true,
          body: Object.fromEntries(parts),
        }),
        token: jwt,
        answer: Uploaded,
      });
    }),
    { concurrency: requestsAtOnce },
  );
  // The answer to the last file has the proof that all are there.
  const proof = answers.find((answer) => answer.jwt !== undefined)?.jwt ?? jwt;
  return { proof, kept };
});
