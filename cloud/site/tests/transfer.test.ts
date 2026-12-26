import { NoProject } from "@repo/cloud-contract";
import type { TestVisitor } from "pakshi/testing";
import { expect, it } from "vitest";

import { addKey } from "../src/command/keys";
import {
  changeRole,
  inviteToOrganization,
  inviteToProject,
  listMembers,
  listProjectMembers,
} from "../src/people/members";
import { listOrganizations } from "../src/people/people";
import { addProject } from "../src/projects/projects";
import { openOffer, take } from "../src/projects/transfer-pages";
import { cancelDeletion } from "../src/projects/wanted";
import { site } from "../src/site";
import { commandOf, invite, local, login } from "./cloud";

type Giver = Awaited<ReturnType<typeof invite>>;
const projectOf = ({ projectId, organizationId, params }: Giver) => ({
  id: projectId,
  name: params.project,
  organizationId,
});
const offer = ({ ask, params }: Giver, email: string) =>
  ask((cloud) => cloud.transfer.offer({ params, payload: { email } }));

const takeOver = (
  visitor: TestVisitor,
  { params }: Giver,
  until: Date,
  choices: { readonly organizationId?: string; readonly keepsGiver?: boolean } = {},
) => visitor.run(() => take({ name: params.project, until, ...choices }));
const canTake = async (visitor: TestVisitor, { params }: Giver) =>
  (await visitor.run(() => openOffer({ name: params.project }))).offer !== null;
const says = (words: string) => ({ ok: false, message: expect.stringContaining(words) });

it("offers a project to one person, and gives nothing to anybody else with the link", async () => {
  const anna = await invite("anna");
  const { url, until } = await offer(anna, " Dora@Example.com ");
  await local.advance("0 minutes");
  const email = (await local.emails()).findLast(({ to }) => to === "dora@example.com");
  expect(email?.text).toContain(url);

  const [dora, ben] = [
    await local.visitor({ email: "dora@example.com" }),
    await local.visitor({ email: "ben-has-the-link@example.com" }),
  ];
  expect([await canTake(dora, anna), await canTake(ben, anna)]).toEqual([true, false]);
  expect(await takeOver(ben, anna, until)).toMatchObject(says("has changed"));
  // Nothing moves before Dora says so.
  expect(await anna.status()).toMatchObject({ name: "anna-site" });
  await expect(
    (await login(dora, "a laptop")).ask((cloud) => cloud.project.status({ params: anna.params })),
  ).rejects.toThrow(NoProject);
});

it("moves a project at once, and leaves nobody of the earlier organization in it", async () => {
  const carl = await invite("carl");
  const { params, visitor, accountId } = carl;
  await carl.deploy("one");
  await visitor.run(() =>
    inviteToProject(projectOf(carl), "carl@example.com", {
      email: "helper@example.com",
      role: "admin",
    }),
  );
  const helper = await login(await local.visitor({ email: "helper@example.com" }), "a laptop");
  const key = await visitor.run(() => addKey(projectOf(carl), "CI", accountId));
  const ci = commandOf(await local.visitor(), key);
  const status = (ask: Giver["ask"]) => ask((cloud) => cloud.project.status({ params }));
  await Promise.all([status(helper.ask), status(ci)]);
  const build = await carl.upload("two");
  const preview = await carl.ask((cloud) => cloud.project.preview({ params, payload: { build } }));

  const { until } = await offer(carl, "emma@example.com");
  const emma = await local.visitor({ email: "emma@example.com" });
  await takeOver(emma, carl, until);

  const { ask } = await login(emma, "a laptop");
  // Only an admin gets this one.
  const payload = { email: "emma@example.com" };
  expect(await ask((cloud) => cloud.project.ownerLink({ params, payload }))).toHaveProperty("url");
  await expect(status(carl.ask)).rejects.toThrow(NoProject);
  await expect(status(helper.ask)).rejects.toThrow(NoProject);
  await expect(status(ci)).rejects.toThrow("doesn't work any more");
  expect(await helper.ask((cloud) => cloud.account.projects())).toEqual([]);
  // Its code is Carl's, and it would read the live data for whoever has the link.
  expect((await fetch(preview.address)).status).toBe(404);
  expect(await carl.page()).toBe("one");
  await carl.visitor.run(() => addProject(carl.organizationId, "carl-next", "asia"));

  const homes = await emma.run(() => listOrganizations(emma.accountId ?? ""));
  expect(homes).toMatchObject([{ role: "admin", projectLimit: 1 }]);
  await expect(emma.run(() => addProject(homes[0]?.id ?? "", "emma-two", "asia"))).rejects.toThrow(
    "as many projects",
  );
  const told = (await local.emails()).findLast(({ to }) => to === "carl@example.com");
  expect(told?.text).toContain("can't open or deploy it any more");
});

