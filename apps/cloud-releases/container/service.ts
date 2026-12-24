import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { ControlError } from "@repo/cloud-client";
import type { Deployment, ReleaseCommand, releaseSchema } from "@repo/cloud-contract";
import { DeploymentError, Replaced, type Change } from "@repo/deploy";
import { decodeBuild } from "@repo/release-format";
import { requireOwnModules } from "@repo/runtime-assembly";
import { z } from "zod";

import { findCommand, read, sendBackup, type Operations } from "./operations.ts";
import { InvalidRequest, readRequest } from "./protocol.ts";

type Result = z.infer<typeof releaseSchema>;

export interface Project {
  readonly project: string;
  /** Cloud's own name for the project's resources, which a customer never needs to see. */
  readonly internalName: string;
  /** Deploys the project and returns what the CLI shows at the end. */
  readonly release: (change: Change, report: (line: string) => void) => Promise<Result>;
  readonly operations: Operations;
  /** Deletes the project. `settled` resolves once no release of it runs here any more. */
  readonly destroy: (deletion: {
    readonly by: string;
    readonly settled: () => Promise<void>;
    readonly report: (line: string) => void;
  }) => Promise<void>;
}

type Send = (line: { progress: string } | { result: object } | { error: string }) => void;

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

const deletionRequest = z.strictObject({ by: z.string(), operator: z.boolean() });

/** A backup's database can take 20 minutes. */
const longest = 30 * 60_000;

/** Serves one project, and runs one of its releases at a time. Nothing else waits for those. */
export function releaseServer({ project, internalName, release, operations, destroy }: Project) {
  let last: Promise<void> = Promise.resolve();
  let waiting = 0;
  let requests = 0;
  let deployment: Deployment | null = null;
  /** The last deployment whose end somebody has asked for. */
  let told: Deployment | null = null;
  let closing = false;
  let deletion: { step: string; state: "running" | "done" | "failed"; work: Promise<void> } | null =
    null;
  const followers = new Set<Send>();
  /** Shortens the names of what only the host has. */
  const hide = (text: string) =>
    text
      .replaceAll(internalName, project)
      .replaceAll(`projects/${project}/`, "")
      .replaceAll(/\b(Runtime|Site)-[0-9a-f]{12}\b/gu, "$1");

  async function run(command: Deployment["command"], change: Change, send: Send) {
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

  /** Refuses what arrives while the releases before it finish. */
  function checkOpen() {
    if (closing)
      throw new InvalidRequest("The release service is restarting. Run the command again.");
  }

  /** Waits for its turn, and then deploys. */
  async function deploy(body: AsyncIterable<Uint8Array>, send: Send) {
    const { command, build } = await readRequest(body);
    checkOpen();
    // Its upload can end after the deletion has looked for deployments.
    if (deletion) throw new InvalidRequest(`${project} is being deleted.`);
    const change = toChange(command, build);
    if (waiting++)
      send({ progress: `Another deployment of ${project} is running. Waiting for it.` });
    last = last.then(async () => {
      await run(command.command, change, send);
      waiting--;
    });
    await last;
  }

  function startDeletion(by: string) {
    checkOpen();
    const current: NonNullable<typeof deletion> = {
      step: "Starting.",
      state: "running",
      work: Promise.resolve(),
    };
    current.work = destroy({
      by,
      settled: () => last,
      report(line) {
        current.step = hide(line);
        for (const send of followers) send({ progress: current.step });
      },
    }).then(
      () => void (current.state = "done"),
      (error: Error) => {
        current.state = "failed";
        throw error;
      },
    );
    return current;
  }

  /** Deletes the project. Everybody who asks while that runs follows the same deletion. */
  async function erase(by: string, send: Send) {
    if (deletion?.state === "running") send({ progress: deletion.step });
    followers.add(send);
    try {
      if (deletion?.state !== "running") deletion = startDeletion(by);
      await deletion.work;
      send({ result: { project } });
    } finally {
      followers.delete(send);
    }
  }

  /** Answers with lines of JSON until the work is done. */
  async function follow(
    response: ServerResponse,
    work: (send: Send) => Promise<void>,
    describe = (error: Error) => hide(explain(error)),
  ) {
    response.writeHead(200, { "Content-Type": "application/x-ndjson" });
    response.flushHeaders();
    // The customer may be gone by now. A release goes on without them.
    const send: Send = (line) => {
      if (!response.destroyed) response.write(JSON.stringify(line) + "\n");
    };
    // Something on the way can close a connection that stays quiet, and a step can take minutes.
    const alive = setInterval(() => response.write("\n"), 20_000);
    response.once("close", () => clearInterval(alive));
    await work(send).catch((error: Error) => send({ error: describe(error) }));
    response.end();
  }

  async function serve(request: IncomingMessage, response: ServerResponse) {
    if (request.url === "/deployments") return follow(response, (send) => deploy(request, send));
    if (request.url === "/deletion") {
      const { by, operator } = await read(request, deletionRequest);
      // The operator is the one who can do something about an error of the host.
      const describe = operator ? String : undefined;
      return follow(response, (send) => erase(by, send), describe);
    }
    const command = findCommand(request, operations);
    if (command)
      return follow(response, async (send) => {
        checkOpen();
        send({ result: await command() });
      });
    const backup = async () => {
      checkOpen();
      await sendBackup(request, response, operations);
    };
    await backup().catch((error: Error) => {
      if (response.headersSent) response.destroy(error);
      else response.writeHead(409, { "Content-Type": "text/plain" }).end(hide(explain(error)));
    });
  }

  const server = createServer((request, response) => {
    if (request.url === "/") {
      if (deployment?.endedAt) told = deployment;
      response.setHeader("Content-Type", "application/json");
      response.end(
        JSON.stringify({ busy: requests > 0, deployment, deletion: deletion?.state ?? null }),
      );
      return;
    }
    requests++;
    const done = () => requests--;
    const work = serve(request, response).catch(console.error);
    if (request.url === "/deployments" || request.url === "/deletion")
      return void work.finally(done);
    // A call to Cloudflare that never ends must not keep the container awake.
    const stop = setTimeout(() => response.destroy(), longest);
    response.once("close", () => {
      clearTimeout(stop);
      done();
    });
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
