import { createControl } from "@repo/cloud-client";
import type { JsonObject } from "@repo/protocol";
import { env } from "cloudflare:workers";
import { assert } from "vitest";

import control from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      RELEASES: R2Bucket;
      STAFF_DB: D1Database;
    }
  }
}

type Bindings = Parameters<typeof control.fetch>[1];
export type Headers = Record<string, string>;

export const origin = "https://control.example.com";
export const password = "walking along the river";
export const operator = { Authorization: "Bearer operator" };

const missing = {
  get(): never {
    throw new Error("No Worker deployed");
  },
};

/** A Pakshi Cloud that was just installed. Nobody has an account yet. */
export async function installed(workers: Partial<Bindings> = {}) {
  const bindings: Bindings = {
    INSTALLATION: "club",
    SITE_ADDRESS: "*.example.com",
    OPERATOR_TOKEN: "operator",
    PROJECT_KEY: "project-key",
    RELEASES: env.RELEASES,
    STAFF_DB: env.STAFF_DB,
    STAFF_ORIGIN: origin,
    STAFF_SECRET: "test-staff-secret-2df409ba26fd49188c71c55e",
    VERSION: { id: "one", tag: "", timestamp: "" },
    LIMITER: { limit: async () => ({ success: true }) },
    SITES: missing,
    RUNTIMES: missing,
    DEPLOYMENTS: { fetch: async () => Response.json(null) },
    WORKFLOWS: { deleteBatch: async () => ({ deleted: [], errors: [] }) },
    ...workers,
  };

  function send(path: string, headers: Headers, body?: JsonObject, method = body ? "POST" : "GET") {
    return control.fetch(
      new Request(origin + path, {
        headers: { "Content-Type": "application/json", ...headers },
        method,
        body: body ? JSON.stringify(body) : null,
      }),
      bindings,
    );
  }

  /** Accepts an invitation in a browser. */
  async function accept(invitation: Response, path = "/cloud/auth/accept") {
    assert(invitation.ok);
    const { token } = await invitation.json<{ token: string }>();
    const response = await send(path, { Origin: origin }, { token, password, name: "Guide" });
    assert(response.ok);
    const Cookie = response.headers
      .getSetCookie()
      .map((entry) => entry.split(";")[0])
      .join("; ");
    return { Cookie, Origin: origin };
  }

  /** Gives somebody an account, as the operator does for the first person. */
  async function join(email: string) {
    const headers = await accept(await send("/cloud/auth/invitations", operator, { email }));
    const result = await send("/cloud/organizations", headers);
    const [personal] = await result.json<{ organization: string; personal: boolean }[]>();
    assert(personal?.personal);
    return { headers, organization: personal.organization };
  }

  async function create(
    project: string,
    { headers, organization }: Awaited<ReturnType<typeof join>>,
  ) {
    assert((await send("/cloud/projects", headers, { project, organization })).ok);
  }

  assert((await send("/cloud/initialize", operator, {})).ok);
  return {
    bindings,
    send,
    accept,
    join,
    create,
    /** What a deployment does, with this token. */
    deployment: (token = "operator") =>
      createControl(origin, token, (request) => control.fetch(request, bindings)),
  };
}
