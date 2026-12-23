import {
  matchesDomain,
  previewKey,
  readDomain,
  routeKey,
  routeSchema,
  type DomainClaim,
  type Route,
} from "@repo/domains";

interface Bindings {
  ROUTES: R2Bucket;
  DRAFT_PREVIEWS: R2Bucket;
  PRODUCTION: DispatchNamespace;
  PREVIEW: DispatchNamespace;
}

const accessCookie = "__Host-pakshi-access";
const accessHeader = "X-Pakshi-Access";

function reject(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

async function authorized(token: string, digest: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return crypto.subtle.timingSafeEqual(bytes, Uint8Array.fromHex(digest));
}

async function previewRequest(request: Request, route: Route, bucket: R2Bucket) {
  if (request.method !== "POST") return reject(405);
  const contentType = request.headers.get("Content-Type")?.split(";")[0]?.trim();
  if (contentType !== "application/x-www-form-urlencoded") return reject(415);
  if (!request.body) return reject(400);
  const bytes = new Uint8Array(1024);
  let length = 0;
  for await (const chunk of request.body) {
    if (length + chunk.byteLength > bytes.byteLength) return reject(413);
    bytes.set(chunk, length);
    length += chunk.byteLength;
  }
  const form = new URLSearchParams(new TextDecoder().decode(bytes.subarray(0, length)));
  const token = form.get("token");
  if (form.size !== 1 || !token) return reject(400);

  const key = previewKey(route, token);
  const ticket = await bucket.get(key);
  if (!ticket) return reject(403);
  if (!(Number(await ticket.text()) > Date.now())) return reject(410);
  // A separate claim avoids a second write to the same R2 key within one second.
  const claimed = await bucket.put(key + "/claimed", "", {
    onlyIf: new Headers({ "If-None-Match": "*" }),
  });
  if (!claimed) return reject(403);
  return new Request("https://" + route.hostname + "/__pakshi/preview", {
    method: "POST",
    body: form,
    redirect: "manual",
  });
}

function sitePrefix(generation: string) {
  return `__Host-pakshi-site-${generation}-`;
}

// A browser keeps cookies across domain moves. Only restore names issued for this assignment.
function scopeCookies(headers: Headers, generation: string) {
  const cookies = headers.getSetCookie();
  headers.delete("Set-Cookie");
  for (const cookie of cookies) {
    headers.append("Set-Cookie", sitePrefix(generation) + cookie);
  }
}

async function visitorRequest(request: Request, route: Route, generation?: string) {
  const credential = generation ? `${accessCookie}-${generation}=` : accessCookie + "=";
  const cookies =
    request.headers
      .get("Cookie")
      ?.split(";")
      .map((cookie) => cookie.trim()) ?? [];
  const token =
    request.headers.get(accessHeader) ??
    cookies.find((cookie) => cookie.startsWith(credential))?.slice(credential.length);
  if (!token || !(await authorized(token, route.accessDigest))) return reject(403);
  if (new URL(request.url).pathname === "/__pakshi/access") {
    if (request.method !== "POST") return reject(405);
    return new Response(null, {
      status: 204,
      headers: {
        "Set-Cookie": `${credential}${token}; Path=/; HttpOnly; Secure; SameSite=Strict`,
        "Cache-Control": "no-store",
      },
    });
  }

  const headers = new Headers(request.headers);
  headers.delete(accessHeader);
  let siteCookies = cookies;
  if (generation) {
    headers.delete("Authorization");
    headers.delete("Proxy-Authorization");
    const prefix = sitePrefix(generation);
    siteCookies = cookies
      .filter((cookie) => cookie.startsWith(prefix))
      .map((cookie) => cookie.slice(prefix.length));
  }
  const remaining = siteCookies.filter((cookie) => !cookie.startsWith(accessCookie)).join("; ");
  if (remaining) headers.set("Cookie", remaining);
  else headers.delete("Cookie");
  return new Request(request, { headers });
}

function redirectAlias(request: Request, hostname: string) {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") return reject(405);
  if (
    url.pathname === "/__pakshi/access" ||
    request.headers.has(accessHeader) ||
    request.headers.has("Authorization") ||
    request.headers.has("Proxy-Authorization") ||
    request.headers.has("Cookie") ||
    url.username ||
    url.password
  ) {
    return reject(403);
  }
  url.protocol = "https:";
  url.hostname = hostname;
  url.port = "";
  return new Response(null, {
    status: 307,
    headers: {
      Location: url.href,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

async function dispatch(request: Request, env: Bindings) {
  const { hostname, pathname } = new URL(request.url);
  const preview = pathname === "/__pakshi/preview";
  let record = await env.ROUTES.get(routeKey(hostname));
  let claim: DomainClaim | null = null;
  if (!record) {
    if (preview || pathname === "/api/ready" || hostname.endsWith(".workers.dev"))
      return reject(404);
    claim = await readDomain(env.ROUTES, hostname);
    if (claim?.state !== "active") return reject(404);
    record = await env.ROUTES.get(routeKey(claim.canonical));
    if (!record) return reject(503);
  }
  const route = routeSchema.parse(await record.json());
  if (claim ? !matchesDomain(claim, route) : route.hostname !== hostname) return reject(503);
  if (route.environment === "preview" && route.expiresAt <= Date.now()) return reject(410);
  if (claim?.primary) return redirectAlias(request, claim.primary.hostname);

  const scoped = preview
    ? await previewRequest(request, route, env.DRAFT_PREVIEWS)
    : await visitorRequest(request, route, claim?.generation);
  if (scoped instanceof Response) return scoped;
  const namespace = route.environment === "preview" ? env.PREVIEW : env.PRODUCTION;
  const site = namespace.get(route.site, {}, { limits: { cpuMs: 100, subRequests: 50 } });
  const upstream = await site.fetch(scoped);
  const response = new Response(upstream.body, upstream);
  if (claim) scopeCookies(response.headers, claim.generation);
  if (preview) {
    if (response.status >= 300 && response.status < 400) return reject(502);
    response.headers.delete("Set-Cookie");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("X-Robots-Tag", "noindex");
  }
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
