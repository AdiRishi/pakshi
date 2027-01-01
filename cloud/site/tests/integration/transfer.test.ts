import { DeployKeyRefused, NoProject, Refused } from "@repo/cloud-contract";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { readDeeds } from "../../src/pages/installation";
import {
  addMember,
  endOrganization,
  openOrganization,
  rename,
  setRole,
} from "../../src/pages/people";
import { addDeployKey } from "../../src/pages/settings";
import {
  declineSite,
  keepInOrganization,
  openOffer,
  openSite,
  takeSite,
} from "../../src/pages/site";
import { projectUsage } from "../../src/projects/ownership";
import { site } from "../../src/site";
import {
  accept,
  commandOf,
  grant,
  invite,
  type Invited,
  join,
  local,
  openInstallation,
  outside,
  reviewOffer,
  upload,
} from "../cloud";

const moveTo = ({ ask, params }: Invited, name: string) =>
  ask((cloud) =>
    cloud.transfer.start({ params, payload: { organization: `Organization of ${name}` } }),
  );
const status = ({ ask }: Pick<Invited, "ask">, { params }: Invited) =>
  ask((cloud) => cloud.project.status({ params }));

it("keeps the live site and ends the old organization's access when the receiving owner accepts", async () => {
  const [carl, emma, ben] = [await invite("carl"), await invite("emma"), await invite("ben")];
  await carl.deploy("one");
  const build = await carl.upload("two");
  const { params } = carl;
  const preview = await carl.ask((cloud) => cloud.project.preview({ params, payload: { build } }));

  expect((await fetch(preview.address)).status).toBe(200);
  const { url, hasMoved } = await moveTo(carl, "emma");
  expect(hasMoved).toBe(false);
  await local.advance("0 minutes");
  const email = (await local.emails()).findLast(({ to }) => to === "emma@example.com");
  expect(email?.text).toContain(url);
  await expect(status(emma, carl)).rejects.toThrow(NoProject);
  const reviewed = await reviewOffer(emma, carl);
  expect(await ben.visitor.run(() => takeSite(reviewed))).toMatchObject({ ok: false });
  expect(await status(carl, carl)).toMatchObject({ name: "carl-site" });

  const key = await carl.visitor.run(() => addDeployKey({ name: params.project, keyName: "CI" }));
  if (!key.ok) throw new Error(key.message);
  const ci = commandOf(await local.visitor(), key.value);
  expect(await status({ ask: ci }, carl)).toMatchObject({ name: "carl-site" });
  expect(await emma.visitor.run(() => takeSite(reviewed))).toMatchObject({ ok: true });
  await expect(status(emma, carl)).rejects.toThrow(NoProject);
  await grant(emma, emma.accountId, "site.read", params.project);
  expect(await status(emma, carl)).toMatchObject({ live: { release: 1 } });
  await expect(status(carl, carl)).rejects.toThrow(NoProject);
  await expect(status({ ask: ci }, carl)).rejects.toThrow(DeployKeyRefused);
  expect((await fetch(preview.address)).status).toBe(404);
  expect(await carl.assignment({ ownership: 0 })).toMatchObject({
    organizationId: carl.organizationId,
    until: expect.any(Date),
  });
  await expect(
    carl.ask((cloud) => cloud.project.endPreview({ params: { ...params, preview: preview.id } })),
  ).rejects.toThrow(NoProject);
  expect(await carl.page()).toBe("one");
  await local.advance("0 minutes");
  const told = (await local.emails()).findLast(({ to }) => to === "carl@example.com");
  expect(told?.text).toContain("to Organization of emma");
});

it("keeps both owners' usage periods after deleting the old organization and rolling back a release", async () => {
  const { visitor: admin } = await openInstallation();
  const sender = await invite("garden");
  const recipient = await invite("nursery");
  const { params } = sender;
  await sender.deploy("one");
  const before = await admin.run(async () => site.now());
  await sender.deploy("two");
  await moveTo(sender, "nursery");
  const offer = await reviewOffer(recipient, sender);
  await local.advance("2 minutes");
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  expect(await admin.run(() => endOrganization({ id: sender.organizationId }))).toMatchObject({
    ok: true,
  });
  await grant(recipient, recipient.accountId, "releases.rollback", params.project);
  await recipient.ask((cloud) => cloud.project.rollBack({ params, payload: { release: 1 } }));
  await local.advance("0 minutes");
  expect(await sender.page()).toBe("one");

  const after = await admin.run(async () => site.now());
  expect(await sender.assignment({ at: after })).toMatchObject({
    organizationId: recipient.organizationId,
    ownership: 1,
  });
  expect(await sender.assignment({ at: before })).toMatchObject({
    organizationId: sender.organizationId,
    ownership: 0,
  });
});

