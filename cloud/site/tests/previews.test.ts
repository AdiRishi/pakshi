import { expect, it } from "vitest";

import { addKey, endKey, listKeys } from "../src/command/keys";
import { findDifferences } from "../src/installation/reconcile";
import { tryRuntime } from "../src/installation/upgrades";
import { addToTeam, leaveTeam, listMembers } from "../src/people/members";
import { openTeamFor } from "../src/people/people";
import { dropPreview } from "../src/projects/previews";
import { site } from "../src/site";
import {
  before,
  invite,
  type Invited,
  local,
  openInstallation,
  openRuntime,
  outside,
  publish,
} from "./cloud";

const show = async ({ ask, params, upload }: Invited, page: "one" | "two" | "broken") => {
  const build = await upload(page);
  return ask((cloud) => cloud.project.preview({ params, payload: { build } }));
};
const end = ({ ask, params }: Invited) => ask((cloud) => cloud.project.endPreview({ params }));
/** What somebody reads who has the link. */
const read = async (address: string) => {
  const answer = await fetch(address);
  return answer.ok ? (await answer.json()).page : null;
};
/** A week is too long for a test, because the clock stops for every job. */
const letItsTimePass = async ({ visitor, projectId }: Invited) => {
  await visitor.run(() =>
    site.system.data.projects.update(projectId, {
      previewUntil: new Date(site.now().getTime() + 60_000),
    }),
  );
  await local.advance("6 minutes");
};

it("shows a build to whoever has the link, and puts the same one online", async () => {
  const una = await invite("una");
  await expect(show(una, "two")).rejects.toThrow("Deploy it first");
  await una.deploy("one");

  const { address, until } = await show(una, "two");
  expect(Math.round((until.getTime() - Date.now()) / 86_400_000)).toBe(7);
  expect([await read(address), await una.page()]).toEqual(["two", "one"]);
  const { preview } = await una.status();
  expect(preview).toEqual({ address, until, build: expect.any(String) });

  await una.want(preview?.build ?? "");
  await local.advance("0 minutes");
  expect(await una.page()).toBe("two");
  await end(una);
  expect(await read(address)).toBeNull();
  expect((await una.status()).preview).toBeNull();
});

it("ends a preview after its week, and with the project", async () => {
  const wim = await invite("wim");
  await wim.deploy("one");
  const first = await show(wim, "two");
  await letItsTimePass(wim);
  expect([await read(first.address), (await wim.status()).preview]).toEqual([null, null]);

  const second = await show(wim, "two");
  await wim.takeOffline();
  expect([await read(second.address), (await wim.status()).preview]).toEqual([null, null]);
  await wim.bringBack();
  expect(await read(second.address)).toBeNull();
});

it("leaves no preview behind that was ended while it was made", async () => {
  const yan = await invite("yan");
  await yan.deploy("one");
  const { address } = await show(yan, "one");
  // Somebody loses the project while the build is uploaded, and the platform is busy with that.
  before("namespaces/previews/scripts", () => yan.visitor.run(() => dropPreview(yan.projectId)));
  await expect(show(yan, "two")).rejects.toThrow("somebody ended it");
  await local.advance("6 minutes");
  expect(await read(address)).toBeNull();

  before("/pakshi/release", () => end(yan));
  await expect(show(yan, "two")).rejects.toThrow("somebody ended it");
  expect((await yan.status()).preview).toBeNull();
});

it("says what is wrong with a preview, which is there all the same", async () => {
  const zak = await invite("zak");
  await zak.deploy("one");
  const { address, problem } = await show(zak, "broken");
  expect(problem).toContain("can't show its pages");
  expect((await zak.status()).preview).toMatchObject({ address });
});

