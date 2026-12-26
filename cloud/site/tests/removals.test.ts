import { expect, it } from "vitest";

import { setAdministrator } from "../src/people/members";
import { openProjectFor } from "../src/people/people";
import { removeAddress } from "../src/people/removal";
import { putPreview } from "../src/projects/previews";
import { saveSecrets } from "../src/projects/secrets";
import { cancelDeletion, deleteProject, takeOffline } from "../src/projects/wanted";
import { site } from "../src/site";
import { before, invite, join, local, openInstallation, outside } from "./cloud";

type Lead = Awaited<ReturnType<typeof invite>>;
type Person = Pick<Awaited<ReturnType<typeof join>>, "id">;

const {
  visitor: ada,
  by: asAdministrator,
  remove,
  findRemoved,
  linesAbout,
} = await openInstallation();

/** The first write of a removal, after which the process can end. */
async function writeRemoval({ id }: Person, email: string, { teamId }: Lead) {
  const membership = await site.system.data.memberships.get({ accountId: id, teamId });
  await site.system.batch((data) => {
    if (membership) data.memberships.delete(membership.id, { forever: true });
    data.removals.create({
      person: id,
      name: null,
      addresses: [{ email }],
      accounts: [{ account: id }],
      teams: [{ team: teamId }],
      isEverywhere: false,
      by: "ada@acme.example",
      at: site.now(),
    });
  });
}
const removeAndDie = async (person: Person, email: string, lead: Lead) =>
  ada.run(() => writeRemoval(person, email, lead));

it("finishes a removal whose process ended after its first write", async () => {
  const lead = await invite("crash");
  await lead.deploy("one");
  const max = await join(lead, "max@example.com", "developer");
  const asked = await max.visitor.run(() =>
    openProjectFor({ id: max.id }, lead.params.project, "developer"),
  );
  const { address } = await max.visitor.run(async () =>
    putPreview(asked, { build: await lead.upload("shop") }),
  );
  expect((await fetch(address)).status).toBe(200);
  const build = await lead.upload("two");
  await max.ask((cloud) => cloud.project.deploy({ params: lead.params, payload: { build } }));
  await removeAndDie(max, "max@example.com", lead);
  expect((await findRemoved("max@example.com"))?.open).toMatchObject({ account: true });

  await local.advance("6 minutes");
  expect(await lead.page()).toBe("one");
  expect((await fetch(address)).status).not.toBe(200);
  expect(await max.visitor.run(() => site.accounts.current())).toBeNull();
  expect((await findRemoved("max@example.com"))?.open).toBeNull();
});

it("stops a deployment in the middle of a round, if the removal ended after its first write", async () => {
  const lead = await invite("middle");
  await lead.deploy("one");
  const ann = await join(lead, "ann.m@example.com", "developer");
  const build = await lead.upload("two");
  before("/deploy/prepare", () => writeRemoval(ann, "ann.m@example.com", lead));
  await ann.ask((cloud) => cloud.project.deploy({ params: lead.params, payload: { build } }));
  await local.advance("6 minutes");
  expect(await lead.page()).toBe("one");
  expect((await findRemoved("ann.m@example.com"))?.open).toBeNull();
});

it("takes every address that somebody had off the staff, also if the removal stopped halfway", async () => {
  const lead = await invite("former");
  await lead.deploy("one");
  const [old, now] = ["nia.old@example.com", "nia.new@example.com"];
  const nia = await join(lead, old, "developer");
  const origin = await nia.visitor.run(async () => new URL(site.url("/")).origin);
  const post = (path: `/${string}`, body: Record<string, string>) =>
    nia.visitor.fetch(path, {
      method: "POST",
      body: new URLSearchParams(body),
      headers: { Origin: origin },
    });
  await post("/pakshi/account/email", { email: now });
  await local.advance("0 minutes");
  const code = /\d{4} \d{4}/u.exec(
    (await local.emails()).findLast(({ to }) => to === now)?.text ?? "",
  )?.[0];
  await post("/pakshi/account/email/code", { email: now, code: code ?? "" });
  await lead.setStaff(old, "owner@example.com");

  await removeAndDie(nia, now, lead);
  // The block was the last thing that the process did.
  await ada.run(() => site.system.accounts.block(nia.id));
  await local.advance("6 minutes");
  expect((await findRemoved(now))?.open).toBeNull();
  expect(await lead.isOnStaff(old)).toBe(false);

  // Somebody has let them into the Studio again, and an administrator presses the button once more.
  await lead.setStaff(old);
  await remove(nia.id);
  await local.advance("0 minutes");
  expect(await lead.isOnStaff(old)).toBe(false);
});

it("asks a project whose rewind waits, and doesn't call it done before the rewind is over", async () => {
  const lead = await invite("rewinds");
  await lead.deploy("one");
  const earlier = new Date("2026-12-01T09:00Z");
  await outside({ history: earlier });
  const eve = await join(lead, "eve.r@example.com", "lead");
  const asked = await lead.opened();
  // Somebody takes the records back and deletes the project in the same moment.
  before("/deploy/database/moment", async () => {
    await lead.visitor.run(() => deleteProject(asked));
  });
  const payload = { id: crypto.randomUUID(), to: earlier };
  await lead.ask((cloud) => cloud.data.rewind({ params: lead.params, payload }));
  await local.advance("3 minutes");
  expect((await lead.record())?.rewindId).toBe(payload.id);
  await lead.setStaff("eve.r@example.com", "owner@example.com");

  await remove(eve.id);
  await local.advance("6 minutes");
  expect((await findRemoved("eve.r@example.com"))?.open).toMatchObject({
    account: false,
    studios: [{ name: "rewinds-site", isAskedLater: true }],
  });

  // Somebody brings it back, and with the earlier records she is there again.
  before("/deploy/staff/remove", async () => {
    await lead.setStaff("eve.r@example.com", "owner@example.com");
  });
  const project = await lead.opened();
  await lead.visitor.run(() => cancelDeletion(project));
  await local.advance("6 minutes");
  expect((await findRemoved("eve.r@example.com"))?.open).toBeNull();
  expect(await lead.isOnStaff("eve.r@example.com")).toBe(false);
});

