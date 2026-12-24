import { projectSecret, workerName, type Pair } from "@repo/domains";
import type { Session } from "@repo/permissions";
import type { CallSite } from "@repo/site-callbacks/types";
import { assert, expect, it } from "vitest";

import { installed, operator, origin, type Headers } from "../cloud.ts";

interface LiveSite {
  readonly site: CallSite;
}

/** The Workers that one deployment of a project uploads. */
const pair = (deployment: number, project = "walks"): Pair => ({
  buildId: String(deployment % 10).repeat(64),
  deployment,
  site: workerName(project, "site", String(deployment).padStart(12, "0")),
  runtime: workerName(project, "runtime", String(deployment).padStart(12, "0")),
});
/** What a Site Worker answers if its Runtime works. */
const readiness = (project: string, { buildId, runtime }: Pair) =>
  `${buildId}:club-${project}:${runtime}`;

const runtimes = {
  get(name: string) {
    return {
      managedStaff(_live: LiveSite, request: Request) {
        return this.fetch(request);
      },
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        if (path === "/modules")
          return Response.json({
            modules: ["kennel", "content", "media"],
            permissions: [
              { id: "kennel.manage", label: "Manage the kennel" },
              { id: "content.edit", label: "Edit content" },
              { id: "content.publish", label: "Publish content" },
              { id: "media.manage", label: "Upload and organise images" },
            ],
          });
        return Response.json({
          name,
          path,
          search: new URL(request.url).search,
          authorization: request.headers.get("Authorization"),
          cookie: request.headers.get("Cookie"),
          staff: request.headers.get("X-Pakshi-Staff"),
          permissions: request.headers.get("X-Pakshi-Permissions"),
          headers: Object.fromEntries(request.headers),
          body: await request.text(),
        });
      },
    };
  },
};

/** Answers for each uploaded Site Worker. Its number is also that of its deployment and Runtime. */
const sites = {
  get(name: string) {
    return {
      async pakshi(): ReturnType<CallSite> {
        throw new Error("Unexpected call");
      },
      async fetch(request: Request) {
        const [project = "", , deployment] = name.split("-");
        // Nothing about the operator may reach the customer's code.
        if (
          new URL(request.url).host !== project + ".example.com" ||
          [...request.headers].length > 0
        )
          return new Response(null, { status: 403 });
        return new Response(readiness(project, pair(Number(deployment), project)));
      },
    };
  },
};

const staff = "/projects/walks/staff/";
const credential = "Bearer " + projectSecret("project-key", "runtime", "walks");

/** Two projects of different people, without a deployment. */
async function projects(workers = {}) {
  const cloud = await installed({ SITES: sites, RUNTIMES: runtimes, ...workers });
  const lee = await cloud.join("lee@example.com");
  const kim = await cloud.join("kim@example.com");
  await cloud.create("walks", lee);
  await cloud.create("other", kim);
  return { ...cloud, lee, kim, control: cloud.deployment() };
}

/** The walks project with a live site, its owner and an editor. */
async function studio() {
  const cloud = await projects();
  const { control, send, accept, lee } = cloud;
  await control.switchTo("walks", pair(1));
  const invitation = await send(staff + "invitations", lee.headers, {
    email: "editor@example.com",
    permissions: ["content.edit"],
  });
  const editor = await accept(invitation, staff + "invitations/accept");
  const session = async (headers: Headers) =>
    (await send(staff + "session", headers)).json<Session>();
  return { ...cloud, editor, sessions: [await session(lee.headers), await session(editor)] };
}

it("changes a live site only with the operator's token, and only for a project that exists", async () => {
  const { send, deployment, control, lee } = await projects();
  const reach = { name: pair(1).runtime, path: "/schema/prepare" };
  for (const token of ["", "wrong", "operators"]) {
    const stranger = deployment(token);
    await expect(stranger.switchTo("walks", pair(1))).rejects.toMatchObject({ status: 401 });
    expect((await stranger.runtime("walks", reach, { method: "POST" })).status).toBe(401);
  }
  expect((await send("/projects/walks/route", lee.headers, pair(1), "PUT")).status).toBe(401);
  await expect(control.current("wlaks")).rejects.toMatchObject({ status: 404 });
  expect(await control.current("walks")).toEqual({ hostname: "walks.example.com", route: null });
  expect(await control.switchTo("walks", pair(1))).toMatchObject(pair(1));
});

it("lets a deployment reach a Runtime that has no visitors yet, with the Runtime's own token", async () => {
  const { control } = await projects();
  await control.switchTo("walks", pair(1));
  const { runtime } = pair(2);
  const reach = { name: runtime, path: "/schema/prepare?rollback" };
  const headers = { "X-Pakshi-Version": runtime, "X-Pakshi-Given": "[]" };
  const answer = await control.runtime("walks", reach, { method: "POST", headers, body: "{}" });
  expect(await answer.json()).toMatchObject({
    name: runtime,
    path: "/schema/prepare",
    search: "?rollback",
    authorization: credential,
    headers: { "x-pakshi-version": runtime, "x-pakshi-given": "[]" },
    body: "{}",
  });
  expect((await control.current("walks")).route).toMatchObject(pair(1));
});

