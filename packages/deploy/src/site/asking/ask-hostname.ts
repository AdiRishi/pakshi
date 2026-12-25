import { resolve4, Resolver } from "node:dns/promises";
import { get } from "node:https";
import { text as readText } from "node:stream/consumers";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** The address of a hostname, from the name servers of its own zone. */
async function findAddress(hostname: string, servers: readonly string[]) {
  const found = await Promise.all(servers.map((server) => resolve4(server)));
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  resolver.setServers(found.flat());
  const [address] = await resolver.resolve4(hostname);
  if (address === undefined) throw new Error(`${hostname} has no address yet.`);
  return address;
}

const askAt = (address: string, hostname: string, path: string) =>
  new Promise<{ readonly status: number; readonly text: string }>((resolve, reject) => {
    const request = get(
      {
        hostname,
        path,
        timeout: 10_000,
        family: 4,
        lookup: (_, _options, found) => found(null, address, 4),
      },
      (response) => {
        readText(response).then(
          (text) => resolve({ status: response.statusCode ?? 0, text }),
          reject,
        );
      },
    );
    request.on("timeout", () => request.destroy(new Error("There was no answer.")));
    request.on("error", reject);
  });

/**
 * Asks a hostname that was only just connected, or gives `null` if nothing answers there yet. It
 * never asks this computer's resolver, which can remember for half an hour that a name has no
 * address, and would then keep the owner from their own site.
 */
export const AskHostname = Context.Reference<
  (
    hostname: string,
    path: string,
    servers: readonly string[],
  ) => Effect.Effect<{ readonly status: number; readonly text: string } | null>
>("@repo/deploy/AskHostname", {
  defaultValue: () => (hostname, path, servers) =>
    Effect.tryPromise(async () => askAt(await findAddress(hostname, servers), hostname, path)).pipe(
      Effect.orElseSucceed(() => null),
    ),
});
