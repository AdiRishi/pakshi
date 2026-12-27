import { NoProject } from "@repo/cloud-contract";
import { expect, it, vi } from "vitest";

import { chooseAdministrator, removeByAddress, removeFromAll } from "../src/pages/people";
import { openSite, readSiteDeeds, takeSite, undoDeletion } from "../src/pages/site";
import { takeOffline } from "../src/projects/wanted";
import { site } from "../src/site";
import {
  before,
  changeAddress,
  invite,
  type Invited,
  join,
  local,
  openInstallation,
  outside,
} from "./cloud";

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

const activity = async ({ visitor, params }: Invited) =>
  (await visitor.run(() => readSiteDeeds({ name: params.project }))).items;

it.each(["before", "during"] as const)(
  "stops a deployment and closes preview and account access when removal is interrupted %s preparation",
  async (when) => {
    const lead = await invite(`prepare-${when}`);
    const { params } = lead;
    await lead.deploy("one");
    const email = `max-${when}@example.com`;
    const max = await join(lead, email, "developer");
    const preview = await lead.upload("shop");
    const { address } = await max.ask((cloud) =>
      cloud.project.preview({ params, payload: { build: preview } }),
    );
    expect((await fetch(address)).status).toBe(200);
    const build = await lead.upload("two");
    if (when === "during") before("/deploy/prepare", () => interruptRemoval(max.id));
    await max.ask((cloud) => cloud.project.deploy({ params, payload: { build } }));
    if (when === "before") await interruptRemoval(max.id);
    await local.advance("0 minutes");
    expect((await findRemoved(email))?.open).toMatchObject({ account: true });

    await local.advance("6 minutes");
    expect(await lead.page()).toBe("one");
    expect((await fetch(address)).status).toBe(404);
    expect(await max.visitor.run(() => site.accounts.current())).toBeNull();
    expect((await findRemoved(email))?.open).toBeNull();
  },
);

it("removes both Studio addresses after an interrupted removal and keeps the other owner", async () => {
  const lead = await invite("former");
  await lead.deploy("one");
  const old = "nia.old@example.com";
  const now = "nia.new@example.com";
  const nia = await join(lead, old, "developer");
  await changeAddress(nia.visitor, now);
  await lead.setStaff(old, now, "owner@example.com");

  await interruptRemoval(nia.id);
  await ada.run(() => site.system.accounts.block(nia.id));
  await local.advance("6 minutes");
  expect((await findRemoved(now))?.open).toBeNull();
  expect(await lead.isOnStaff(old)).toBe(false);
  expect(await lead.isOnStaff(now)).toBe(false);
  expect(await lead.isOnStaff("owner@example.com")).toBe(true);

  await lead.setStaff(old, "owner@example.com");
  await remove(nia.id);
  await local.advance("0 minutes");
  expect(await lead.isOnStaff(old)).toBe(false);
});

it("lets the remaining lead transfer the school after the departing lead's offer lapses", async () => {
  const school = await invite("ceramics");
  const next = await invite("potters");
  const { params } = school;
  await school.deploy("one");
  const eve = await join(school, "eve.school@example.com", "lead");
  const offer = ({ ask }: Pick<Invited, "ask">) =>
    ask((cloud) => cloud.transfer.start({ params, payload: { team: "Team of potters" } }));
  const accept = () =>
    next.visitor.run(() => takeSite({ name: params.project, team: next.teamId }));

  expect(await offer(eve)).toMatchObject({ hasMoved: false });
  expect(await school.visitor.run(() => openSite({ name: params.project }))).toMatchObject({
    offeredTo: "Team of potters",
  });
  await remove(eve.id);
  expect(await accept()).toMatchObject({ ok: false });
  expect(await school.visitor.run(() => openSite({ name: params.project }))).toMatchObject({
    team: { id: school.teamId },
    offeredTo: null,
  });

  await offer(school);
  expect(await accept()).toMatchObject({ ok: true });
  await expect(school.status()).rejects.toThrow(NoProject);
  expect(await next.ask((cloud) => cloud.project.status({ params }))).toMatchObject({
    live: { release: 1 },
  });
  expect(await school.page()).toBe("one");
});

async function pendingRewind(lead: Invited, { ask }: Pick<Invited, "ask"> = lead) {
  await lead.deploy("one");
  const payload = { id: crypto.randomUUID(), to: new Date("2026-12-01T09:00Z") };
  await outside({ history: payload.to });
  const { params } = lead;
  before("/deploy/database/moment", async () => {
    await lead.ask((cloud) => cloud.deletion.start({ params }));
  });
  await ask((cloud) => cloud.data.rewind({ params, payload }));
  return payload.id;
}

