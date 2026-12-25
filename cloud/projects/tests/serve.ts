import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";

import { accountId } from "@repo/deploy/testing";

import { openCloud } from "../src/index.ts";
import { fakeCloud } from "./fake-cloud.ts";
import { installation } from "./installation.ts";
import { buildOf, runtimeOf } from "./project.ts";

/** What `passOn` has to pass on, so that nothing reaches the internet. */
const outside = [
  "cloudflare.com",
  "r2.cloudflarestorage.com",
  "cloudflare-dns.com",
  installation.sitesDomain,
  installation.studioDomain,
];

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

  const server = createServer((request, response) => {
    void (async () => {
      const { "pakshi-try-url": url, host: _, ...headers } = request.headersDistinct;
      const { method = "GET" } = request;
      const body = await buffer(request);
      const answer = await account.fetch(url?.[0] ?? "", {
        method,
        headers: Object.entries(headers).flatMap(([name, values = []]) =>
          values.map((value): [string, string] => [name, value]),
        ),
        ...(method !== "GET" && method !== "HEAD" && { body: new Uint8Array(body) }),
      });
      response.writeHead(answer.status, [...answer.headers].flat());
      response.end(Buffer.from(await answer.arrayBuffer()));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("It has no port.");
  return {
    account,
    address: `http://127.0.0.1:${address.port}/`,
    domains: outside,
    /** The secrets of the Cloud site. */
    secrets: {
      INSTALLATION: JSON.stringify(installation),
      CLOUDFLARE_ACCOUNT: keys.account,
      CLOUDFLARE_TOKEN: keys.token,
      MASTER_SECRET: keys.masterSecret,
      BUILDS_KEY_ID: bucketKeys.id,
      BUILDS_KEY_SECRET: bucketKeys.secret,
      RUNTIME_VERSION: runtime.version,
    },
    stop: () => server.close(),
  };
}

/** What the `pakshi` command has of a build whose home page says `page`, as text for another process. */
export function packedBuild(page: string) {
  const { manifest, files } = buildOf(page);
  return {
    manifest: JSON.stringify(manifest),
    files: Object.fromEntries(
      [...files].map(([hash, bytes]) => [hash, Buffer.from(bytes).toString("base64")]),
    ),
  };
}
