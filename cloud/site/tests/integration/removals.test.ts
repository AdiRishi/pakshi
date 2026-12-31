import { expect, it, vi } from "vitest";

import { chooseAdministrator, removeByAddress, removeFromAll } from "../../src/pages/people";
import { openSite, takeSite, undoDeletion } from "../../src/pages/site";
import { takeOffline } from "../../src/projects/wanted";
import { site } from "../../src/site";
import {
  activity,
  before,
  changeAddress,
  grant,
  invite,
  type Invited,
  join,
  local,
  openInstallation,
  outside,
  reviewOffer,
} from "../cloud";

const { visitor: ada, remove, findRemoved } = await openInstallation();

async function interruptRemoval(id: string) {
  const batch = site.system.batch.bind(site.system);
  const lost = new Error("The Runtime response was lost");
  using reply = vi.spyOn(site.system, "batch");
  reply.mockImplementationOnce(async (write) => {
    await batch(write);
    throw lost;
  });
  await expect(ada.run(() => removeFromAll({ id }))).rejects.toThrow(lost);
}

it.each(["before", "during"] as const)(
  "stops a deployment and closes preview and account access when removal is interrupted %s preparation",
  async (when) => {
    const owner = await invite(`prepare-${when}`);
    const { params } = owner;
    await owner.deploy("one");
    const email = `max-${when}@example.com`;
    const max = await join(owner, email, "member", ["previews.create", "releases.deploy"]);
    const preview = await owner.upload("shop");
    const { address } = await max.ask((cloud) =>
      cloud.project.preview({ params, payload: { build: preview } }),
    );
    expect((await fetch(address)).status).toBe(200);
    const build = await owner.upload("two");
    if (when === "during") before("/deploy/prepare", () => interruptRemoval(max.id));
    await max.ask((cloud) => cloud.project.deploy({ params, payload: owner.saved(build) }));
    if (when === "before") await interruptRemoval(max.id);
    await local.advance("0 minutes");
    expect((await findRemoved(email))?.open).toMatchObject({ account: true });

    await local.advance("6 minutes");
    expect(await owner.page()).toBe("one");
    expect((await fetch(address)).status).toBe(404);
    expect(await max.visitor.run(() => site.accounts.current())).toBeNull();
    expect((await findRemoved(email))?.open).toBeNull();
  },
);

it("removes both Studio addresses after an interrupted removal and keeps the other owner", async () => {
  const owner = await invite("former");
  await owner.deploy("one");
  const old = "nia.old@example.com";
  const now = "nia.new@example.com";
  const nia = await join(owner, old, "member");
  await changeAddress(nia.visitor, now);
  await owner.setStaff(old, now, "owner@example.com");

  await interruptRemoval(nia.id);
  await ada.run(() => site.system.accounts.block(nia.id));
  await local.advance("6 minutes");
  expect((await findRemoved(now))?.open).toBeNull();
  expect(await owner.isOnStaff(old)).toBe(false);
  expect(await owner.isOnStaff(now)).toBe(false);
  expect(await owner.isOnStaff("owner@example.com")).toBe(true);

  await owner.setStaff(old, "owner@example.com");
  await remove(nia.id);
  await local.advance("0 minutes");
  expect(await owner.isOnStaff(old)).toBe(false);
});

it("lets the remaining owner transfer the school after the departing owner's offer lapses", async () => {
  const school = await invite("ceramics");
  const next = await invite("potters");
  const { params } = school;
  await school.deploy("one");
  const eve = await join(school, "eve.school@example.com", "owner");
  const offer = ({ ask }: Pick<Invited, "ask">) =>
    ask((cloud) =>
      cloud.transfer.start({ params, payload: { organization: "Organization of potters" } }),
    );

  expect(await offer(eve)).toMatchObject({ hasMoved: false });
  const original = await reviewOffer(next, school);
  const overview = () => school.visitor.run(() => openSite({ name: params.project }));
  expect((await overview()).offer?.organization).toBe("Organization of potters");
  await remove(eve.id);
  expect(await next.visitor.run(() => takeSite(original))).toMatchObject({ ok: false });
  expect(await overview()).toMatchObject({
    organization: { id: school.organizationId },
    offer: null,
  });

  await offer(school);
  const replacement = await reviewOffer(next, school);
  expect(await next.visitor.run(() => takeSite(replacement))).toMatchObject({ ok: true });
});

