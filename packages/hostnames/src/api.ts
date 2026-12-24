import { z } from "zod";

export interface CloudflareAuth {
  accountId: string;
  token: string;
}

const envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number() })).nullish(),
  result: z.unknown(),
  result_info: z.object({ total_pages: z.number().optional() }).nullish(),
});
const zones = z.array(
  z.object({
    id: z.string().regex(/^[0-9a-f]{32}$/u),
    name: z.hostname(),
    status: z.string(),
    name_servers: z.array(z.hostname()).nullish(),
  }),
);

export function cloudflare({ accountId, token }: CloudflareAuth, send: typeof fetch) {
  async function request(
    path: string,
    {
      method = "GET",
      body,
    }: { method?: "GET" | "PUT" | "POST" | "PATCH" | "DELETE"; body?: object } = {},
  ) {
    const response = await send(`https://api.cloudflare.com/client/v4${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
      redirect: "error",
    }).catch(() => {
      throw new Error("Cloudflare did not respond.");
    });
    // Somebody else, or an earlier try, has deleted it already.
    if (method === "DELETE" && (response.status === 204 || response.status === 404)) return null;
    const payload = envelope.safeParse(await response.json().catch(() => null));
    if (!response.ok || !payload.success || !payload.data.success) {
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

  /** The zone in this account that a hostname belongs to. */
  async function findZone(hostname: string) {
    const labels = hostname.split(".");
    while (labels.length > 1) {
      const [found] = zones.parse(
        await request(`/zones?name=${labels.join(".")}&account.id=${accountId}`),
      );
      if (found) return found;
      labels.shift();
    }
    throw new Error(`This Cloudflare account has no zone for ${hostname}.`);
  }

  return { request, findZone };
}
