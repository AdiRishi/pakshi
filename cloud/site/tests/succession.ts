import { Succession } from "@repo/definition/deployment-api";
import * as Schema from "effect/Schema";
import { expect, it, vi, onTestFinished } from "vitest";

import { openInstallation as installation } from "../src/pages/installation";
import { changeRecovery, openRecovery } from "../src/pages/succession";
import { site } from "../src/site";
import { intercept, invite, join, local, named, openInstallation, type Invited } from "./cloud";
import { draw } from "./draw";

const first = "previous@birds.example";
const email = "maya@birds.example";
const endpoint = "/deploy/studio-succession";
type Action = Parameters<typeof changeRecovery>[0];
type Visitor = Invited["visitor"];

async function codeFor(visitor: Visitor, input: Action) {
  const result = await visitor.run(() => changeRecovery(input));
  expect(result).toMatchObject({ ok: true, value: { sent: true } });
  const message = (await local.emails()).findLast((one) =>
    one.subject.includes(`Confirm Studio recovery on ${input.name}`),
  );
  const code = message?.text.match(/Use ([A-Z]{8})/u)?.[1];
  expect.assert(code);
  return { ...input, code };
}

export async function recovery(name: string) {
  const project = await invite(name);
  await project.deploy("one");
  const { visitor: operator } = await openInstallation();
  const { visitor: owner } = await join(project, `director-${name}@example.com`, "owner");
  const viewer = { name: project.params.project, operator: false };
  const ask = await owner.run(() => openRecovery(viewer));
  expect.assert(ask.claim === null);
  const url = `/organizations/${project.organizationId}/recovery/${viewer.name}`;
  expect((await draw(owner, url)).text).toContain("Request a replacement");
  const input: Action = {
    ...ask,
    choice: "request",
    email,
    displaced: first,
    reason: "All current owners left the company.",
    verified: true,
  };
  let active: string | null = null;
  let accepted = false;
  let finished = false;
  let frozen = false;
  let invitation: string | null = null;
  function objectInStudio() {
    frozen = true;
    invitation = null;
  }
  const privateUrl = "https://studio.example/studio/succession#controlled";
  // The hosted Worker is a separate service. Its staff integration tests exercise acceptance.
  intercept(async (request) => {
    if (!request.url.endsWith(endpoint)) return;
    const {
      request: { decision, id },
    } = Schema.decodeUnknownSync(Schema.Struct({ request: Succession }))(await request.json());
    if (decision.kind === "request" && !active) active = id;
    if (id !== active) {
      if (decision.kind === "read" || decision.kind === "cancel" || decision.kind === "object")
        return Response.json({ state: "absent" });
      return Response.json({ refused: "This request has changed." }, { status: 422 });
    }
    if (decision.kind === "object") objectInStudio();
    if (frozen) return Response.json({ state: "frozen" });
    if (decision.kind === "cancel") {
      active = null;
      accepted = false;
      invitation = null;
      return Response.json({ state: "absent" });
    }
    if (decision.kind === "invite") {
      invitation = crypto.randomUUID();
      accepted = false;
    }
    if (decision.kind === "finish" && accepted) finished = true;
    if (finished)
      return Response.json({ state: "completed", member: "maya", at: site.now().getTime() });
    return Response.json({
      state: "pending",
      contacts: [first],
      invitation: invitation
        ? {
            id: invitation,
            accepted,
            expiresAt: site.now().getTime() + 3600_000,
            ...(decision.kind === "invite" && { url: privateUrl }),
          }
        : null,
    });
  });
  const change = (visitor: Visitor, action: Action) => visitor.run(() => changeRecovery(action));
  const confirm = async (visitor: Visitor, action: Action) =>
    change(visitor, await codeFor(visitor, action));
  const view = () => owner.run(() => openRecovery(viewer));
  async function start() {
    const proof = await codeFor(owner, input);
    expect(await change(owner, { ...proof, email: "someone@birds.example" })).toMatchObject({
      ok: false,
    });
    expect(await change(owner, proof)).toMatchObject({ ok: true, value: { sent: false } });
    expect(await change(owner, proof)).toMatchObject({ ok: false });
    const { claim } = await view();
    expect.assert(claim?.deadline);
    const review: Action = {
      name: viewer.name,
      operator: true,
      projectId: ask.projectId,
      ownership: ask.ownership,
      claim: claim.id,
      choice: "handoff",
      method: "records",
      evidence: "Company appointment and callback to the number on last year's agreement",
      verified: true,
    };
    return { claim, review, deadline: claim.deadline };
  }
  return {
    project,
    operator,
    owner,
    input,
    change,
    confirm,
    view,
    start,
    privateUrl,
    studioInvitation: () => invitation,
    objectInStudio,
    accept: () => {
      expect.assert(invitation);
      accepted = true;
    },
    url,
  };
}

