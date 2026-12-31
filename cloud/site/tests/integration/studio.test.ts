import { isNotFound } from "@tanstack/react-router";
import { expect, it } from "vitest";

import { addMember, openOrganization, setRole } from "../../src/pages/people";
import {
  keepInOrganization,
  moveToOrganization,
  nominateStudioOwner,
  openStudioSetup,
  takeSite,
} from "../../src/pages/site";
import {
  accept,
  activity,
  before,
  give,
  intercept,
  invite,
  type Invited,
  join,
  local,
  openInstallation,
  reviewOffer,
  showBuild,
  upload,
} from "../cloud";

it("keeps a live site with the sender until Studio confirms the ownership change", async () => {
  const sender = await invite("painter");
  const recipient = await invite("gallery");
  await sender.deploy("one");
  await sender.ask((cloud) =>
    cloud.transfer.start({
      params: sender.params,
      payload: { organization: "Organization of gallery" },
    }),
  );
  const offer = await reviewOffer(recipient, sender);
  const restore = intercept(({ url }) =>
    url.includes("/deploy/studio-ownership")
      ? Response.json({ refused: "Studio unavailable." }, { status: 422 })
      : undefined,
  );
  const take = () => recipient.visitor.run(() => takeSite(offer));
  expect(await take()).toMatchObject({ ok: false });
  expect(await sender.status()).toMatchObject({ name: offer.name });
  restore();

  const send = globalThis.fetch;
  let advanced = false;
  const reconnect = intercept(async (request) => {
    if (!request.url.includes("/deploy/studio-ownership")) return;
    const reply = await send(request);
    advanced ||= reply.ok;
    return new Response(null, { status: 503 });
  });
  expect(await take()).toMatchObject({ ok: false });
  reconnect();
  expect(advanced).toBe(true);
  expect(await sender.assignment({ ownership: 0 })).toMatchObject({ until: null });
  expect(await sender.assignment({ ownership: 1 })).toBeNull();
  expect(await take()).toMatchObject({ ok: true });
  expect(await sender.assignment({ ownership: 1 })).toMatchObject({
    organizationId: recipient.organizationId,
  });
});

const setup = ({ visitor, params }: Invited) =>
  visitor.run(() => openStudioSetup({ name: params.project }));

type Target = Awaited<ReturnType<typeof setup>>;
type Visitor = Invited["visitor"];
const nominate = (
  visitor: Visitor,
  { name, projectId, ownership }: Target,
  email: string,
  replace: string | null = null,
) => visitor.run(() => nominateStudioOwner({ name, projectId, ownership, email, replace }));

const first = "studio@example.org";
const second = "curator@example.org";

it("lets the receiving organization launch and nominate after a refused first deployment", async () => {
  const sender = await invite("potter");
  const recipient = await invite("guild");
  const { params } = sender;
  const broken = await sender.deploy("broken");
  expect(await sender.status()).toMatchObject({ live: null, refused: { build: broken } });
  const original = await setup(sender);
  await sender.ask((cloud) =>
    cloud.transfer.start({ params, payload: { organization: "Organization of guild" } }),
  );
  const offer = await reviewOffer(recipient, sender);
  const { visitor, ask } = recipient;
  expect(await visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });

  await give(visitor, offer.name, ["releases.deploy"]);
  const build = await upload(ask, params, "mail");
  await ask((cloud) => cloud.project.deploy({ params, payload: sender.saved(build) }));
  await local.advance("0 minutes");
  expect(await nominate(sender.visitor, original, first)).toMatchObject({ ok: false });
  const received = await visitor.run(() => openStudioSetup({ name: offer.name }));
  expect(received.ownership).toBe(1);
  expect(await nominate(visitor, received, second)).toMatchObject({
    ok: true,
    value: { status: "queued" },
  });
});

