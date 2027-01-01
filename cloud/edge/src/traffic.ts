import { refuseProjectName } from "@repo/cloud-contract/project-name";
import {
  burstKey,
  burstSeconds,
  trafficCacheSeconds,
  trafficKey,
  type TrafficClass,
  type TrafficMode,
  type TrafficRule,
  effectiveTraffic,
} from "@repo/cloud-contract/traffic";
import { deployPath, staffCallPath, staffSignInPath } from "@repo/definition/hosting";
import { waitUntil } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import { isPreviewName, previewParent } from "./names.ts";

type Policies = Pick<Bindings, "INSTALLATION" | "BUILDS" | "TRAFFIC">;
export type Traffic = Policies & Pick<Bindings, "LIVE_BURST" | "PREVIEW_BURST" | "BURST_REPORTS">;

// Cache only values. A pending R2 request belongs to the invocation that started it.
const policies = new Map<string, { mode: TrafficMode; until: number }>();

async function policy(env: Policies, name: string) {
  const { TRAFFIC, INSTALLATION, BUILDS } = env;
  if (TRAFFIC !== "pilot" && TRAFFIC !== "observe") return null;
  const key = `${INSTALLATION}:${TRAFFIC}:${name}`;
  const now = Date.now();
  const cached = policies.get(key);
  if (cached && cached.until > now) return cached.mode;
  const file = await BUILDS.get(trafficKey(name));
  const rule = file && (await file.json<TrafficRule>());
  const mode = effectiveTraffic(TRAFFIC, rule, now);
  if (mode !== "observe" && mode !== "pilot" && mode !== "paused") return null;
  if (policies.size >= 1024) policies.clear();
  const until = now + trafficCacheSeconds * 1000;
  policies.set(key, {
    mode,
    until: rule?.expires && rule.expires > now ? Math.min(until, rule.expires) : until,
  });
  return mode;
}

export async function trafficFor(env: Policies, project: string) {
  const preview = isPreviewName(project);
  let name = project;
  if (preview) {
    const parent = await env.BUILDS.get(previewParent(project));
    // Older previews expire within a week. They can never get a fresh pilot pool by ID.
    if (!parent)
      return env.TRAFFIC === "observe" ? { name: null, mode: "observe" as const, preview } : null;
    name = await parent.text();
    if (refuseProjectName(name)) return null;
  }
  const mode = await policy(env, name);
  return mode && { name, mode, preview };
}

// Each group has a separate counter. Only the handlers can verify a signature, link or session.
function group({ method, url, headers }: Request, studio: boolean): TrafficClass {
  const { pathname } = new URL(url);
  if (studio) {
    if (method === "POST" && pathname === staffSignInPath) return "signIn";
    if (
      (method === "POST" && pathname === staffCallPath) ||
      (method === "PUT" && /^\/staff\/uploads\/[^/]+\/\d+$/u.test(pathname))
    )
      return "staff";
    if (
      (pathname.startsWith(deployPath + "/") || pathname.startsWith("/simulation/")) &&
      headers.get("Authorization")?.startsWith("Bearer ")
    ) {
      return /^\/deploy\/(?:backup(?:\/(?:erased|files))?|files\/known|file|database(?:\/now)?)$/u.test(
        pathname,
      )
        ? "backup"
        : "operator";
    }
    return "studio";
  }
  if (method === "POST" && /^\/pakshi\/webhooks\/[a-z][a-z0-9-]*$/u.test(pathname))
    return "callback";
  if (method === "POST" && /^\/pakshi\/hooks\/[a-z][a-z0-9-]*$/u.test(pathname)) return "webhook";
  if (method !== "GET" && method !== "POST") return "visitor";
  if (method === "GET" && (pathname === "/pakshi/turnstile.js" || pathname === "/pakshi/turnstile"))
    return "turnstile";
  if (method === "GET" && pathname === "/pakshi/auth/callback/google") return "recovery";
  if (/^\/pakshi\/sign-in(?:\/(?:code|google|passkey|link|details))?$/u.test(pathname))
    return "recovery";
  if (
    /^\/pakshi\/(?:pay|checkout|subscriptions)\/[a-f0-9]{40}$/u.test(pathname) ||
    (method === "GET" &&
      /^\/pakshi\/(?:pay\/[a-f0-9]{40}\/(?:back|go|state)|subscriptions\/[a-f0-9]{40}\/back)$/u.test(
        pathname,
      ))
  )
    return "checkout";
  return "visitor";
}

const retry = (status: 429 | 503) =>
  new Response("Try again in a minute.", {
    status,
    headers: { "Retry-After": String(burstSeconds), "Cache-Control": "no-store" },
  });

async function report(
  env: Traffic,
  name: string,
  preview: boolean,
  kind: TrafficClass,
  refused: boolean,
) {
  const key = burstKey(name, preview);
  const at = Date.now();
  if ((await env.BURST_REPORTS.limit({ key: env.INSTALLATION + ":" + key })).success)
    await env.BUILDS.put(key, JSON.stringify({ at, kind, refused }));
}

export async function admit(env: Traffic, request: Request, project: string, studio: boolean) {
  const kind = group(request, studio);
  // A policy outage must not pause recovery and payment handling along with new visits.
  const traffic = await trafficFor(env, project).catch(() =>
    kind !== "visitor" &&
    !isPreviewName(project) &&
    (env.TRAFFIC === "observe" || env.TRAFFIC === "pilot")
      ? { name: project, mode: "pilot" as const, preview: false }
      : null,
  );
  if (!traffic) return retry(503);
  const { name, mode, preview } = traffic;
  if (name === null) return "observe";
  if (mode === "paused" && kind === "visitor") return retry(503);
  const binding = preview ? env.PREVIEW_BURST : env.LIVE_BURST;
  const key = `${env.INSTALLATION}:${name}:${preview ? "preview" : "live"}:${kind}`;
  try {
    if (!(await binding.limit({ key })).success) {
      waitUntil(report(env, name, preview, kind, mode !== "observe").catch(() => {}));
      if (mode !== "observe") return retry(429);
    }
  } catch {
    if (mode !== "observe") return retry(503);
  }
  return mode === "observe" ? "observe" : "pilot";
}
