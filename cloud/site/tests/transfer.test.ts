import { NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { addKey } from "../src/command/keys";
import { changeRole, listMembers } from "../src/people/members";
import { openTeamFor } from "../src/people/people";
import { take } from "../src/projects/transfer-pages";
import { site } from "../src/site";
import { commandOf, invite, type Invited, local } from "./cloud";

const moveTo = ({ ask, params }: Invited, name: string) =>
  ask((cloud) => cloud.transfer.start({ params, payload: { team: `Team of ${name}` } }));
const status = ({ ask }: Pick<Invited, "ask">, { params }: Invited) =>
  ask((cloud) => cloud.project.status({ params }));
const accept = ({ visitor }: Invited, { params }: Invited, team: string) =>
  visitor.run(() => take({ name: params.project, team }));

it("waits for a lead of the other team, and leaves nobody of the earlier one in it", async () => {
  const [carl, emma, ben] = [await invite("carl"), await invite("emma"), await invite("ben")];
  await carl.deploy("one");
  const project = await carl.opened();
  const ci = commandOf(await local.visitor(), await carl.visitor.run(() => addKey(project, "CI")));
  const build = await carl.upload("two");
  const { params } = carl;
  const preview = await carl.ask((cloud) => cloud.project.preview({ params, payload: { build } }));

  const { url, hasMoved } = await moveTo(carl, "emma");
  expect(hasMoved).toBe(false);
  await local.advance("0 minutes");
  const email = (await local.emails()).findLast(({ to }) => to === "emma@example.com");
  expect(email?.text).toContain(url);
  await expect(status(emma, carl)).rejects.toThrow(NoProject);
  expect(await accept(ben, carl, emma.teamId)).toMatchObject({ ok: false });
  expect(await status(carl, carl)).toMatchObject({ name: "carl-site" });

  expect(await accept(emma, carl, emma.teamId)).toMatchObject({ ok: true });
  expect(await status(emma, carl)).toMatchObject({ live: { release: 1 } });
  await expect(status(carl, carl)).rejects.toThrow(NoProject);
  await expect(status({ ask: ci }, carl)).rejects.toThrow("doesn't work any more");
  // Its code is Carl's, and it would read the live data for whoever has the link.
  expect((await fetch(preview.address)).status).toBe(404);
  expect(await carl.page()).toBe("one");
  await local.advance("0 minutes");
  const told = (await local.emails()).findLast(({ to }) => to === "carl@example.com");
  expect(told?.text).toContain("to the team Team of emma");
});

it("moves a project at once for whoever leads both teams", async () => {
  const [fay, gus] = [await invite("fay"), await invite("gus")];
  const { accountId } = fay;
  await fay.visitor.run(() =>
    site.system.data.memberships.create({ accountId, teamId: gus.teamId, role: "lead" }),
  );
  expect(await moveTo(fay, "gus")).toMatchObject({ hasMoved: true });
  expect(await status(gus, fay)).toMatchObject({ name: "fay-site" });
  await expect(moveTo(fay, "nobody")).rejects.toThrow("no team called");
});

it("ends an offer that is taken back, replaced, or from somebody who is no lead now", async () => {
  const [hal, ivy, jon] = [await invite("hal"), await invite("ivy"), await invite("jon")];
  await moveTo(hal, "ivy");
  await moveTo(hal, "jon");
  expect(await accept(ivy, hal, ivy.teamId)).toMatchObject({ ok: false });
  await hal.ask((cloud) => cloud.transfer.cancel({ params: hal.params }));
  expect(await accept(jon, hal, jon.teamId)).toMatchObject({ ok: false });

  await moveTo(hal, "jon");
  await hal.visitor.run(async () => {
    const team = await openTeamFor(hal.accountId, hal.teamId, "lead");
    const [own] = await listMembers(hal.teamId);
    await changeRole(team, team, own?.id ?? "", "developer");
  });
  expect(await accept(jon, hal, jon.teamId)).toMatchObject({ ok: false });
});