async function pendingRewind(owner: Invited, { ask }: Pick<Invited, "ask"> = owner) {
  await owner.deploy("one");
  const payload = { id: crypto.randomUUID(), to: new Date("2026-12-01T09:00Z") };
  await outside({ history: payload.to });
  const { params } = owner;
  before("/deploy/database/moment", async () => {
    await owner.ask((cloud) => cloud.deletion.start({ params }));
  });
  await ask((cloud) => cloud.data.rewind({ params, payload }));
  return payload.id;
}

async function keepProject(owner: Invited) {
  const result = await owner.visitor.run(() => undoDeletion({ name: owner.params.project }));
  expect(result).toMatchObject({ ok: true });
  await local.advance("6 minutes");
}

it("keeps removal open until the rewind finishes and removes the restored Studio account", async () => {
  const owner = await invite("rewinds");
  const email = "eve.r@example.com";
  const eve = await join(owner, email, "owner");
  const id = await pendingRewind(owner);
  try {
    await local.advance("3 minutes");
    expect((await owner.status()).rewind).toMatchObject({ id, doneAt: null });
    await owner.setStaff(email, "owner@example.com");

    await remove(eve.id);
    await local.advance("6 minutes");
    expect((await findRemoved(email))?.open).toMatchObject({
      account: false,
      studios: [{ name: "rewinds-site", isAskedLater: true }],
    });
    expect(await owner.isOnStaff(email)).toBe(false);
    await owner.setStaff(email, "owner@example.com");
  } finally {
    await keepProject(owner);
  }
  expect((await owner.status()).rewind).toMatchObject({
    id,
    undo: expect.any(Date),
    problem: null,
  });
  expect((await findRemoved(email))?.open).toBeNull();
  expect(await owner.isOnStaff(email)).toBe(false);
});

it("cancels a departing owner's pending rewind even when the site comes back", async () => {
  const owner = await invite("waits");
  const eve = await join(owner, "eve.w@example.com", "owner", ["data.rewind"]);
  const id = await pendingRewind(owner, eve);
  try {
    await remove(eve.id);
    expect((await findRemoved("eve.w@example.com"))?.open).toBeNull();
  } finally {
    await keepProject(owner);
  }
  expect(await owner.page()).toBe("one");
  expect((await owner.status()).rewind).toMatchObject({
    id,
    doneAt: expect.any(Date),
    undo: null,
    problem: expect.any(String),
  });
  expect(await activity(owner)).toContainEqual(
    expect.objectContaining({ what: "data.rewound", state: "failed", by: "eve.w@example.com" }),
  );
});

it("cancels an unstarted rewind after its permission is replaced", async () => {
  const owner = await invite("delayed-rewind");
  const member = await join(owner, "delay@example.com", "member");
  const revoke = await grant(owner, member.id, "data.rewind");
  const id = await pendingRewind(owner, member);
  await revoke();
  await grant(owner, member.id, "data.rewind");
  await keepProject(owner);
  expect((await owner.status()).rewind).toMatchObject({
    id,
    doneAt: expect.any(Date),
    undo: null,
    problem: expect.any(String),
  });
});