it("counts for whoever takes it, and changes nothing if they have no room", async () => {
  const [emil, fay] = [await invite("emil"), await invite("fay")];
  const { organizationId } = fay;
  const setLimit = (projectLimit: number) =>
    local.press("organizations", "limit", organizationId, { projectLimit });
  const { until } = await offer(emil, "fay@example.com");
  await setLimit(1);
  const choices = { organizationId, keepsGiver: true };
  expect(await takeOver(fay.visitor, emil, until, choices)).toMatchObject(says("as many projects"));
  expect(await emil.status()).toMatchObject({ name: "emil-site" });

  await setLimit(2);
  await takeOver(fay.visitor, emil, until, choices);
  // The box was ticked, so Emil can still deploy, and nothing more.
  await emil.deploy("one");
  await expect(emil.ask((cloud) => cloud.deletion.start({ params: emil.params }))).rejects.toThrow(
    "Only an admin",
  );
  const project = { id: emil.projectId, organizationId };
  expect(await fay.visitor.run(() => listProjectMembers(project))).toMatchObject([
    { email: "emil@example.com", role: "developer" },
  ]);
});

it("ends an offer that is taken back, replaced, a week old or from somebody who is no admin now", async () => {
  const gus = await invite("gus");
  const { organizationId, visitor } = gus;
  const [hana, ivan] = [
    await local.visitor({ email: "hana@example.com" }),
    await local.visitor({ email: "ivan@example.com" }),
  ];
  const { until: replaced } = await offer(gus, "hana@example.com");
  await offer(gus, "ivan@example.com");
  expect(await takeOver(hana, gus, replaced)).toMatchObject(says("has changed"));
  await gus.ask((cloud) => cloud.transfer.cancel({ params: gus.params }));
  expect(await canTake(ivan, gus)).toBe(false);

  await offer(gus, "ivan@example.com");
  const offerEndsAt = new Date(Date.now() - 60_000);
  await visitor.run(() => site.system.data.projects.update(gus.projectId, { offerEndsAt }));
  expect(await canTake(ivan, gus)).toBe(false);

  await visitor.run(() =>
    inviteToOrganization({ id: organizationId, name: "Gus" }, "gus@example.com", {
      email: "partner@example.com",
      role: "admin",
    }),
  );
  await offer(gus, "ivan@example.com");
  expect(await canTake(ivan, gus)).toBe(true);
  // The partner can lose the site as well, so they hear of it while they can still say no.
  await local.advance("0 minutes");
  const told = (await local.emails()).findLast(({ to }) => to === "partner@example.com");
  expect(told?.subject).toBe("gus@example.com offers gus-site to ivan@example.com");
  await visitor.run(async () => {
    const own = (await listMembers(organizationId)).find((one) => one.accountId === gus.accountId);
    await changeRole(organizationId, own?.id ?? "", "developer");
  });
  expect(await canTake(ivan, gus)).toBe(false);
});

it("doesn't bring an offer back with a deleted project", async () => {
  const jo = await invite("jo");
  const kira = await local.visitor({ email: "kira@example.com" });
  await offer(jo, "kira@example.com");
  await jo.ask((cloud) => cloud.deletion.start({ params: jo.params }));
  await jo.visitor.run(() => cancelDeletion(projectOf(jo)));
  expect(await jo.status()).toMatchObject({ dataGoesAt: null });
  expect(await canTake(kira, jo)).toBe(false);
});

it("has one winner if the same person takes a project twice", async () => {
  const lea = await invite("lea");
  const milo = await local.visitor({ email: "milo@example.com" });
  const { until } = await offer(lea, "milo@example.com");
  const both = await Promise.all([takeOver(milo, lea, until), takeOver(milo, lea, until)]);
  expect(both.filter(({ ok }) => ok)).toHaveLength(1);
  expect(await milo.run(() => listOrganizations(milo.accountId ?? ""))).toHaveLength(1);
});
