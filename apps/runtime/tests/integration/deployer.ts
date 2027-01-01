import { AboutRuntime } from "@repo/definition/deployment-api";
import { type DeployerPurpose, newDeployerKey } from "@repo/definition/hosting";
import { env, exports } from "cloudflare:workers";
import * as Schema from "effect/Schema";

export async function backupInfo() {
  const { get } = await openDeployer();
  return Schema.decodeUnknownSync(AboutRuntime)(await (await get("/deploy/backup")).json());
}

/** Applies the same-site restore rules to the current database. */
export async function applyRestoreRules() {
  const { rules } = await backupInfo();
  const { post } = await openDeployer();
  const batch = [
    ...rules.without.map((table) => ({ sql: `DELETE FROM "${table}"` })),
    {
      sql: "INSERT INTO pakshi_restores VALUES (?, ?, ?)",
      params: ["choir", Date.now(), Date.now()],
    },
    ...rules.afterwards.map((sql) => ({ sql })),
  ];
  const response = await post("/deploy/database", JSON.stringify({ batch }));
  if (!response.ok) throw new Error(await response.text());
}

interface Named {
  readonly headers?: { readonly [name: string]: string };
}

/** Sends what a command sends, with a key whose file this test put into the bucket. */
export async function openDeployer(
  origin = "https://runtime",
  purpose: DeployerPurpose = "everything",
) {
  const { key, file } = await newDeployerKey(Date.now(), purpose);
  await (env.DEPLOYERS ?? env.FILES).put(file, "");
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
    post: (path: string, body: string, headers = {}) =>
      send(path, {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json", ...headers },
      }),
    put: (path: string, body: string) => send(path, { method: "PUT", body }),
  };
}
