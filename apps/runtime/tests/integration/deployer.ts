import { newDeployerKey } from "@repo/definition/hosting";
import { env, exports } from "cloudflare:workers";

interface Named {
  readonly headers?: { readonly [name: string]: string };
}

/** Sends what a command sends, with a key that this test wrote into the database. */
export async function openDeployer(origin = "https://runtime") {
  const { key, statements } = await newDeployerKey();
  await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));
  return withKey(key, origin);
}

/** The same with a key that comes from somewhere else. */
export function withKey(key: string, origin = "https://runtime") {
  const send = (
    path: string,
    { headers = {}, ...init }: Omit<RequestInit, "headers"> & Named = {},
  ) =>
    exports.default.fetch(
      new Request(origin + path, {
        ...init,
        headers: { ...headers, Authorization: `Bearer ${key}` },
      }),
    );
  return {
    get: (path: string, headers = {}) => send(path, { headers }),
    post: (path: string, body: string) =>
      send(path, { method: "POST", body, headers: { "Content-Type": "application/json" } }),
    put: (path: string, body: string) => send(path, { method: "PUT", body }),
  };
}