it("lets an accepted owner without site grants nominate and replace exactly the pending invitation", async () => {
  const site = await invite("print");
  await site.deploy("mail");
  const { visitor } = await join(site, "director@example.com", "owner");
  const target = await visitor.run(() => openStudioSetup({ name: site.params.project }));
  expect(target.studio).toBe("https://print-site--studio.sites.example");
  const sent = await nominate(visitor, target, first);
  expect.assert(sent.ok && sent.value.status === "queued");
  const { id, expiresAt } = sent.value;
  expect(sent.value).toEqual({
    status: "queued",
    id: expect.any(String),
    expiresAt: expect.any(Number),
  });
  expect(await nominate(site.visitor, target, second)).toMatchObject({
    ok: true,
    value: { status: "pending", id, expiresAt },
  });
  const changed = await nominate(visitor, target, second, id);
  expect.assert(changed.ok && changed.value.status === "queued");
  expect(changed.value.id).not.toBe(id);
  expect(await nominate(visitor, target, first, id)).toMatchObject({ ok: false });
  expect(await nominate(visitor, target, first)).toMatchObject({
    value: { status: "pending", id: changed.value.id },
  });
  const deeds = await activity(site);
  expect(deeds.filter((line) => line.what === "studio.nominated" && line.state === "done")).toEqual(
    expect.arrayContaining(
      [first, second].map((about) =>
        expect.objectContaining({ about, by: "director@example.com" }),
      ),
    ),
  );
  expect(deeds).toContainEqual(
    expect.objectContaining({ what: "studio.pending", by: "print@example.com", about: null }),
  );
});

it("gives no nomination rights to an operator, a deployer or a pending owner", async () => {
  const site = await invite("frame");
  await site.deploy("mail");
  const target = await setup(site);
  const member = await join(site, "worker@example.com", "member", ["site.read", "releases.deploy"]);
  const operator = await openInstallation();
  const email = "invited@example.com";
  const invited = await local.visitor({ email });
  expect(
    await site.visitor.run(() =>
      addMember({ organization: site.organizationId, email, role: "owner" }),
    ),
  ).toMatchObject({ ok: true });
  for (const visitor of [member.visitor, operator.visitor, invited]) {
    await expect(visitor.run(() => openStudioSetup({ name: target.name }))).rejects.toSatisfy(
      isNotFound,
    );
    expect(await nominate(visitor, target, second)).toMatchObject({ ok: false });
  }
  expect(await nominate(site.visitor, target, first)).toMatchObject({
    value: { status: "queued" },
  });
});

it("refuses preview-only sites and sites without email, and never reopens an initialized Studio", async () => {
  const site = await invite("drawing");
  const target = await setup(site);
  await showBuild(site, "mail");
  expect(await nominate(site.visitor, target, first)).toMatchObject({ ok: false });
  await site.deploy("one");
  expect(await nominate(site.visitor, target, first)).toMatchObject({
    ok: false,
    message: expect.stringMatching(/email/i),
  });
  await site.deploy("mail");
  await site.setStaff(first);
  expect(await nominate(site.visitor, target, second)).toMatchObject({
    ok: true,
    value: { status: "initialized" },
  });
  expect(await site.isOnStaff(first)).toBe(true);
  expect(await nominate(site.visitor, target, second)).toMatchObject({
    ok: true,
    value: { status: "initialized" },
  });
});

it("rechecks the same owner term after Runtime synchronization and before sending", async () => {
  const site = await invite("etching");
  await site.deploy("mail");
  const { visitor, id } = await join(site, "leaving@example.com", "owner");
  const target = await setup(site);
  const organization = site.organizationId;
  const { members } = await site.visitor.run(() => openOrganization({ id: organization }));
  const owner = members.find(({ accountId }) => accountId === id);
  expect.assert(owner);
  before("/deploy/studio-ownership", async () => {
    for (const role of ["member", "owner"] as const)
      expect(
        await site.visitor.run(() => setRole({ organization, id: owner.id, role })),
      ).toMatchObject({ ok: true });
  });
  expect(await nominate(visitor, target, second)).toMatchObject({ ok: false });
  expect(await nominate(site.visitor, target, first)).toMatchObject({
    value: { status: "queued" },
  });
});