it("checks a late usage stamp against the owner and the whole interval after a move", async () => {
  const sender = await invite("clay");
  const recipient = await invite("pots");
  const { visitor } = await openInstallation();
  const since = await visitor.run(async () => site.now().getTime());
  await local.advance("1 minute");
  await moveTo(sender, "pots");
  const offer = await reviewOffer(recipient, sender);
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  const assignment = await sender.assignment({ ownership: 0 });
  expect.assert(assignment?.until);
  const until = assignment.until.getTime();
  const scope = {
    installation: "public",
    projectId: sender.projectId,
    organizationId: sender.organizationId,
    ownership: 0,
    previewId: null,
  };
  const first = { ...scope, producer: "search", since, until } as const;
  const check = (period: Parameters<typeof projectUsage>[0]) =>
    visitor.run(() => projectUsage(period));
  expect(await check(first)).toMatchObject({ scope, since, until });
  expect(await check({ ...first, until: until + 1 })).toMatchObject({ scope: null });
  expect(await check({ ...first, organizationId: recipient.organizationId })).toMatchObject({
    scope: null,
  });
  const next = { ...scope, ownership: 1, organizationId: recipient.organizationId };
  expect(await check({ ...first, ...next })).toMatchObject({ scope: null });
  expect(await check({ ...first, ...next, since: until, until: until + 1 })).toMatchObject({
    scope: next,
  });
});

it("keeps the main domain and staff with a live site without sharing the recipient's grants", async () => {
  const sender = await invite("museum");
  const recipient = await invite("gallery");
  const { params } = sender;
  const build = await sender.deploy("one");
  await recipient.deploy("two");
  const curator = "curator@example.com";
  await sender.setStaff(curator);

  const hostname = "www.museum.example";
  const connect = ({ ask, params }: Invited) =>
    ask((cloud) =>
      cloud.domains.connect({ params: { ...params, hostname }, payload: { main: true } }),
    );
  const { records } = await connect(sender);
  await outside({ records: records.filter(({ type }) => type === "TXT") });
  await connect(sender);
  await outside({ hostnames: "active" });
  expect(await connect(sender)).toMatchObject({ state: "ready", main: true });
  await local.advance("0 minutes");
  await expect(connect(recipient)).rejects.toThrow(Refused);

  expect(await moveTo(sender, "gallery")).toMatchObject({ hasMoved: false });
  const offer = await reviewOffer(recipient, sender);
  const before = await sender.status();
  expect(before).toMatchObject({ address: "https://www.museum.example", live: { build } });
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  await expect(status(recipient, sender)).rejects.toThrow(NoProject);
  await expect(upload(recipient.ask, params, "two")).rejects.toThrow(NoProject);

  await grant(recipient, recipient.accountId, "site.read", params.project);
  expect(await status(recipient, sender)).toMatchObject({
    address: before.address,
    studio: before.studio,
    live: before.live,
  });
  await grant(recipient, recipient.accountId, "previews.create", params.project);
  const next = await upload(recipient.ask, params, "two");
  const preview = await recipient.ask((cloud) =>
    cloud.project.preview({ params, payload: { build: next } }),
  );
  expect(await (await fetch(preview.address)).json()).toMatchObject({ page: "two" });
  expect(await sender.page()).toBe("one");
  expect(await recipient.status()).toMatchObject({ live: { release: 1 } });
  expect(await recipient.page()).toBe("two");
  expect(await sender.isOnStaff(curator)).toBe(true);
});

