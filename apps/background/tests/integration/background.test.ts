import { initializeCloud } from "@repo/cloud-staff";
import { routeKey, workerName, type Route } from "@repo/domains";
import type { JobMessage } from "@repo/jobs";
import { createProjects } from "@repo/projects";
import type { Json } from "@repo/protocol";
import { directory } from "@repo/staff-directory";
import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, beforeEach, expect, it } from "vitest";

import background from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      ROUTES: R2Bucket;
      STAFF_DB: D1Database;
    }
  }
}

type Bindings = Parameters<typeof background.queue>[1];
type Runtime = ReturnType<Bindings["RUNTIMES"]["get"]>;

const release = (project: string, deployment = 1): Route => ({
  project,
  buildId: "a".repeat(64),
  deployment,
  site: workerName(project, "site", String(deployment).padStart(12, "0")),
  runtime: workerName(project, "runtime", String(deployment).padStart(12, "0")),
});

/** An installation where each Runtime does its work with `runtime`. */
function installation(runtime: (name: string) => Partial<Runtime>) {
  const checks: string[] = [];
  const bindings: Bindings = {
    INSTALLATION: "club",
    STAFF_DB: env.STAFF_DB,
    ROUTES: env.ROUTES,
    CHECKS: {
      async sendBatch(messages) {
        for (const { body } of messages) checks.push(body.project);
        return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } };
      },
    },
    SITES: { get: (name) => ({ pakshi: async ({ handler }) => `${name} ran ${handler}` }) },
    RUNTIMES: {
      get: (name) => ({
        managedWebhook: () => Promise.reject(new Error("Unexpected webhook")),
        managedJob: () => Promise.reject(new Error("Unexpected job")),
        drain: () => Promise.reject(new Error("Unexpected check")),
        ...runtime(name),
      }),
    },
  };
  return { bindings, checks };
}

function batchOf<Body>(queue: string, bodies: Body[]) {
  const settled: string[] = [];
  const batch: MessageBatch<Body> = {
    queue,
    messages: bodies.map((body, index) => ({
      id: String(index),
      timestamp: new Date(),
      attempts: 1,
      body,
      ack: () => void settled.push("ack " + index),
      retry: () => void settled.push("retry " + index),
    })),
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
    ackAll() {},
    retryAll() {},
  };
  return { batch, settled };
}

const job = (name: string): JobMessage => ({ id: name, module: "site", name, payload: null });

beforeEach(async () => {
  for (const project of ["walks", "rides"])
    await env.ROUTES.put(routeKey(project), JSON.stringify(release(project)));
});

it("runs a queue's jobs on the live release of its own project, and repeats only what failed", async () => {
  const ran: { name: string; dead: boolean; answer: Json }[] = [];
  const { bindings } = installation((name) => ({
    async managedJob({ site }, { body, dead }) {
      if (body.name === "broken") throw new Error("The Runtime is unavailable.");
      ran.push({ name, dead, answer: await site({ handler: body.name, input: null }) });
      return true;
    },
  }));
  await env.ROUTES.put(routeKey("walks"), JSON.stringify(release("walks", 2)));
  const walks = batchOf("club-walks-jobs", [job("broken"), job("groups")]);
  await background.queue(walks.batch, bindings);
  await background.queue(batchOf("club-rides-jobs-dead", [job("report")]).batch, bindings);
  expect(ran).toEqual([
    {
      name: "walks-runtime-000000000002",
      dead: false,
      answer: "walks-site-000000000002 ran groups",
    },
    {
      name: "rides-runtime-000000000001",
      dead: true,
      answer: "rides-site-000000000001 ran report",
    },
  ]);
  expect(walks.settled.toSorted()).toEqual(["ack 1", "retry 0"]);
});

it("keeps the jobs of a project that has no live release yet", async () => {
  const { bindings } = installation(() => ({}));
  await env.ROUTES.delete(routeKey("walks"));
  const { batch, settled } = batchOf("club-walks-jobs", [job("groups")]);
  await background.queue(batch, bindings);
  expect(settled).toEqual(["retry 0"]);
});

