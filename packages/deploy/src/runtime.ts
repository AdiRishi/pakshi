import { setTimeout as sleep } from "node:timers/promises";

import { workflowRevisions, type WorkflowRevision } from "@repo/workflow-protocol";
import * as Schema from "effect/Schema";

/** Sends a request to one Runtime. */
export type Send = (path: string, init: RequestInit) => Promise<Response>;

interface Connection {
  readonly send: Send;
  readonly token: string;
  /**
   * The Runtime that must answer. Cloudflare can still route a request to another one for a
   * short time, so the Runtime checks it as well.
   */
  readonly id?: string | undefined;
}

export interface Switch {
  readonly release: string;
  readonly revision: string;
  readonly deployment: number;
}

const decodeNames = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const waiting = "Waiting for the requested Runtime version.";

export function runtimeClient({ send, token, id }: Connection) {
  const headers = { authorization: `Bearer ${token}`, ...(id && { "X-Pakshi-Version": id }) };

  /** Repeats a request until `read` accepts the answer. A new address takes time to propagate. */
  async function ask<A>(
    path: string,
    init: RequestInit,
    read: (status: number, answer: string, headers: Headers) => A | undefined,
  ) {
    let last = "no response";
    for (let attempt = 0; attempt < 30; attempt++) {
      if (attempt > 0) await sleep(1000);
      const response = await send(path, {
        ...init,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      }).catch(() => undefined);
      const answer = await response?.text().catch(() => undefined);
      if (!response || answer === undefined) continue;
      const result = read(response.status, answer, response.headers);
      if (result !== undefined) return result;
      last = "HTTP " + response.status;
    }
    throw new Error(`The Runtime did not confirm ${path}. The last request got ${last}.`);
  }

  function post(path: string, body: string, expected: string, extra: Record<string, string> = {}) {
    const init = { method: "POST", headers: { ...headers, ...extra }, body };
    return ask(path, init, (status, answer, received) => {
      if (status === 200 && answer === expected) return received;
      if (status === 400 || (status === 409 && answer !== waiting))
        throw new Error("Cannot publish this release. " + answer);
      return undefined;
    });
  }
  const json = (value: Schema.Json) => JSON.stringify(value);
  const transition = ({ release, revision, deployment }: Switch) =>
    json({ version: release, revision, deployment });

  return {
    initialize: (environment: string) =>
      post("/initialize", "", id ? environment + ":" + id : environment),
    /**
     * Checks a release against the stored data, migrates for it and saves it. Only a rollback may
     * hide values that the live release shows. Returns the names of the given settings that none
     * of its modules read.
     */
    async prepare(
      { id, definition }: { id: string; definition: string },
      { rollback, given }: { rollback: boolean; given: readonly string[] },
    ) {
      const names = { "X-Pakshi-Given": JSON.stringify(given) };
      const path = "/schema/prepare" + (rollback ? "?rollback" : "");
      const answered = await post(path, definition, id, names);
      return decodeNames(answered.get("X-Pakshi-Unread"));
    },
    begin: (next: Switch) => post("/schema/begin", transition(next), next.revision),
    confirm: (next: Switch) => post("/schema/confirm", transition(next), next.revision),
    /** Returns false if the release was already confirmed. */
    cancel: (next: Switch) =>
      ask("/schema/cancel", { method: "POST", headers, body: transition(next) }, (status, answer) =>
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
