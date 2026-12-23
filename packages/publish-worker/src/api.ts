import * as Schema from "effect/Schema";

export interface CloudflareAuth {
  readonly accountId: string;
  readonly token: string;
}

export class CloudflareError extends Error {
  readonly status: number;
  readonly codes: readonly number[];

  get rejected() {
    return this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 499;
  }

  constructor(status: number, codes: readonly number[]) {
    const detail = codes.length ? ` (codes ${codes.join(", ")})` : "";
    super(status ? `Cloudflare returned HTTP ${status}${detail}.` : "Cloudflare did not respond.");
    this.status = status;
    this.codes = codes;
  }
}

const isResponse = Schema.is(
  Schema.Struct({
    success: Schema.Boolean,
    errors: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.Struct({ code: Schema.Finite })))),
    result: Schema.optionalKey(Schema.Json),
  }),
);

export async function cloudflare(auth: CloudflareAuth, path: string, init: RequestInit = {}) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(auth.accountId)}${path}`;
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${auth.token}`);
    response = await fetch(url, { ...init, headers, redirect: "error" });
  } catch {
    throw new CloudflareError(0, []);
  }
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!isResponse(payload)) throw new CloudflareError(response.status, []);
  if (!response.ok || !payload.success) {
    throw new CloudflareError(response.status, payload.errors?.map((error) => error.code) ?? []);
  }
  return payload.result;
}

export function json(method: "POST" | "PUT", body: Schema.Json) {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export interface WorkerTarget {
  readonly name: string;
  readonly namespace?: string;
}

export function script({ name, namespace }: WorkerTarget) {
  const prefix =
    namespace === undefined ? "" : `/dispatch/namespaces/${encodeURIComponent(namespace)}`;
  return `/workers${prefix}/scripts/${encodeURIComponent(name)}`;
}
