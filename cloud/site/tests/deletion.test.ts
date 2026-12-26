import { NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { openTeamFor } from "../src/people/people";
import { addProject } from "../src/projects/projects";
import { cancelDeletion, start } from "../src/projects/wanted";
import { site } from "../src/site";
import { invite, local, outside } from "./cloud";

it("takes a deleted project offline at once, and its data after a week", async () => {
  const tom = await invite("tom");
  const { params, ask, visitor, projectId, teamId, accountId } = tom;
  const remove = async () => {
    const { dataGoesAt } = await ask((cloud) => cloud.deletion.start({ params }));
    await local.advance("0 minutes");
    return dataGoesAt;
  };
  await tom.deploy("one");

  await remove();
  expect(await tom.page()).toBeNull();
  await expect(tom.deploy("two")).rejects.toThrow("is deleted");
  await local.advance("20 minutes");
  const project = await tom.opened();
  await visitor.run(() => cancelDeletion(project));
  await local.advance("0 minutes");
  expect(await tom.page()).toBe("one");

  const day = 86_400_000;
  expect(Math.round(((await remove()).getTime() - Date.now()) / day)).toBe(7);
  await outside({
    webhooks: [{ provider: "Stripe", account: "acct_1", url: "https://tom-site.example/hook" }],
  });
  // The clock stops for every job, so a whole week would take a minute.
  await visitor.run(() =>
    start(projectId, { dataGoesAt: new Date(site.now().getTime() + 60_000) }),
  );
  await local.advance("0 minutes");
  // The job runs once an hour, and it can run just before the data may go.
  await local.advance("62 minutes");
  await expect(tom.status()).rejects.toThrow(NoProject);
  const told = (await local.emails()).filter(({ subject }) => subject.includes("is deleted"));
  expect(told).toEqual([
    expect.objectContaining({
      to: "tom@example.com",
      text: expect.stringContaining("https://tom-site.example/hook"),
    }),
  ]);
  const again = visitor.run(async () =>
    addProject(await openTeamFor(accountId, teamId, "lead"), "tom-site", "asia"),
  );
  await expect(again).rejects.toThrow("is taken");
});