it("recovers after a withdrawal during the Runtime call and fences the new nomination on the next move", async () => {
  const sender = await invite("sculptor");
  const recipient = await invite("museum");
  await sender.deploy("mail");
  const target = await setup(sender);
  expect(await nominate(sender.visitor, target, first)).toMatchObject({
    value: { status: "queued" },
  });
  const offer = async () => {
    expect(
      await sender.visitor.run(() =>
        moveToOrganization({ name: target.name, organization: "Organization of museum" }),
      ),
    ).toMatchObject({ ok: true });
    return reviewOffer(recipient, sender);
  };
  const original = await offer();
  before("/deploy/studio-ownership", async () => {
    expect(await sender.visitor.run(() => keepInOrganization(original))).toMatchObject({
      ok: true,
    });
  });
  expect(await recipient.visitor.run(() => takeSite(original))).toMatchObject({ ok: false });
  expect(await sender.assignment({ ownership: 0 })).toMatchObject({
    organizationId: sender.organizationId,
    until: null,
  });
  expect(await nominate(sender.visitor, target, second)).toMatchObject({
    value: { status: "queued" },
  });
  const replacement = await offer();
  expect(await recipient.visitor.run(() => takeSite(replacement))).toMatchObject({ ok: true });
  expect(await sender.assignment({ ownership: 1 })).toBeNull();
  const moved = await sender.assignment({ ownership: 2 });
  expect(moved).toMatchObject({ organizationId: recipient.organizationId, until: null });
  expect(await sender.assignment({ ownership: 0 })).toMatchObject({ until: moved?.since });
  expect(await nominate(sender.visitor, target, second)).toMatchObject({ ok: false });
  expect(await nominate(recipient.visitor, target, second)).toMatchObject({ ok: false });
  const received = await recipient.visitor.run(() => openStudioSetup({ name: target.name }));
  expect(await nominate(recipient.visitor, received, first)).toMatchObject({
    value: { status: "queued" },
  });
});

it("keeps accepted staff when a common owner moves the site and rejects an earlier form after a move back", async () => {
  const owner = await invite("writer");
  await owner.deploy("mail");
  await owner.setStaff(first);
  const target = await setup(owner);
  const publisher = await invite("publisher");
  const { visitor } = owner;
  const organization = publisher.organizationId;
  expect(
    await publisher.visitor.run(() =>
      addMember({ organization, email: "writer@example.com", role: "owner" }),
    ),
  ).toMatchObject({ ok: true });
  await accept(visitor, organization);
  for (const name of ["publisher", "writer"]) {
    const moved = await visitor.run(() =>
      moveToOrganization({ name: target.name, organization: "Organization of " + name }),
    );
    expect(moved).toMatchObject({ ok: true, value: { hasMoved: true } });
  }
  expect(await nominate(visitor, target, second)).toMatchObject({ ok: false });
  expect(await nominate(visitor, await setup(owner), second)).toMatchObject({
    value: { status: "initialized" },
  });
  expect(await owner.isOnStaff(first)).toBe(true);
});

it("finishes closing old data access after an interrupted cleanup", async () => {
  const sender = await invite("drafter");
  const recipient = await invite("printer");
  await sender.deploy("mail");
  const { params, ask } = sender;
  const { url, headers } = await ask((cloud) => cloud.data.openBackupDoor({ params }));
  const backup = async () => (await fetch(url + "/deploy/backup", { headers })).status;
  expect(await backup()).toBe(200);
  await ask((cloud) =>
    cloud.transfer.start({ params, payload: { organization: "Organization of printer" } }),
  );
  const offer = await reviewOffer(recipient, sender);
  const restore = intercept(({ method, url }) =>
    method === "DELETE" && decodeURIComponent(url).includes("/deployers/")
      ? new Response("Unavailable", { status: 503 })
      : undefined,
  );
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  restore();
  const moved = await sender.assignment({ ownership: 1 });
  expect(moved).toMatchObject({ organizationId: recipient.organizationId, until: null });
  expect(await backup()).toBe(200);
  await local.advance("1 minute");
  expect(await backup()).toBe(404);
  expect(await sender.assignment({ ownership: 1 })).toMatchObject({
    since: moved?.since,
    until: null,
  });
});