it("ends previews across organizations on administrator removal but leaves them live for a wrong address", async () => {
  const preview = async (name: string) => {
    const owner = await invite(name);
    await owner.deploy("one");
    const build = await owner.upload("two");
    const { address } = await owner.ask((cloud) =>
      cloud.project.preview({ params: owner.params, payload: { build } }),
    );
    return address;
  };
  const kim = await local.visitor({ email: "kim@acme.example" });
  const id = kim.accountId ?? "";
  await ada.run(() => chooseAdministrator({ id, isOne: true }));
  const links = [await preview("everywhere"), await preview("elsewhere")];
  const result = await ada.run(() => removeByAddress({ email: "kmi@acme.example" }));
  expect(result).toMatchObject({ ok: true });
  await local.advance("6 minutes");
  for (const url of links) expect((await fetch(url)).status).toBe(200);

  await remove(id);
  for (const url of links) expect((await fetch(url)).status).toBe(404);
  expect((await findRemoved("kim@acme.example"))?.open).toBeNull();
});

it("revokes a departing owner's restore key and rechecks former staff when a deployment replaces the restore", async () => {
  const owner = await invite("restores");
  const { params } = owner;
  const former = await join(owner, "former.staff@example.com", "member");
  await remove(former.id);
  const eve = await join(owner, "eve.k@example.com", "owner", ["data.restore"]);
  const build = await owner.upload("one");
  await eve.ask((cloud) =>
    cloud.data.startRestore({
      params,
      payload: { ...owner.saved(build), backup: crypto.randomUUID() },
    }),
  );
  try {
    await local.advance("0 minutes");
    const { url, headers } = await eve.ask((cloud) => cloud.data.openRestoreDoor({ params }));
    const write = async () => {
      const answer = await fetch(`${url}/deploy/database`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ batch: [{ sql: "SELECT 1" }] }),
      });
      return answer.status;
    };
    expect(await write()).toBe(200);
    await remove(eve.id);
    expect(await write()).toBe(404);
    expect((await findRemoved("eve.k@example.com"))?.open?.studios).toEqual([
      { name: "restores-site", isAskedLater: true },
    ]);
    expect(await owner.status()).toMatchObject({ restoring: true, live: null });
    await owner.setStaff("former.staff@example.com", "owner@example.com");
  } finally {
    await owner.want(build);
    await local.advance("6 minutes");
  }
  expect(await owner.page()).toBe("one");
  expect(await owner.isOnStaff("former.staff@example.com")).toBe(false);
  expect((await findRemoved("eve.k@example.com"))?.open).toBeNull();
});

it("keeps the live builds after departing developers' deployments are unblocked", async () => {
  const refused = await invite("refused");
  const offline = await invite("offline");
  for (const owner of [refused, offline]) await owner.deploy("one");
  const ann = await join(refused, "ann.l@example.com", "member", ["releases.deploy"]);
  const ben = await join(offline, "ben.l@example.com", "member", ["releases.deploy"]);
  const shop = await refused.upload("shop");
  await ann.ask((cloud) =>
    cloud.project.deploy({ params: refused.params, payload: refused.saved(shop) }),
  );
  await local.advance("0 minutes");
  expect((await refused.status()).refused).toMatchObject({ build: shop });
  const two = await offline.upload("two");
  const project = await offline.opened();
  before("/deploy/prepare", () => takeOffline(project, ""));
  await ben.ask((cloud) =>
    cloud.project.deploy({ params: offline.params, payload: offline.saved(two) }),
  );
  await local.advance("1 minute");
  expect(await offline.page()).toBeNull();

  await remove(ann.id);
  await remove(ben.id);
  await local.advance("6 minutes");
  await refused.ask((cloud) =>
    cloud.secrets.set({
      params: { ...refused.params, name: "WEATHER_KEY" },
      payload: { value: "x", reader: "site" },
    }),
  );
  await offline.bringBack();
  await local.advance("6 minutes");
  expect(await refused.page()).toBe("one");
  expect(await offline.page()).toBe("one");
  expect(await activity(refused)).toContainEqual(
    expect.objectContaining({ what: "site.deployed", state: "failed", by: "ann.l@example.com" }),
  );

  await refused.want(shop);
  await local.advance("1 minute");
  expect(await refused.page()).toBe("shop");
  expect((await activity(refused))[0]).toMatchObject({
    what: "site.deployed",
    state: "done",
    by: "refused@example.com",
  });
});
