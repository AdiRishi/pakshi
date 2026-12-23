import {
  type Activation,
  type Current,
  type DomainStatus,
  buildListSchema,
  currentSchema,
  domainStatusSchema,
  maxUploadBytes,
} from "@repo/cloud-contract";
import {
  customHostnameSchema,
  digestSchema,
  domainClaimSchema,
  operatorSchema,
  projectSchema,
  routeSchema,
  type DomainChange,
  type DomainClaim,
  type Route,
} from "@repo/domains";
import { decodeBuild, encodeBuild, type ReleaseBuild } from "@repo/release-format";

export { controlConfigSchema, projectAccessSchema, type ControlConfig } from "@repo/cloud-contract";

export class ControlError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createControl(
  url: string,
  token: string,
  send = (request: Request) => fetch(request),
) {
  const base = new URL(url);
  if (base.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) {
    throw new Error("Use HTTPS for the control API.");
  }
  async function request(project: string, path: string, init?: RequestInit) {
    const endpoint = new URL(`/projects/${projectSchema.parse(project)}${path}`, base);
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const attempt = () => send(new Request(endpoint, { ...init, headers, redirect: "manual" }));
    let response = await attempt();
    // A new workers.dev address can return a Cloudflare error page on one edge after setup succeeds on another.
    const upload = init?.method === "PUT" && path.startsWith("/builds/");
    if ((init?.method ?? "GET") === "GET" || upload) {
      for (let delay = 250; delay <= 4000; delay *= 2) {
        const missingWorker =
          response.status === 404 && response.headers.get("Content-Type")?.startsWith("text/html");
        if (!missingWorker && response.status < 500) break;
        await response.body?.cancel();
        await new Promise((resolve) => setTimeout(resolve, delay));
        response = await attempt();
      }
    }
    if (!response.ok) throw new ControlError(response.status, await response.text());
    return response;
  }
  return {
    async current(project: string): Promise<Current> {
      const response = await request(project, "");
      return currentSchema.parse(await response.json());
    },
    async upgradeTarget(project: string, activationToken: string): Promise<Current> {
      const response = await request(project, "/upgrade-runtime", {
        headers: { "X-Pakshi-Activation": activationToken },
      });
      return currentSchema.parse(await response.json());
    },
    async initializeRuntime(
      project: string,
      activation: Extract<Activation, { upgradeRuntime: true }>,
      activationToken: string,
    ) {
      const response = await request(project, "/upgrade-runtime", {
        method: "POST",
        headers: { "X-Pakshi-Activation": activationToken },
        body: JSON.stringify(activation),
      });
      return response.text();
    },
    async readDomain(
      project: string,
      hostname: string,
      activationToken: string,
    ): Promise<DomainStatus> {
      const response = await request(project, `/domains/${customHostnameSchema.parse(hostname)}`, {
        headers: { "X-Pakshi-Activation": activationToken },
      });
      return domainStatusSchema.parse(await response.json());
    },
    async setDomain(
      project: string,
      change: DomainChange,
      activationToken: string,
    ): Promise<DomainClaim> {
      const response = await request(
        project,
        `/domains/${customHostnameSchema.parse(change.hostname)}`,
        {
          method: "PUT",
          headers: { "X-Pakshi-Activation": activationToken },
          body: JSON.stringify(change),
        },
      );
      return domainClaimSchema.parse(await response.json());
    },
    async upload(project: string, build: ReleaseBuild) {
      const bytes = encodeBuild(build);
      if (bytes.byteLength > maxUploadBytes) throw new Error("The managed build exceeds 8 MiB.");
      await request(project, `/builds/${digestSchema.parse(build.id)}`, {
        method: "PUT",
        headers: { "Content-Length": String(bytes.byteLength) },
        body: Uint8Array.from(bytes),
      });
    },
    async list(project: string) {
      const response = await request(project, "/builds");
      return buildListSchema.parse(await response.json());
    },
    async get(project: string, buildId: string) {
      const response = await request(project, `/builds/${digestSchema.parse(buildId)}`);
      const uploadedBy = operatorSchema.parse(response.headers.get("X-Pakshi-Uploaded-By"));
      const build = decodeBuild(new Uint8Array(await response.arrayBuffer()));
      if (build.id !== buildId) throw new Error("The saved build does not match its ID.");
      return { build, uploadedBy };
    },
    async activate(
      project: string,
      activation: Activation,
      activationToken: string,
    ): Promise<Route> {
      const response = await request(project, "/activate", {
        method: "POST",
        headers: { "X-Pakshi-Activation": activationToken },
        body: JSON.stringify(activation),
      });
      return routeSchema.parse(await response.json());
    },
  };
}