it("never lets a late deployment replace a newer one, and accepts a repeated switch", async () => {
  const { control } = await projects();
  const change = (deployment: number) => control.switchTo("walks", pair(deployment));
  await change(1);
  const live = await change(3);
  expect(await change(3)).toEqual(live);
  await expect(change(2)).rejects.toMatchObject({ status: 409 });
  // Another attempt at the same deployment has other Workers.
  const twin = { ...pair(4), deployment: 3 };
  await expect(control.switchTo("walks", twin)).rejects.toMatchObject({ status: 409 });
  expect((await control.current("walks")).route).toEqual(live);
});

it("refuses the Workers of another project, whatever the site says about itself", async () => {
  const { control } = await projects();
  const own = pair(1);
  const { site, runtime } = pair(1, "other");
  for (const mixed of [
    { ...own, runtime },
    { ...own, site },
    { ...own, site: own.site + "0" },
  ])
    await expect(control.switchTo("walks", mixed)).rejects.toMatchObject({ status: 403 });
  const reach = { name: runtime, path: "/schema/prepare" };
  expect((await control.runtime("walks", reach, { method: "POST" })).status).toBe(403);
  expect((await control.current("walks")).route).toBeNull();
});

it.each([
  ["has a broken homepage", readiness("walks", pair(2)), 500],
  ["answers from a different Runtime", readiness("walks", pair(1)), 200],
] as const)("keeps the live site when the new one %s", async (_reason, answer, status) => {
  const { control } = await projects({
    SITES: {
      get: (name: string) => ({
        ...sites.get(name),
        fetch: async (request: Request) => {
          if (name !== pair(2).site) return sites.get(name).fetch(request);
          return new URL(request.url).pathname === "/"
            ? new Response(null, { status })
            : new Response(answer);
        },
      }),
    },
  });
  const live = await control.switchTo("walks", pair(1));
  await expect(control.switchTo("walks", pair(2))).rejects.toMatchObject({ status: 503 });
  expect((await control.current("walks")).route).toEqual(live);
});

it("keeps the operator's token out of every Studio, except to reset a password", async () => {
  const { send, lee, editor } = await studio();
  const email = "editor@example.com";
  for (const path of ["modules", "team", "api/content/config", "session"])
    expect((await send(staff + path, operator)).status).toBe(403);
  expect((await send(staff + "bootstrap", operator, { email })).status).toBe(403);
  for (const headers of [lee.headers, editor, { Authorization: "Bearer wrong" }])
    expect((await send(staff + "password-resets", headers, { email })).ok).toBe(false);
  expect((await send(staff + "password-resets", operator, { email })).status).toBe(200);
});

it("uses current project grants and sends only verified staff details to the Runtime", async () => {
  const { send, lee, kim, editor, sessions } = await studio();
  const [owner, member] = sessions;
  assert(owner && member);
  const headers = {
    ...editor,
    "X-Pakshi-Staff": owner.id,
    "X-Pakshi-Permissions": '["payments.refund"]',
  };
  const path = "api/content/config";
  expect(await (await send(staff + path, headers)).json()).toMatchObject({
    path: "/api/content/config",
    authorization: credential,
    staff: member.id,
    permissions: '["content.edit"]',
  });
  expect((await send("/projects/other/staff/" + path, headers)).status).toBe(403);
  expect((await send(staff + path, kim.headers)).status).toBe(403);
  const removal = await send(staff + "team/" + member.id, lee.headers, undefined, "DELETE");
  expect(removal.ok).toBe(true);
  expect((await send(staff + path, headers)).ok).toBe(false);
});

it("gives a module the headers and body of a raw request, but no header with authority", async () => {
  const { send, editor } = await studio();
  const upload = (headers: Headers) => send(staff + "api/maps/tiles", headers, { tile: 1 });
  const headers = {
    ...editor,
    "X-Upload-Offset": "4096",
    "Sec-Fetch-Site": "same-origin",
    "X-Pakshi-Owner": "1",
    "X-Pakshi-Release": "forged",
  };
  const received = await (await upload(headers)).json<{ headers: Record<string, string> }>();
  expect(received).toMatchObject({
    body: '{"tile":1}',
    permissions: '["content.edit"]',
    headers: { "x-upload-offset": "4096", authorization: credential },
  });
  // The Runtime takes a browser's headers as a sign that the operator did not send the request.
  for (const name of ["cookie", "origin", "sec-fetch-site", "x-pakshi-owner", "x-pakshi-release"])
    expect(received.headers).not.toHaveProperty(name);
  expect((await upload({ ...headers, Origin: "https://walks.example.com" })).status).toBe(403);
});

it("serves Studio under the staff prefix", async () => {
  const { send } = await installed();
  const page = await send(staff + "studio/", { Origin: origin });
  expect(page.headers.get("Content-Type")).toContain("text/html");
});