it("keeps an offer with its recipient when another organization takes its old name", async () => {
  const { visitor: admin } = await openInstallation();
  const sender = await invite("mira");
  const recipient = await invite("river");
  const other = await invite("lake");
  const original = "Organization of river";
  expect(await moveTo(sender, "river")).toMatchObject({ organization: original, hasMoved: false });
  const offer = await reviewOffer(recipient, sender);
  const changeName = ({ organizationId: id }: Invited, name: string) =>
    admin.run(() => rename({ id, name }));
  expect(await changeName(other, original)).toMatchObject({ ok: false });
  expect(await changeName(recipient, "River Arts")).toMatchObject({ ok: true });
  expect(await changeName(other, original)).toMatchObject({ ok: true });

  expect(await other.visitor.run(() => takeSite(offer))).toMatchObject({ ok: false });
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  await grant(recipient, recipient.accountId, "site.read", offer.name);
  expect(await recipient.visitor.run(() => openSite({ name: offer.name }))).toMatchObject({
    organization: { id: recipient.organizationId, name: "River Arts" },
  });
  const { items } = await admin.run(() => readDeeds({ organization: sender.organizationId }));
  expect(items).toContainEqual(
    expect.objectContaining({
      what: "site.offered",
      project: "mira-site",
      about: original,
    }),
  );
});

it("moves a project at once for whoever owns both organizations", async () => {
  const [fay, gus] = [await invite("fay"), await invite("gus")];
  await gus.visitor.run(() =>
    addMember({ organization: gus.organizationId, email: "fay@example.com", role: "owner" }),
  );
  await accept(fay.visitor, gus.organizationId);
  expect(await moveTo(fay, "gus")).toMatchObject({ hasMoved: true });
  expect(await fay.assignment({ ownership: 1 })).toMatchObject({
    organizationId: gus.organizationId,
    until: null,
  });
  await expect(status(gus, fay)).rejects.toThrow(NoProject);
  await expect(moveTo(fay, "nobody")).rejects.toThrow("no organization called");
});

it("rejects a withdrawn offer even when the same owner offers it to the same organization again", async () => {
  const [hal, ivy] = [await invite("hal"), await invite("ivy")];
  await moveTo(hal, "ivy");
  const original = await reviewOffer(ivy, hal);
  const { offer } = await hal.visitor.run(() => openSite({ name: original.name }));
  if (!offer) throw new Error("No offer to withdraw.");
  const withdraw = () =>
    hal.visitor.run(() => keepInOrganization({ name: original.name, offerId: offer.id }));
  expect(await withdraw()).toMatchObject({ ok: true });

  await moveTo(hal, "ivy");
  const replacement = await reviewOffer(ivy, hal);
  expect(await withdraw()).toMatchObject({ ok: false });
  expect(await ivy.visitor.run(() => takeSite(original))).toMatchObject({ ok: false });
  expect(await ivy.visitor.run(() => takeSite(replacement))).toMatchObject({ ok: true });
  await expect(status(ivy, hal)).rejects.toThrow(NoProject);
});

it("leaves the site with its organization when the receiving owner declines, and tells the sender", async () => {
  const [ida, leo, zed] = [await invite("ida"), await invite("leo"), await invite("zed")];
  await moveTo(ida, "leo");
  const { by, from, organization, live } =
    (await leo.visitor.run(() => openOffer({ name: "ida-site" }))) ?? {};
  expect(live).toBeNull();
  expect({ by, from, organization }).toEqual({
    by: "ida@example.com",
    from: "Organization of ida",
    organization: "Organization of leo",
  });
  const reviewed = await reviewOffer(leo, ida);
  expect(await zed.visitor.run(() => declineSite(reviewed))).toMatchObject({ ok: false });
  expect(await leo.visitor.run(() => declineSite(reviewed))).toMatchObject({ ok: true });
  expect(await leo.visitor.run(() => takeSite(reviewed))).toMatchObject({ ok: false });
  expect(await status(ida, ida)).toMatchObject({ name: "ida-site" });
  await local.advance("0 minutes");
  const told = (await local.emails()).findLast(({ to }) => to === "ida@example.com");
  expect(told?.subject).toBe("Organization of leo declined ida-site");
});

