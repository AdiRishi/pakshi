import { createServer, type IncomingMessage } from "node:http";
import { buffer, text } from "node:stream/consumers";

import { accountId } from "@repo/testing/cloudflare";
import { doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { openCloud } from "../src/index.ts";
import { fakeCloud } from "./fake-cloud.ts";
import { installation } from "./installation.ts";
import { buildOf, runtimeOf } from "./project.ts";

/** What `passOn` has to pass on, so that nothing reaches the internet. */
const outside = [
  "cloudflare.com",
  "r2.cloudflarestorage.com",
  "artifacts.cloudflare.net",
  "cloudflare-dns.com",
  // Where D1 puts what it exports.
  "exports.example",
  installation.sitesDomain,
  installation.studioDomain,
];

const outsidePath = "/outside";
const Outside = Schema.fromJsonString(
  Schema.Struct({
    /** TXT records that somebody sets. */
    records: Schema.optionalKey(
      Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
    ),
    /** What Cloudflare finds out about all customers' hostnames. */
    hostnames: Schema.optionalKey(Schema.String),
    /** What stays at payment companies when any project goes. */
    webhooks: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({ provider: Schema.String, account: Schema.String, url: Schema.String }),
      ),
    ),
    /** A time from which D1 still knows the records of all projects. They have changed since then. */
    history: Schema.optionalKey(Schema.DateFromString),
  }),
);

/**
 * An installation with a Runtime, for code in another process, such as a Worker or the `pakshi`
 * command. `passOn` sends their requests here.
 */
export async function serveFakeCloud() {
  const account = fakeCloud();
  const keys = { account: accountId, token: account.token, masterSecret: "master" };
  const bucketKeys = { id: "key", secret: "secret" };
  const runtime = runtimeOf("first");
  await openCloud({ installation, ...keys, bucketKeys, fetch: account.fetch }).publishRuntime(
    runtime,
  );

  const answer = async (request: IncomingMessage) => {
    const { "pakshi-try-url": url, host: _, ...headers } = request.headersDistinct;
    const { method = "GET" } = request;
    const body = new Uint8Array(await buffer(request));
    return account.fetch(url?.[0] ?? "", {
      method,
      headers: Object.entries(headers).flatMap(([name, values = []]) =>
        values.map((value): [string, string] => [name, value]),
      ),
      ...(method !== "GET" && method !== "HEAD" && { body }),
    });
  };
  /** What happens outside of Pakshi Cloud: at a DNS provider, and at a payment company. */
  const happen = async (request: IncomingMessage) => {
    const {
      records = [],
      hostnames,
      webhooks,
      history,
    } = await Schema.decodePromise(Outside)(await text(request));
    for (const { name, value } of records) account.texts.set(name, value);
    if (hostnames) for (const found of account.hostnames.values()) found.status = hostnames;
    if (webhooks) for (const database of account.databases.values()) database.webhooks = webhooks;
    if (history)
      for (const { sql, past, releases } of account.databases.values()) {
        const [definition] = releases;
        if (!definition || past.length) continue;
        fillShop(sql, account.files, 5, definition);
        past.push({ at: history.getTime(), content: sql.serialize() });
        doBusiness(sql, 1);
      }
    return new Response(null, { status: 204 });
  };
  const server = createServer((request, response) => {
    (request.url === outsidePath ? happen(request) : answer(request)).then(
      async (found) => {
        response.writeHead(found.status, [...found.headers].flat());
        response.end(Buffer.from(await found.arrayBuffer()));
      },
      (error: Error) => response.destroy(error),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || Predicate.isString(address)) throw new Error("It has no port.");
  return {
    account,
    address: `http://127.0.0.1:${address.port}/`,
    domains: outside,
    /** The version of the Runtime that is there from the start. */
    runtime: runtime.version,
    /** The secrets of the Cloud site. */
    secrets: {
      INSTALLATION: JSON.stringify(installation),
      CLOUDFLARE_ACCOUNT: keys.account,
      CLOUDFLARE_TOKEN: keys.token,
      MASTER_SECRET: keys.masterSecret,
      BUILDS_KEY_ID: bucketKeys.id,
      BUILDS_KEY_SECRET: bucketKeys.secret,
    },
    stop: () => {
      server.close();
      account.stop();
    },
  };
}

/** What the `pakshi` command has of a build whose home page says `page`, as text for another process. */
export function packedBuild(page: string, change?: Parameters<typeof buildOf>[1]) {
  const { manifest, files } = buildOf(page, change);
  return {
    manifest: JSON.stringify(manifest),
    files: Object.fromEntries(
      [...files].map(([hash, bytes]) => [hash, Buffer.from(bytes).toString("base64")]),
    ),
  };
}