it("ends the preview when somebody leaves the team, or when a key ends", async () => {
  const eli = await invite("eli");
  const { teamId, projectId, accountId, visitor } = eli;
  await eli.deploy("one");
  const { address } = await show(eli, "two");
  await local.visitor({ email: "ola@example.com" });
  await visitor.run(async () => {
    const team = await openTeamFor(accountId, teamId, "lead");
    await addToTeam(team, team, "ola@example.com", "developer");
    const ola = (await listMembers(teamId)).find(({ email }) => email === "ola@example.com");
    await leaveTeam(team, team, ola?.id ?? "");
  });
  expect([await read(address), (await eli.status()).preview]).toEqual([null, null]);

  const next = await show(eli, "two");
  const project = await eli.opened();
  await visitor.run(async () => {
    await addKey(project, "CI");
    const [key] = await listKeys(projectId);
    await endKey(project, key?.id ?? "");
  });
  expect(await read(next.address)).toBeNull();
});

it("keeps a preview that is made while the job ends the one before", async () => {
  const ida = await invite("ida");
  await ida.deploy("one");
  await show(ida, "two");
  await end(ida);
  let address = "";
  before(`${ida.projectId}/lease`, async () => {
    ({ address } = await show(ida, "two"));
  });
  await local.advance("6 minutes");
  expect(await read(address)).toBe("two");
  expect((await ida.status()).preview).toMatchObject({ address });
});

it("makes one preview for two who ask at the same moment, and knows it", async () => {
  const leo = await invite("leo");
  await leo.deploy("one");
  await leo.upload("two");
  const both = await Promise.allSettled([show(leo, "two"), show(leo, "two")]);
  const made = both.flatMap((one) => (one.status === "fulfilled" ? [one.value.address] : []));
  expect(made).toHaveLength(1);
  expect(await read(made[0] ?? "")).toBe("two");
  expect((await leo.status()).preview).toMatchObject({ address: made[0] });
});

it("keeps a preview through a deployment and a new Runtime, if that takes its build", async () => {
  const { visitor: ada, by } = await openInstallation();
  const uma = await invite("uma");
  await uma.deploy("one");
  const { address } = await show(uma, "two");
  // The platform counts the preview too, which is no sign of a record that is too old.
  await uma.deploy("two");
  expect(await uma.status()).toMatchObject({ live: { release: 2 }, preview: { address } });
  const differences = await uma.visitor.run(findDifferences);
  expect(differences.filter((one) => "name" in one && one.name === "uma-site")).toEqual([]);
  const upgrade = async (version: string) => {
    await publish(uma, version);
    await local.advance("2 minutes");
    const { id } = await openRuntime(uma, version);
    const actor = await by();
    await ada.run(() => tryRuntime(actor, id, "uma-site"));
    expect(await uma.record()).toMatchObject({ liveRuntime: version, trouble: null });
  };
  await upgrade("7.0.0-next");
  expect([await uma.page(), await read(address)]).toEqual(["two", "two"]);
  expect((await uma.status()).preview).toMatchObject({ address });

  // As a build from long ago that somebody looks at again.
  expect((await show(uma, "one")).address).toBe(address);
  await uma.visitor.run(async () => {
    const id = (await site.system.data.projects.get({ id: uma.projectId }))?.previewBuildId ?? "";
    await site.system.data.builds.update(id, { format: 0 });
  });
  await upgrade("8.0.0-next");
  expect((await uma.status()).preview).toBeNull();
  await local.advance("6 minutes");
  expect(await read(address)).toBeNull();
});

it("ends a preview when the records of the project go back", async () => {
  const oskar = await invite("oskar");
  const { params, ask } = oskar;
  await oskar.deploy("one");
  const { address } = await show(oskar, "two");
  const to = new Date("2026-12-01T09:00Z");
  await outside({ history: to });
  await ask((cloud) => cloud.data.rewind({ params, payload: { id: crypto.randomUUID(), to } }));
  await local.advance("6 minutes");
  expect(await oskar.status()).toMatchObject({
    live: { release: 1 },
    rewind: { undo: expect.any(Date), problem: null },
    preview: null,
  });
  expect(await read(address)).toBeNull();
});
