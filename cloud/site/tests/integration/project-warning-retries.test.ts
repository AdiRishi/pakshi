import { expect, it, vi } from "vitest";

import { warnAboutProjects } from "../../src/installation/project-warnings";
import {
  applyProjectLimits,
  readProjectLimits,
  reviewProjectLimits,
} from "../../src/pages/project-limits";
import { takeSite } from "../../src/pages/site";
import { site } from "../../src/site";
import { invite, local, named, openInstallation, reviewOffer } from "../cloud";

it("delivers an hourly warning once even when the owner budget reopens after the window ends", async () => {
  const { visitor: admin } = await openInstallation();
  const { revision } = await admin.run(() => readProjectLimits());
  const review = await admin.run(() =>
    reviewProjectLimits({
      kind: "defaults",
      sites: 25,
      organization: 3,
      deployHour: 1,
      revision,
      reason: "Opening day",
    }),
  );
  expect.assert(review.ok);
  expect(await admin.run(() => applyProjectLimits({ token: review.value.token }))).toMatchObject({
    ok: true,
  });
  const owners = Array.from({ length: 13 }, (_, i) => "gallery-" + String(i + 1));
  for (const name of owners) {
    const shop = await invite(name);
    await shop.deploy("one");
  }
  const warn = () => admin.run(warnAboutProjects);
  const messages = async () =>
    (await local.emails()).filter(
      (message) => message.subject.includes("deployment limits") && message.to !== named,
    );
  await warn();
  const first = await messages();
  expect(first).toHaveLength(12);
  const waiting = owners.find(
    (name) => !first.some((message) => message.to === name + "@example.com"),
  );
  expect.assert(waiting);
  await local.advance("65 minutes");
  await warn();
  const sent = await messages();
  expect(sent.map((message) => message.to).toSorted()).toEqual(
    owners.map((name) => name + "@example.com").toSorted(),
  );
  const late = sent.find((message) => message.to === waiting + "@example.com");
  expect(late?.text).toContain(waiting + "-site");
  expect(late?.text).toContain("ended");
}, 90_000);

it("does not forward an undelivered warning to a different owner after transfer", async () => {
  const { visitor: admin } = await openInstallation();
  const seller = await invite("linocut");
  const buyer = await invite("charcoal");
  const { revision } = await admin.run(() => readProjectLimits());
  const review = await admin.run(() =>
    reviewProjectLimits({
      kind: "exception",
      projectId: seller.projectId,
      deployHour: 1,
      revision,
      reason: "Launch",
    }),
  );
  expect.assert(review.ok);
  expect(await admin.run(() => applyProjectLimits({ token: review.value.token }))).toMatchObject({
    ok: true,
  });
  await seller.deploy("one");
  const warn = () => admin.run(warnAboutProjects);
  {
    const send = site.system.email.send.bind(site.system.email);
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockImplementation(async (message) => {
      if (message.to === "linocut@example.com") throw new Error("Delivery unavailable");
      await send(message);
    });
    await warn();
  }
  await seller.ask((cloud) =>
    cloud.transfer.start({
      params: seller.params,
      payload: { organization: "Organization of charcoal" },
    }),
  );
  const offer = await reviewOffer(buyer, seller);
  expect(await buyer.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  await warn();
  await local.advance("65 minutes");
  await warn();
  const notices = (await local.emails()).filter(
    (m) => m.subject.includes("deployment limits") && m.text.includes("linocut-site"),
  );
  expect(notices.map((m) => m.to)).toEqual([named]);
}, 90_000);
