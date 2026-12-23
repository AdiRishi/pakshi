import { z } from "zod";

import { cloudflareId, type DomainTarget } from "./contract.ts";

export interface CloudflareAuth {
  accountId: string;
  token: string;
}

export const missingBinding = Symbol("Missing Cloudflare binding");

const envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number() })).nullish(),
  result: z.unknown(),
  result_info: z.object({ total_pages: z.number().optional() }).nullish(),
});

const zone = z.object({
  id: cloudflareId,
  account: z.object({ id: cloudflareId }),
  name: z.hostname(),
  status: z.string(),
});

const routes = z.array(z.object({ pattern: z.string().min(1), script: z.string().nullish() }));

function matchesHost(pattern: string, hostname: string) {
  const host = pattern
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/", 1)[0];
  if (!host) throw new Error("Invalid Worker route.");
  return host.startsWith("*") ? hostname.endsWith(host.slice(1)) : hostname === host;
}

export function cloudflare(auth: CloudflareAuth, send: typeof fetch) {
  const accountId = cloudflareId.parse(auth.accountId);
  const workers = `/accounts/${accountId}/workers/domains`;

  async function request(
    path: string,
    options: { method?: "PUT" | "POST" | "DELETE"; body?: object; allowMissing?: boolean } = {},
  ) {
    const response = await send(`https://api.cloudflare.com/client/v4${path}`, {
      method: options.method ?? "GET",
      headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
      ...(options.body && { body: JSON.stringify(options.body) }),
      redirect: "error",
    }).catch(() => {
      throw new Error("Cloudflare did not respond.");
    });
    if (response.status === 204 && options.method === "DELETE") return null;
    const payload = envelope.safeParse(await response.json().catch(() => null));
    if (!response.ok || !payload.success || !payload.data.success) {
      if (
        options.allowMissing &&
        response.status === 404 &&
        payload.success &&
        !payload.data.success
      ) {
        return missingBinding;
      }
      const codes = payload.data?.errors?.map((e) => e.code).join(", ");
      throw new Error(
        `Cloudflare returned HTTP ${response.status}${codes ? ` (codes ${codes})` : ""}.`,
      );
    }
    if ((payload.data.result_info?.total_pages ?? 1) > 1) {
      throw new Error("Cloudflare returned more than one page. Cannot verify domain conflicts.");
    }
    return payload.data.result;
  }

  async function checkZone(target: DomainTarget, detaching = false) {
    const path = `/zones/${target.zoneId}`;
    const current = zone.parse(await request(path));
    if (
      current.id !== target.zoneId ||
      current.account.id !== accountId ||
      current.status !== "active"
    ) {
      throw new Error("Select an active zone in the configured Cloudflare account.");
    }
    const suffix = `.${current.name}`;
    const worker = target.kind === "worker";
    if (
      worker
        ? !target.hostname.endsWith(suffix)
        : !target.cname.endsWith(suffix) ||
          target.hostname.endsWith(suffix) ||
          target.hostname === current.name
    ) {
      throw new Error("The hostname does not match the selected Cloudflare zone.");
    }
    if (worker && detaching) return current.name;
    const bindings = routes.parse(await request(`${path}/workers/routes`));
    const matching = bindings.filter((r) => matchesHost(r.pattern, target.hostname));
    if (worker && matching.length)
      throw new Error("An existing Worker route matches this hostname.");
    if (
      !worker &&
      (matching.length !== 1 ||
        matching[0]?.pattern !== "*/*" ||
        matching[0].script !== target.service)
    ) {
      throw new Error(
        "The dedicated SaaS zone must route this hostname through the dispatcher's */* route alone.",
      );
    }
    return current.name;
  }

  return { request, workers, checkZone };
}
