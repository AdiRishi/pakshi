import * as Effect from "effect/Effect";
import * as Mime from "effect/http/Mime";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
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
export interface AssetWithBytes extends Asset {
  readonly bytes: Uint8Array;
}

const Session = Schema.Struct({
  jwt: Schema.String,
  buckets: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
});
const Uploaded = Schema.Struct({ jwt: Schema.optionalKey(Schema.String) });

/**
 * Gives Cloudflare the files of a version. It only asks for those that it doesn't have. `earlier`
 * are files of an earlier version, and those that Cloudflare no longer has are left out.
 */
export const uploadAssets = Effect.fn("uploadAssets")(function* (
  worker: string,
  files: readonly AssetWithBytes[],
  earlier: readonly Asset[],
) {
  const { id } = yield* Account;
  const known = new Map(files.map((file) => [file.hash, file]));
  const open = (assets: readonly Asset[]) =>
    call({
      doing: `take the files of ${worker}`,
      permission,
      method: "POST",
      path: `/accounts/${id}/workers/scripts/${worker}/assets-upload-session`,
      body: {
        manifest: Object.fromEntries(assets.map(({ path, hash, size }) => [path, { hash, size }])),
      },
      answer: Session,
    });

  let kept = earlier;
  let session = yield* open([...files, ...kept]);
  const forgotten = new Set(session.buckets?.flat().filter((hash) => !known.has(hash)));
  if (forgotten.size) {
    kept = earlier.filter(({ hash }) => !forgotten.has(hash));
    session = yield* open([...files, ...kept]);
  }

  const { jwt, buckets = [] } = session;
  const token = Redacted.make(jwt);
  const answers = yield* Effect.forEach(
    buckets,
    (hashes) => {
      const form = new FormData();
      for (const { hash, path, bytes } of hashes.flatMap((hash) => known.get(hash) ?? [])) {
        const type = Option.getOrElse(Mime.getType(path), () => "application/octet-stream");
        const text = Buffer.from(bytes).toString("base64");
        form.append(hash, new File([text], hash, { type }));
      }
      return call({
        doing: `take the files of ${worker}`,
        permission,
        method: "POST",
        path: `/accounts/${id}/workers/assets/upload`,
        query: { base64: "true" },
        body: form,
        token,
        answer: Uploaded,
      });
    },
    { concurrency: 4 },
  );
  // The answer to the last file has the proof that all are there.
  const proof = answers.find((answer) => answer.jwt !== undefined)?.jwt ?? jwt;
  return { proof: Redacted.make(proof), kept };
});