it("keeps a queued nomination when a simultaneous move cannot acquire the project", async () => {
  const sender = await invite("designer");
  const recipient = await invite("agency");
  await sender.deploy("mail");
  const target = await setup(sender);
  await sender.ask((cloud) =>
    cloud.transfer.start({
      params: sender.params,
      payload: { organization: "Organization of agency" },
    }),
  );
  const offer = await reviewOffer(recipient, sender);
  before("/deploy/first-owner", async () => {
    expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: false });
  });
  const sent = await nominate(sender.visitor, target, first);
  expect.assert(sent.ok && sent.value.status === "queued");
  expect(await nominate(sender.visitor, target, second)).toMatchObject({
    value: { status: "pending", id: sent.value.id },
  });
});

it("lets a current owner resume the same offer after the first recipient loses authority during the move", async () => {
  const sender = await invite("press");
  const recipient = await invite("library");
  const colleague = await join(recipient, "librarian@example.com", "owner");
  const { visitor, organizationId: organization } = recipient;
  const { members } = await visitor.run(() => openOrganization({ id: organization }));
  const owner = members.find(({ accountId }) => accountId === recipient.accountId);
  expect.assert(owner);
  await sender.deploy("mail");
  expect(await nominate(sender.visitor, await setup(sender), first)).toMatchObject({
    value: { status: "queued" },
  });
  await sender.ask((cloud) =>
    cloud.transfer.start({
      params: sender.params,
      payload: { organization: "Organization of library" },
    }),
  );
  const offer = await reviewOffer(recipient, sender);
  before("/deploy/studio-ownership", async () => {
    expect(
      await colleague.visitor.run(() => setRole({ organization, id: owner.id, role: "member" })),
    ).toMatchObject({ ok: true });
  });
  expect(await visitor.run(() => takeSite(offer))).toMatchObject({ ok: false });
  expect(await sender.status()).toMatchObject({ name: offer.name });
  expect(await sender.assignment({ ownership: 1 })).toBeNull();
  const resume = () => colleague.visitor.run(() => takeSite(offer));
  expect(await resume()).toMatchObject({ ok: true });
  const target = await colleague.visitor.run(() => openStudioSetup({ name: offer.name }));
  expect(target.ownership).toBe(1);
  const sent = await nominate(colleague.visitor, target, second);
  expect.assert(sent.ok && sent.value.status === "queued");
  expect(await resume()).toMatchObject({ ok: false });
  expect(await nominate(colleague.visitor, target, first)).toMatchObject({
    value: { status: "pending", id: sent.value.id },
  });
});

it.each(["unavailable", "unreadable"])(
  "activates the new email settings after the switch is interrupted and source is %s",
  async (outage) => {
    const site = await invite(`mail-${outage}`);
    await site.deploy("one");
    before("/deploy/activate", async () => {
      throw new TypeError("Connection reset");
    });
    const build = await site.deploy("mail");
    expect(await site.page()).toBe("mail");

    const recover = intercept(({ url }) => {
      if (!url.includes("/commit/")) return;
      return outage === "unreadable"
        ? new Response("No answer")
        : Response.json(
            { success: false, errors: [{ code: 10000, message: "Unavailable" }] },
            { status: 503, headers: { "Retry-After": "120" } },
          );
    });
    await local.advance("1 minute");
    expect.soft(await site.status()).toMatchObject({
      working: expect.stringMatching(/source/iu),
      refused: null,
    });

    recover();
    await local.advance("5 minutes");
    expect.soft(await site.status()).toMatchObject({
      live: { release: 2, build },
      working: null,
      refused: null,
    });
    // Only the second release can send an invitation, even though visitors already see its page.
    expect(await nominate(site.visitor, await setup(site), first)).toMatchObject({
      ok: true,
      value: { status: "queued" },
    });
  },
);