it("answers whether the person who started a job may still do it", async () => {
  await initializeCloud(env.STAFF_DB);
  const projects = createProjects(env.STAFF_DB);
  const account = async (id: string) => {
    await env.STAFF_DB.prepare(
      "INSERT INTO staff_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?1, ?1 || '@example.com', 1, 0, 0)",
    )
      .bind(id)
      .run();
    const [personal] = await projects.organizations(id);
    assert(personal);
    return { account: id, organization: personal.organization };
  };
  const [lee, jo, guide] = [await account("lee"), await account("jo"), await account("guide")];
  await projects.create({ ...lee, project: "walks" });
  await projects.create({ ...jo, project: "rides" });
  const team = directory(env.STAFF_DB, "walks");
  const owner = await team.session("lee");
  assert(owner);
  const issued = await team.invite(owner, "guide@example.com", ["content.publish"]);
  const invitation = issued && (await team.invitation(issued.token));
  const member = invitation && (await team.redeem(invitation.id, guide.account));
  assert(member);

  const may = async (project: string, permission = "content.publish") => {
    const allowed: string[] = [];
    const { bindings } = installation(() => ({
      async managedJob(_live, _job, allows) {
        for (const id of [owner.id, member.id, "operator"])
          if (await allows(id, permission)) allowed.push(id);
        return true;
      },
    }));
    await background.queue(batchOf(`club-${project}-jobs`, [job("publish")]).batch, bindings);
    return allowed;
  };
  expect(await may("walks")).toEqual([owner.id, member.id]);
  expect(await may("walks", "workflows.manage")).toEqual([owner.id]);
  expect(await may("rides")).toEqual([]);
  await team.changeMember(owner, member.id, null);
  expect(await may("walks")).toEqual([owner.id]);
});

it("checks every live project, also while another one hangs or fails", async () => {
  await env.ROUTES.put(routeKey("broken"), JSON.stringify(release("broken")));
  const drained: string[] = [];
  const hanging = Promise.withResolvers<void>();
  const { bindings, checks } = installation((name) => ({
    async drain() {
      if (name.startsWith("broken")) throw new Error("The database is overloaded.");
      if (name.startsWith("rides")) await hanging.promise;
      drained.push(name);
    },
  }));
  await background.scheduled(createScheduledController(), bindings);
  expect(checks.toSorted()).toEqual(["broken", "rides", "walks"]);
  const { batch } = batchOf(
    "club-checks",
    ["rides", "broken", "walks"].map((project) => ({ project })),
  );
  const checking = background.queue(batch, bindings);
  await expect.poll(() => drained).toEqual(["walks-runtime-000000000001"]);
  hanging.resolve();
  await checking;
});

it("passes a provider's notice to the live release of the project in the address", async () => {
  const { bindings } = installation((name) => ({
    async managedWebhook(_live, request) {
      const { url, headers } = request;
      return Response.json({
        name,
        url,
        signature: headers.get("Stripe-Signature"),
        body: await request.text(),
      });
    },
  }));
  const notify = (path: string) =>
    background.fetch(
      new Request("https://hooks.example/" + path, {
        method: "POST",
        headers: { "Stripe-Signature": "signed" },
        body: "{}",
      }),
      bindings,
    );
  const notice = await notify("walks/webhooks/payments/stripe?account=walks");
  expect(await notice.json()).toEqual({
    name: "walks-runtime-000000000001",
    url: "https://hooks.example/webhooks/payments/stripe?account=walks",
    signature: "signed",
    body: "{}",
  });
  expect((await notify("unknown/webhooks/payments/stripe")).status).toBe(404);
  // Only webhooks are public. The rest of the Runtime needs a sign-in.
  expect((await notify("walks/api/orders/list")).status).toBe(404);
});
