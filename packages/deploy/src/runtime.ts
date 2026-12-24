import { setTimeout as sleep } from "node:timers/promises";

import { workflowRevisions, type WorkflowRevision } from "@repo/workflow-protocol";
import type * as Schema from "effect/Schema";

interface Connection {
  /** The Runtime Worker. */
  readonly name: string;
  readonly staff: string;
  readonly token: string;
  /**
   * The version that must answer. Cloudflare can still route a request to another one for a
   * short time, so the Runtime checks it as well.
   */
  readonly version?: string | undefined;
}

export interface Switch {
  readonly release: string;
  readonly revision: string;
  readonly deployment: number;
}

const waiting = "Waiting for the requested Runtime version.";

export function runtimeClient({ name, staff, token, version }: Connection) {
  const authorization = { authorization: `Bearer ${token}` };
  const headers = version
    ? {
        ...authorization,
        "X-Pakshi-Version": version,
        "Cloudflare-Workers-Version-Overrides": `${name}="${version}"`,
      }
    : authorization;

  /** Repeats a request until `read` accepts the answer. A new address takes time to propagate. */
  async function send<A>(
    path: string,
    init: RequestInit,
    read: (status: number, answer: string) => A | undefined,
  ) {
    let last = "no response";
    for (let attempt = 0; attempt < 30; attempt++) {
      if (attempt > 0) await sleep(1000);
      const response = await fetch(new URL(path, staff), {
        ...init,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      }).catch(() => undefined);
      const answer = await response?.text().catch(() => undefined);
      if (!response || answer === undefined) continue;
      const result = read(response.status, answer);
      if (result !== undefined) return result;
      last = "HTTP " + response.status;
    }
    throw new Error(`The Runtime did not confirm ${path}. The last request got ${last}.`);
  }

  function post(path: string, body: string, expected: string, extra: Record<string, string> = {}) {
    const init = { method: "POST", headers: { ...headers, ...extra }, body };
    return send(path, init, (status, answer) => {
      if (status === 200 && answer === expected) return true;
      if (status === 400 || (status === 409 && answer !== waiting))
        throw new Error("Cannot publish this release. " + answer);
      return undefined;
    });
  }
  const json = (value: Schema.Json) => JSON.stringify(value);
  const transition = ({ release, revision, deployment }: Switch) =>
    json({ version: release, revision, deployment });

  return {
    headers: authorization,
    initialize: (environment: string) =>
      post("/initialize", "", version ? environment + ":" + version : environment),
    /** Checks a release against the stored data, migrates for it and saves it. */
    prepare: ({ id, definition }: { id: string; definition: string }) =>
      post("/schema/prepare", definition, id),
    begin: (next: Switch) => post("/schema/begin", transition(next), next.revision),
    confirm: (next: Switch) => post("/schema/confirm", transition(next), next.revision),
    /** Returns false if the release was already confirmed. */
    cancel: (next: Switch) =>
      send(
        "/schema/cancel",
        { method: "POST", headers, body: transition(next) },
        (status, answer) =>
          status === 200 ? true : status === 409 && answer !== waiting ? false : undefined,
      ),
    selectWorkflows: (active: readonly WorkflowRevision[], deployment: number) =>
      post(
        "/workflow-catalogue/activate",
        json({ active: workflowRevisions(active), deployment }),
        String(deployment),
      ),
  };
}
