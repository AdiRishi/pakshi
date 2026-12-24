import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { ControlError } from "@repo/cloud-client";
import type { Deployment, ReleaseCommand, ReleaseLine } from "@repo/cloud-contract";
import { DeploymentError, Replaced, type Change } from "@repo/deploy";
import { decodeBuild } from "@repo/release-format";
import { requireOwnModules } from "@repo/runtime-assembly";

import { InvalidRequest, readRequest } from "./protocol.ts";

type Result = Extract<ReleaseLine, { result: unknown }>["result"];

export interface Project {
  readonly project: string;
  /** Cloud's own name for the project's resources, which a customer never needs to see. */
  readonly internalName: string;
  /** Deploys the project and returns what the CLI shows at the end. */
  readonly release: (change: Change, report: (line: string) => void) => Promise<Result>;
}

/** Turns a request into a change, and refuses what must not even start. */
function toChange(command: ReleaseCommand, bytes: Uint8Array): Change {
  const { settings } = command;
  if (command.command === "rollback") return { rollback: command.buildId, settings };
  const build = decodeBuild(bytes);
  requireOwnModules(build.config);
  return { build, simulated: command.simulated, settings };
}

/**
 * How Cloudflare says that it can't start a site's code. Its client drops the number of this error,
 * 10021, for a Worker in a dispatch namespace.
 */
const brokenSite = /^(?:Uncaught |Script startup exceeded|No such module)/u;

/** What a customer may read of an error: Pakshi's own words, and what is wrong with their code. */
function words(error: Error): string | undefined {
  const { cause, message } = error;
  // The shared code passes anybody's error on under the same message.
  if (cause instanceof Error && cause.message === message) return words(cause);
  const own =
    error.constructor === Error
      ? !("code" in error)
      : [InvalidRequest, DeploymentError, Replaced, ControlError].some(
          (kind) => error instanceof kind,
        );
  return own || brokenSite.test(message) ? message : undefined;
}

/** Any other error can name files or resources of the host, so the customer gets an ID to ask about. */
function explain(error: Error) {
  const outcome = error instanceof DeploymentError ? error.outcome : undefined;
  if (words(outcome && error.cause instanceof Error ? error.cause : error)) return error.message;
  const id = randomUUID();
  console.error(id, error);
  return `The release service failed. If it happens again, give the operator of this Pakshi Cloud the ID ${id}.\n${outcome ?? "Run the command again."}`;
}

/** Serves one project, and runs one of its releases at a time. */
export function releaseServer({ project, internalName, release }: Project) {
  let last: Promise<void> = Promise.resolve();
  let waiting = 0;
  let requests = 0;
  let deployment: Deployment | null = null;
  /** The last deployment whose end somebody has asked for. */
  let told: Deployment | null = null;
  let closing = false;
  /** Shortens the names of what only the host has. */
  const hide = (text: string) =>
    text
      .replaceAll(internalName, project)
      .replaceAll(`projects/${project}/`, "")
      .replaceAll(/\b(Runtime|Site)-[0-9a-f]{12}\b/gu, "$1");

  async function run(
    command: Deployment["command"],
    change: Change,
    send: (line: ReleaseLine) => void,
  ) {
    const current: Deployment = {
      command,
      startedAt: Date.now(),
      endedAt: null,
      step: "Starting.",
      error: null,
    };
    deployment = current;
    await release(change, (line) => {
      current.step = hide(line);
      send({ progress: current.step });
    }).then(
      (result) => send({ result }),
      (error: Error) => {
        current.error = hide(explain(error));
        send({ error: current.error });
      },
    );
    current.endedAt = Date.now();
  }

  async function serve(body: AsyncIterable<Uint8Array>, response: ServerResponse) {
    // The customer may be gone by now. A release goes on without them.
    const send = (line: ReleaseLine) => {
      if (!response.destroyed) response.write(JSON.stringify(line) + "\n");
    };
    requests++;
    // Something on the way can close a connection that stays quiet, and a step can take minutes.
    const alive = setInterval(() => response.write("\n"), 20_000);
    await readRequest(body)
      .then(({ command, build }) => {
        if (closing)
          throw new InvalidRequest("The release service is restarting. Run the command again.");
        const change = toChange(command, build);
        if (waiting++)
          send({ progress: `Another deployment of ${project} is running. Waiting for it.` });
        last = last.then(async () => {
          await run(command.command, change, send);
          waiting--;
        });
        return last;
      })
      .catch((error: Error) => send({ error: explain(error) }));
    requests--;
    clearInterval(alive);
    response.end();
  }

  const server = createServer((request, response) => {
    if (request.method === "GET") {
      if (deployment?.endedAt) told = deployment;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ busy: requests > 0, deployment }));
      return;
    }
    response.writeHead(200, { "Content-Type": "application/x-ndjson" });
    serve(request, response).catch(console.error);
  });
  return {
    server,
    /** Finishes the releases that were sent, and takes no new one. */
    async close() {
      closing = true;
      while (requests) await sleep(100);
      // The Durable Object asks every few seconds. Without this it could only guess how it ended.
      for (let tries = 0; told !== deployment && tries < 150; tries++) await sleep(100);
      server.close();
    },
  };
}
