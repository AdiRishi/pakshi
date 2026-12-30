import { Refused } from "@repo/cloud-contract";
import { commandVersion, commandVersionHeader } from "@repo/definition/hosting";
import { expect, inject, it } from "vitest";

import { readReleases } from "../../src/pages/site";
import { createSite } from "../../src/pages/sites";
import { firstRelease, invite, local, repeatLastPair } from "../cloud";

it("puts a project online, goes back, and says why a build was refused", async () => {
  const tara = await invite("tara");
  expect(await tara.status()).toMatchObject({ live: null, working: null, earlier: [] });

  await tara.deploy("one");
  expect(await tara.page()).toBe("one");
  await tara.deploy("two");
  expect(await tara.page()).toBe("two");

  const broken = await tara.deploy("broken");
  const refused = await tara.status();
  expect(refused.refused).toMatchObject({ build: broken, reason: expect.stringContaining("page") });
  expect(refused.working).toBeNull();
  expect(await tara.page()).toBe("two");

  const goBack = () =>
    tara.ask((cloud) =>
      cloud.project.rollBack({ params: tara.params, payload: { release: null } }),
    );
  await expect(goBack()).rejects.toThrow(Refused);
  expect(await tara.page()).toBe("two");
  await local.advance("2 minutes");
  expect(await goBack()).toMatchObject({ release: 1, from: 2 });
  await local.advance("0 minutes");
  expect(await tara.page()).toBe("one");
  expect((await tara.status()).refused).toBeNull();
  await expect(goBack()).rejects.toThrow("can bring back 2");
});

it("keeps an older distinct build through repeated rollbacks and new preview offers", async () => {
  const noa = await invite("noa");
  await noa.deploy("one");
  await noa.deploy("two");
  await noa.ask((cloud) =>
    cloud.secrets.set({
      params: { ...noa.params, name: "WEATHER_KEY" },
      payload: { reader: "site", value: "sunny" },
    }),
  );
  await noa.deploy("shop");
  await repeatLastPair(noa, 3);
  const { definition, ...manifest } = JSON.parse(inject("builds")["two"]?.manifest ?? "");
  for (let preview = 1; preview <= 13; preview += 1) {
    const payload = {
      manifest: { ...manifest, definition: { ...definition, name: `Preview ${preview}` } },
    };
    await noa.ask((cloud) => cloud.project.offer({ params: noa.params, payload }));
  }

  const { items } = await noa.visitor.run(() => readReleases({ name: noa.params.project }));
  expect(items[0]).toMatchObject({ number: 303, canComeBack: false });
  expect(await firstRelease(noa)).toMatchObject({ number: 1, canComeBack: true });
  await local.advance("2 minutes");
  await noa.ask((cloud) => cloud.project.rollBack({ params: noa.params, payload: { release: 1 } }));
  await local.advance("0 minutes");
  expect(await noa.page()).toBe("one");
});

it("deploys only what was uploaded for the same project", async () => {
  const [olga, petr] = [await invite("olga"), await invite("petr")];
  const build = await olga.deploy("one");
  await expect(petr.want(build)).rejects.toThrow("has no build");
  // The command wouldn't send this, but its login works without the command.
  const outside = await petr.visitor.fetch("/api/projects/petr-site/deploy", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${petr.token}`,
      "Content-Type": "application/json",
      [commandVersionHeader]: String(commandVersion),
    },
    body: JSON.stringify({ build: `../../${olga.projectId}/builds/${build}` }),
  });
  expect(outside.status).toBe(409);
  expect(await petr.status()).toMatchObject({ working: null, refused: null });
});

it("gives a name once, in any organization", async () => {
  const [paul, rita] = [await invite("paul"), await invite("rita")];
  const make = ({ visitor, organizationId }: typeof paul, name: string) =>
    visitor.run(() => createSite({ organization: organizationId, name, visitors: "asia" }));
  expect(await make(rita, "Paul-Site")).toMatchObject({ ok: false, code: "refused" });
  for (const name of [
    "admin",
    "postmaster",
    "hostmaster",
    "webmaster",
    "noreply",
    "no-reply",
    "support",
    "security",
    "billing",
  ])
    expect(await make(rita, name)).toMatchObject({ ok: false, code: "refused" });
  expect(await make(paul, "Paul-Two")).toMatchObject({ ok: true, value: { name: "paul-two" } });
});

it("tells a command that is too old to update", async () => {
  const visitor = await local.visitor();
  const answer = await visitor.fetch("/api/me", { headers: { "Pakshi-Contract": "0" } });
  expect(await answer.json()).toEqual({ _tag: "CommandTooOld" });
});
