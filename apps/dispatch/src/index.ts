import { routeKey, routeSchema } from "@repo/domains";

interface Bindings {
  ROUTES: R2Bucket;
  PRODUCTION: DispatchNamespace;
  PREVIEW: DispatchNamespace;
}

const accessCookie = "__Host-pakshi-access=";
const accessHeader = "X-Pakshi-Access";

function reject(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

async function authorized(token: string, digest: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return crypto.subtle.timingSafeEqual(bytes, Uint8Array.fromHex(digest));
}

async function dispatch(request: Request, env: Bindings) {
  const { hostname, pathname } = new URL(request.url);
  const record = await env.ROUTES.get(routeKey(hostname));
  if (!record) return reject(404);
  const route = routeSchema.parse(await record.json());
  if (route.hostname !== hostname) return reject(503);
  if (route.environment === "preview" && route.expiresAt <= Date.now()) return reject(410);

  const cookies =
    request.headers
      .get("Cookie")
      ?.split(";")
      .map((cookie) => cookie.trim()) ?? [];
  const token =
    request.headers.get(accessHeader) ??
    cookies.find((cookie) => cookie.startsWith(accessCookie))?.slice(accessCookie.length);
  if (!token || !(await authorized(token, route.accessDigest))) return reject(403);
  if (pathname === "/__pakshi/access") {
    if (request.method !== "POST") return reject(405);
    return new Response(null, {
      status: 204,
      headers: {
        "Set-Cookie": `${accessCookie}${token}; Path=/; HttpOnly; Secure; SameSite=Strict`,
        "Cache-Control": "no-store",
      },
    });
  }

  const headers = new Headers(request.headers);
  headers.delete(accessHeader);
  const remaining = cookies.filter((cookie) => !cookie.startsWith(accessCookie)).join("; ");
  if (remaining) headers.set("Cookie", remaining);
  else headers.delete("Cookie");

  const namespace = route.environment === "preview" ? env.PREVIEW : env.PRODUCTION;
  const site = namespace.get(route.site, {}, { limits: { cpuMs: 100, subRequests: 50 } });
  const upstream = await site.fetch(new Request(request, { headers }));
  const response = new Response(upstream.body, upstream);
  response.headers.set("X-Pakshi-Build", route.buildId);
  response.headers.set("X-Pakshi-Deployment", String(route.deployment));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export default {
  async fetch(request: Request, env) {
    try {
      return await dispatch(request, env);
    } catch {
      return reject(503);
    }
  },
} satisfies ExportedHandler<Bindings>;