it("lets an owner replace the receiving organization and withdraw the replacement by command", async () => {
  const [raj, eva, mei] = [await invite("raj"), await invite("eva"), await invite("mei")];
  await moveTo(raj, "eva");
  const first = await reviewOffer(eva, raj);
  await moveTo(raj, "mei");
  expect(await eva.visitor.run(() => takeSite(first))).toMatchObject({ ok: false });
  const next = await reviewOffer(mei, raj);
  await raj.ask((cloud) => cloud.transfer.cancel({ params: raj.params }));
  expect(await mei.visitor.run(() => takeSite(next))).toMatchObject({ ok: false });
  expect(await status(raj, raj)).toMatchObject({ name: "raj-site" });
});

it.each(["sender", "recipient"] as const)(
  "keeps the site with its organization if the %s loses the owner role during acceptance",
  async (side) => {
    const sender = await invite(`from-${side}`);
    const recipient = await invite(`to-${side}`);
    await moveTo(sender, `to-${side}`);
    const reviewed = await reviewOffer(recipient, sender);
    const departing = side === "sender" ? sender : recipient;
    await join(departing, `remaining-${side}@example.com`, "owner");
    const { visitor, organizationId } = departing;
    const { members } = await visitor.run(() => openOrganization({ id: organizationId }));
    const owner = members.find(({ accountId }) => accountId === departing.accountId);
    if (!owner) throw new Error("No owner to demote.");

    const update = env.ENGINE.updateUsageOwner;
    using service = vi.spyOn(env.ENGINE, "updateUsageOwner");
    service.mockImplementation(async (who, change) => {
      const result = await update(who, change);
      if (change.kind === "pause") {
        const demoted = await visitor.run(() =>
          setRole({ organization: organizationId, id: owner.id, role: "member" }),
        );
        if (!demoted.ok) throw new Error(demoted.message);
      }
      return result;
    });

    expect(await recipient.visitor.run(() => takeSite(reviewed))).toMatchObject({ ok: false });
    expect(await recipient.visitor.run(() => openOffer({ name: reviewed.name }))).toBeNull();
    expect(await sender.status()).toMatchObject({ name: reviewed.name });
    expect(await sender.assignment({ ownership: 0 })).toMatchObject({
      organizationId: sender.organizationId,
      until: null,
    });
    await expect(status(recipient, sender)).rejects.toThrow(NoProject);
  },
);

it("prevents a delayed acceptance after cleanup has resumed search for the sender", async () => {
  const sender = await invite("books");
  const recipient = await invite("paper");
  await sender.deploy("one");
  const initial = await sender.assignment({ ownership: 0 });
  expect.assert(initial);
  const owner = {
    projectId: sender.projectId,
    ownership: 0,
    organizationId: sender.organizationId,
    since: initial.since,
  };
  await moveTo(sender, "paper");
  const offer = await reviewOffer(recipient, sender);
  const update = env.ENGINE.updateUsageOwner;
  using service = vi.spyOn(env.ENGINE, "updateUsageOwner");
  service.mockImplementationOnce(async (who, change) => {
    const result = await update(who, change);
    await local.advance("2 minutes");
    return result;
  });
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: false });
  expect(await sender.assignment({ ownership: 0 })).toMatchObject({ until: null });
  expect(await sender.visitor.run(() => update(owner, { kind: "register" }))).not.toBeNull();
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  expect(await sender.visitor.run(() => update(owner, { kind: "register" }))).toBeNull();
});

it("applies the committed owner after losing the host connection at the end of a move", async () => {
  const sender = await invite("from-garden");
  const recipient = await invite("to-garden");
  await sender.deploy("one");
  await moveTo(sender, "to-garden");
  const offer = await reviewOffer(recipient, sender);
  const update = env.ENGINE.updateUsageOwner;
  using service = vi.spyOn(env.ENGINE, "updateUsageOwner");
  service.mockImplementation(async (who, change) => {
    if (change.kind === "finish") throw new Error("Unavailable");
    return update(who, change);
  });
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  const current = await sender.assignment({ ownership: 1 });
  expect.assert(current);
  const owner = {
    projectId: sender.projectId,
    ownership: 1,
    organizationId: recipient.organizationId,
    since: current.since,
  };
  const confirm = () => recipient.visitor.run(() => update(owner, { kind: "register" }));
  expect(await confirm()).toBeNull();
  service.mockRestore();
  await local.advance("2 minutes");
  expect(await confirm()).not.toBeNull();
});