it("never takes records back later that somebody asked for who was removed since", async () => {
  const lead = await invite("waits");
  await lead.deploy("one");
  const earlier = new Date("2026-12-01T09:00Z");
  await outside({ history: earlier });
  const eve = await join(lead, "eve.w@example.com", "lead");
  const asked = await lead.opened();
  before("/deploy/database/moment", async () => {
    await lead.visitor.run(() => deleteProject(asked));
  });
  const payload = { id: crypto.randomUUID(), to: earlier };
  await eve.ask((cloud) => cloud.data.rewind({ params: lead.params, payload }));
  await remove(eve.id);
  await local.advance("0 minutes");
  expect((await findRemoved("eve.w@example.com"))?.open).toBeNull();

  await lead.visitor.run(() => cancelDeletion(asked));
  await local.advance("3 minutes");
  expect(await lead.page()).toBe("one");
  expect((await lead.status()).rewind).toMatchObject({
    id: payload.id,
    undo: null,
    problem: expect.stringContaining("was removed before it began"),
  });
  expect(await linesAbout(lead)).toContain(
    "Began to take the records of waits-site back to an earlier time, and it wasn't finished (eve.w@example.com)",
  );
});

it("ends the previews of every team when an administrator is removed, and of none for a wrong address", async () => {
  const lead = await invite("everywhere");
  await lead.deploy("one");
  const show = async () => {
    const project = await lead.opened();
    const build = await lead.upload("two");
    return (await lead.visitor.run(() => putPreview(project, { build }))).address;
  };
  const kim = await local.visitor({ email: "kim@acme.example" });
  const by = await asAdministrator();
  await ada.run(() => setAdministrator(by, kim.accountId ?? "", true));
  const first = await show();
  await ada.run(() => removeAddress(by, "kmi@acme.example"));
  await local.advance("6 minutes");
  expect((await fetch(first)).status).toBe(200);

  await remove(kim.accountId ?? "");
  await local.advance("0 minutes");
  expect((await fetch(first)).status).not.toBe(200);
  expect((await findRemoved("kim@acme.example"))?.open).toBeNull();
});

it("asks a project whose restore somebody cut short with a deployment", async () => {
  const lead = await invite("cutshort");
  const { ask, params, projectId } = lead;
  const eve = await join(lead, "eve.c@example.com", "developer");
  await remove(eve.id);
  await local.advance("6 minutes");
  const build = await lead.upload("one");
  await ask((cloud) =>
    cloud.data.startRestore({ params, payload: { build, backup: crypto.randomUUID() } }),
  );
  await local.advance("6 minutes");
  // The backup has her on the staff, and the command ended before it was done.
  await lead.setStaff("eve.c@example.com", "owner@example.com");
  await lead.want(build);
  await local.advance("6 minutes");
  expect((await lead.record())?.id).toBe(projectId);
  expect(await lead.isOnStaff("eve.c@example.com")).toBe(false);
});

it("ends the key with which somebody restores a project", async () => {
  const lead = await invite("restores");
  const eve = await join(lead, "eve.k@example.com", "lead");
  const build = await lead.upload("one");
  const { params } = lead;
  await eve.ask((cloud) =>
    cloud.data.startRestore({ params, payload: { build, backup: crypto.randomUUID() } }),
  );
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
  await local.advance("0 minutes");
  expect(await write()).toBe(404);
  expect((await findRemoved("eve.k@example.com"))?.open?.studios).toContainEqual({
    name: "restores-site",
    isAskedLater: true,
  });
});

it("never puts online later what somebody began who was removed since", async () => {
  const [refused, offline] = [await invite("refused"), await invite("offline")];
  for (const lead of [refused, offline]) await lead.deploy("one");
  const [ann, ben] = [
    await join(refused, "ann.l@example.com", "developer"),
    await join(offline, "ben.l@example.com", "developer"),
  ];
  const shop = await refused.upload("shop");
  await ann.ask((cloud) =>
    cloud.project.deploy({ params: refused.params, payload: { build: shop } }),
  );
  await local.advance("0 minutes");
  expect((await refused.status()).refused).not.toBeNull();
  const two = await offline.upload("two");
  const open = await offline.opened();
  before("/deploy/prepare", () => takeOffline(open, ""));
  await ben.ask((cloud) =>
    cloud.project.deploy({ params: offline.params, payload: { build: two } }),
  );
  await local.advance("1 minute");

  await remove(ann.id);
  await remove(ben.id);
  await local.advance("6 minutes");
  const secret = { name: "WEATHER_KEY", value: "x", reader: "site" } as const;
  const project = await refused.opened();
  await refused.visitor.run(() => saveSecrets(project, [secret]));
  await offline.bringBack();
  await local.advance("6 minutes");
  expect([await refused.page(), await offline.page()]).toEqual(["one", "one"]);
  expect(await linesAbout(refused)).toContain(
    "Began to deploy refused-site, and it wasn't finished (ann.l@example.com)",
  );

  // A colleague can deploy the same build, and is then the one who did it.
  await refused.want(shop);
  await local.advance("1 minute");
  expect(await refused.page()).toBe("shop");
  expect((await linesAbout(refused))[0]).toBe("Deployed refused-site (refused@example.com)");
});