async function keepProject(lead: Invited) {
  const result = await lead.visitor.run(() => undoDeletion({ name: lead.params.project }));
  expect(result).toMatchObject({ ok: true });
  await local.advance("6 minutes");
}

it("keeps removal open until the rewind finishes and removes the restored Studio account", async () => {
  const lead = await invite("rewinds");
  const email = "eve.r@example.com";
  const eve = await join(lead, email, "lead");
  const id = await pendingRewind(lead);
  try {
    await local.advance("3 minutes");
    expect((await lead.status()).rewind).toMatchObject({ id, doneAt: null });
    await lead.setStaff(email, "owner@example.com");

    await remove(eve.id);
    await local.advance("6 minutes");
    expect((await findRemoved(email))?.open).toMatchObject({
      account: false,
      studios: [{ name: "rewinds-site", isAskedLater: true }],
    });
    expect(await lead.isOnStaff(email)).toBe(false);
    await lead.setStaff(email, "owner@example.com");
  } finally {
    await keepProject(lead);
  }
  expect((await lead.status()).rewind).toMatchObject({ id, undo: expect.any(Date), problem: null });
  expect((await findRemoved(email))?.open).toBeNull();
  expect(await lead.isOnStaff(email)).toBe(false);
});

it("cancels a departing lead's pending rewind even when the site comes back", async () => {
  const lead = await invite("waits");
  const eve = await join(lead, "eve.w@example.com", "lead");
  const id = await pendingRewind(lead, eve);
  try {
    await remove(eve.id);
    expect((await findRemoved("eve.w@example.com"))?.open).toBeNull();
  } finally {
    await keepProject(lead);
  }
  expect(await lead.page()).toBe("one");
  expect((await lead.status()).rewind).toMatchObject({
    id,
    doneAt: expect.any(Date),
    undo: null,
    problem: expect.any(String),
  });
  expect(await activity(lead)).toContainEqual(
    expect.objectContaining({ what: "data.rewound", state: "failed", by: "eve.w@example.com" }),
  );
});

it("ends previews across teams on administrator removal but leaves them live for a wrong address", async () => {
  const preview = async (name: string) => {
    const lead = await invite(name);
    await lead.deploy("one");
    const build = await lead.upload("two");
    const { address } = await lead.ask((cloud) =>
      cloud.project.preview({ params: lead.params, payload: { build } }),
    );
    return address;
  };
  const kim = await local.visitor({ email: "kim@acme.example" });
  const id = kim.accountId ?? "";
  await ada.run(() => chooseAdministrator({ id, isOne: true }));
  const links = [await preview("everywhere"), await preview("elsewhere")];
  await ada.run(() => removeByAddress({ email: "kmi@acme.example" }));
  await local.advance("6 minutes");
  for (const url of links) expect((await fetch(url)).status).toBe(200);

  await remove(id);
  for (const url of links) expect((await fetch(url)).status).toBe(404);
  expect((await findRemoved("kim@acme.example"))?.open).toBeNull();
});

it("revokes a departing lead's restore key and rechecks former staff when a deployment replaces the restore", async () => {
  const lead = await invite("restores");
  const { params } = lead;
  const former = await join(lead, "former.staff@example.com", "developer");
  await remove(former.id);
  const eve = await join(lead, "eve.k@example.com", "lead");
  const build = await lead.upload("one");
  await eve.ask((cloud) =>
    cloud.data.startRestore({ params, payload: { build, backup: crypto.randomUUID() } }),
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
    expect(await lead.status()).toMatchObject({ restoring: true, live: null });
    await lead.setStaff("former.staff@example.com", "owner@example.com");
  } finally {
    await lead.want(build);
    await local.advance("6 minutes");
  }
  expect(await lead.page()).toBe("one");
  expect(await lead.isOnStaff("former.staff@example.com")).toBe(false);
  expect((await findRemoved("eve.k@example.com"))?.open).toBeNull();
});

it("keeps the live builds after departing developers' deployments are unblocked", async () => {
  const refused = await invite("refused");
  const offline = await invite("offline");
  for (const lead of [refused, offline]) await lead.deploy("one");
  const ann = await join(refused, "ann.l@example.com", "developer");
  const ben = await join(offline, "ben.l@example.com", "developer");
  const shop = await refused.upload("shop");
  await ann.ask((cloud) =>
    cloud.project.deploy({ params: refused.params, payload: { build: shop } }),
  );
  await local.advance("0 minutes");
  expect((await refused.status()).refused).toMatchObject({ build: shop });
  const two = await offline.upload("two");
  const project = await offline.opened();
  before("/deploy/prepare", () => takeOffline(project, ""));
  await ben.ask((cloud) =>
    cloud.project.deploy({ params: offline.params, payload: { build: two } }),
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
