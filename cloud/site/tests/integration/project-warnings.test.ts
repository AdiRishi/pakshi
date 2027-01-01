import { expect, it, vi } from "vitest";

import { warnAboutProjects } from "../../src/installation/project-warnings";
import { readDeeds } from "../../src/pages/installation";
import {
  applyProjectLimits,
  readProjectLimits,
  reviewProjectLimits,
} from "../../src/pages/project-limits";
import { site } from "../../src/site";
import { invite, local, named, openInstallation, showBuild } from "../cloud";

it("groups project warnings for the operator and each affected owner through a lost delivery reply", async () => {
  const { visitor: admin } = await openInstallation();
  const a = await invite("pens");
  const b = await invite("paper");
  const { revision } = await admin.run(() => readProjectLimits());
  const review = await admin.run(() =>
    reviewProjectLimits({
      kind: "defaults",
      revision,
      reason: "Trial",
      organization: 1,
      deployHour: 1,
      sitePreviews: 1,
    }),
  );
  expect.assert(review.ok);
  expect(await admin.run(() => applyProjectLimits({ token: review.value.token }))).toMatchObject({
    ok: true,
  });
  await a.deploy("one");
  await showBuild(b, "one");
  const warn = () => admin.run(warnAboutProjects);
  {
    const send = site.system.email.send.bind(site.system.email);
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockImplementation(async (message) => {
      if (message.to === "pens@example.com") throw new Error("Not available");
      await send(message);
      if (message.to === named) throw new Error("Lost reply");
    });
    await warn();
  }
  const messages = async () =>
    (await local.emails()).filter((one) => one.subject.includes("deployment limits"));
  expect((await messages()).map((m) => m.to).toSorted()).toEqual([named, "paper@example.com"]);
  await warn();
  await warn();
  const sent = await messages();
  expect(sent).toHaveLength(3);
  const owner = sent.find((m) => m.to === "pens@example.com");
  expect(owner?.text).toContain("Deploy attempts per hour");
  expect(owner?.text).not.toContain("paper-site");
  expect(sent.find((m) => m.to === "paper@example.com")?.text).not.toContain("pens-site");
  const operator = sent.find((m) => m.to === named);
  expect(operator?.text).toContain("pens-site");
  expect(operator?.text).toContain("paper-site");
  const { items } = await admin.run(() => readDeeds({ area: "installation" }));
  const spent = items.filter((item) => item.what === "limits.projects_spent");
  expect(spent.flatMap((item) => item.about ?? []).toSorted()).toEqual([
    "deployHour",
    "organization",
    "organization",
    "sitePreviews",
  ]);
});