export async function acceptedClaim(name: string) {
  const fixture = await recovery(name);
  const { operator, owner, input, change, confirm, view, start, privateUrl, accept, url } = fixture;
  expect(await change(operator, input)).toMatchObject({ ok: false });
  const { claim, review, deadline } = await start();
  const notices = async () =>
    (await local.emails()).filter((one) => one.text.includes(claim.id)).map((one) => one.to);
  expect(await notices()).toEqual(expect.arrayContaining([first, named, claim.by]));
  expect((await draw(operator, "/installation")).html).toContain(
    `href="/installation/recovery/${input.name}"`,
  );
  expect((await draw(operator, `/installation/recovery/${input.name}`)).text).toContain(
    "Waiting for independent review",
  );
  const clock = vi.spyOn(site, "now");
  onTestFinished(() => {
    clock.mockRestore();
  });
  clock.mockReturnValue(new Date(deadline.getTime() - 1));
  expect(await change(operator, review)).toMatchObject({ ok: false });
  clock.mockReturnValue(deadline);
  expect(
    await change(operator, { ...review, method: null, evidence: "Agency controls DNS" }),
  ).toMatchObject({ ok: false });
  expect(await change(owner, review)).toMatchObject({ ok: false });
  expect(await confirm(operator, review)).toMatchObject({
    ok: true,
    value: { url: privateUrl },
  });
  expect(JSON.stringify(await view())).not.toContain(privateUrl);
  const finish: Action = {
    ...review,
    choice: "finish",
    operator: false,
    invitation: (await view()).claim?.invitation?.id,
  };
  expect(await change(owner, finish)).toMatchObject({ ok: false });
  accept();
  expect((await draw(owner, url)).text).toContain("The successor accepted");
  const ready = await codeFor(owner, finish);

  return { ...fixture, review, ready, finish, notices, claim };
}

export function checkSuccession(host: "public" | "private") {
  it(`requires a fresh independent review on a ${host} installation without a custom domain`, async () => {
    const { operator, owner, change, ready, view, notices, claim } = await acceptedClaim("keys");
    const { join } = await operator.run(() => installation());
    expect(join === "anyone").toBe(host === "public");
    expect(await change(owner, ready)).toMatchObject({ ok: true });
    expect(await change(owner, ready)).toMatchObject({ ok: false });
    expect(await view()).toMatchObject({ claim: null });
    expect(await notices()).toEqual(expect.arrayContaining([first, named, claim.by, email]));
    expect((await notices()).filter((one) => one === first)).toHaveLength(2);
  });
  it(`honors an objection after acceptance on a ${host} installation`, async () => {
    const { operator, owner, change, review, ready, view, finish } = await acceptedClaim("frozen");
    expect(await change(operator, { ...review, choice: "object" })).toMatchObject({ ok: true });
    expect(await change(owner, ready)).toMatchObject({ ok: false });
    expect(await view()).toMatchObject({ claim: { state: "frozen" } });
    expect(await change(owner, { ...finish, choice: "cancel" })).toMatchObject({ ok: false });
  });
}
