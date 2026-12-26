import { Account, CloudflareError, patient } from "@repo/deploy/shared";
import { AwsClient } from "aws4fetch";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Platform } from "../platform.ts";
import { Bucket } from "./bucket.ts";

// Reaches the bucket from anywhere, with keys. Cloudflare's own API takes 1,200 requests for R2 in five minutes, from
// all projects together, and one build can have 1,000 files. R2's S3 API has no such limit.

/** A pair of keys for R2's S3 API. */
export class BucketKeys extends Context.Service<
  BucketKeys,
  { readonly id: string; readonly secret: Redacted.Redacted }
>()("@repo/cloud-projects/BucketKeys") {}

const openBucket = Effect.gen(function* () {
  const { id: account } = yield* Account;
  const { builds } = yield* Platform;
  const { id, secret } = yield* BucketKeys;
  return {
    address: `https://${account}.r2.cloudflarestorage.com/${builds}/`,
    signer: new AwsClient({
      accessKeyId: id,
      secretAccessKey: Redacted.value(secret),
      service: "s3",
      region: "auto",
    }),
  };
});

interface BucketRequest {
  /** Completes the sentence "Cloudflare didn't ...". */
  readonly doing: string;
  readonly method: "GET" | "PUT" | "DELETE";
  readonly key: string;
  readonly query?: { readonly [name: string]: string };
  readonly headers?: { readonly [name: string]: string };
  readonly body?: Uint8Array;
  /** Statuses that are an answer, and no failure. */
  readonly expected?: readonly number[];
}

/** The part of R2's XML between two tags. Pakshi made all keys, so none has a character to decode. */
const partOf = (xml: string, tag: string) =>
  new RegExp(`<${tag}>([^<]*)</${tag}>`, "u").exec(xml)?.[1];

const ask = Effect.fn("askBucket")(
  function* ({ method, key, query, headers = {}, body, expected = [], doing }: BucketRequest) {
    const { address, signer } = yield* openBucket;
    const url = new URL(address + key);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
    const signed = yield* Effect.promise(() => signer.sign(url.href, { method, headers }));
    const request = HttpClientRequest.make(method)(signed.url).pipe(
      HttpClientRequest.setHeaders(signed.headers),
    );
    const client = patient(yield* HttpClient.HttpClient);
    const response = yield* client.execute(
      body ? HttpClientRequest.bodyUint8Array(request, body) : request,
    );
    const { status } = response;
    const bytes = new Uint8Array(yield* response.arrayBuffer);
    if (status >= 400 && !expected.includes(status))
      return yield* new CloudflareError({
        doing,
        status,
        codes: [],
        detail: partOf(new TextDecoder().decode(bytes), "Message") ?? `HTTP ${status}.`,
      });
    return { status, etag: response.headers["etag"] ?? "", bytes };
  },
  (effect, { doing }) =>
    Effect.mapError(effect, (error) =>
      error._tag === "HttpClientError"
        ? new CloudflareError({ doing, status: 0, codes: [], detail: error.message })
        : error,
    ),
);

const read = Effect.fnUntraced(function* (key: string) {
  const { status, etag, bytes } = yield* ask({
    doing: `read ${key}`,
    method: "GET",
    key,
    expected: [404],
  });
  return status === 404 ? null : { bytes, etag };
});

const write = (key: string, body: Uint8Array) =>
  Effect.asVoid(ask({ doing: `keep ${key}`, method: "PUT", key, body }));

const replace = (key: string, body: Uint8Array, etag: string | null) =>
  Effect.map(
    ask({
      doing: `keep ${key}`,
      method: "PUT",
      key,
      body,
      headers: etag === null ? { "If-None-Match": "*" } : { "If-Match": etag },
      expected: [404, 412],
    }),
    ({ status }) => status === 200,
  );

const remove = (key: string) =>
  Effect.asVoid(ask({ doing: `delete ${key}`, method: "DELETE", key }));

/** What R2 says about all keys that start with `prefix`, as the XML of each page. */
const listPages = Effect.fnUntraced(function* (prefix: string, query: BucketRequest["query"] = {}) {
  const pages: string[] = [];
  let next: string | undefined;
  do {
    const { bytes } = yield* ask({
      doing: `list the files in ${prefix}`,
      method: "GET",
      key: "",
      query: { "list-type": "2", prefix, ...query, ...(next && { "continuation-token": next }) },
    });
    const xml = new TextDecoder().decode(bytes);
    pages.push(xml);
    next = partOf(xml, "NextContinuationToken");
  } while (next);
  return pages;
});

const list = Effect.fnUntraced(function* (prefix: string) {
  const pages = yield* listPages(prefix);
  return pages
    .flatMap((xml) => [...xml.matchAll(/<Contents>(.*?)<\/Contents>/gsu)])
    .map(([, entry = ""]) => ({
      key: (partOf(entry, "Key") ?? "").slice(prefix.length),
      size: Number(partOf(entry, "Size")),
      writtenAt: Date.parse(partOf(entry, "LastModified") ?? ""),
    }));
});

const listFolders = Effect.fnUntraced(function* (folder: string) {
  const pages = yield* listPages(folder, { delimiter: "/" });
  return pages
    .flatMap((xml) => [...xml.matchAll(/<CommonPrefixes>(.*?)<\/CommonPrefixes>/gsu)])
    .map(([, entry = ""]) => (partOf(entry, "Prefix") ?? "").slice(folder.length, -1));
});

export const bucketWithKeysLayer = Layer.effect(
  Bucket,
  Effect.gen(function* () {
    const context = yield* Effect.context<
      Account | BucketKeys | HttpClient.HttpClient | Platform
    >();
    const withKeys = Effect.provideContext(context);
    return Bucket.of({
      read: (key) => withKeys(read(key)),
      write: (key, body) => withKeys(write(key, body)),
      replace: (key, body, etag) => withKeys(replace(key, body, etag)),
      delete: (key) => withKeys(remove(key)),
      list: (prefix) => withKeys(list(prefix)),
      listFolders: (folder) => withKeys(listFolders(folder)),
    });
  }),
);

const minutesToUpload = 60;

/**
 * An address with which a computer without these keys uploads one file. The hash and the size of the
 * content are signed into it.
 */
export const signUpload = Effect.fnUntraced(function* (
  key: string,
  { hash, size }: { readonly hash: string; readonly size: number },
) {
  const { address, signer } = yield* openBucket;
  const url = new URL(address + key);
  url.searchParams.set("X-Amz-Expires", String(minutesToUpload * 60));
  const headers = { "x-amz-checksum-sha256": Buffer.from(hash, "hex").toString("base64") };
  const signed = yield* Effect.promise(() =>
    signer.sign(url.href, {
      method: "PUT",
      headers: { ...headers, "content-length": String(size) },
      aws: { signQuery: true, allHeaders: true },
    }),
  );
  return { url: signed.url, headers };
});
