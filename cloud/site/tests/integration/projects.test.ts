import { expect, inject, it } from "vitest";

import { readReleases } from "../../src/pages/site";
import { invite, local } from "../cloud";

it("puts a project online, goes back, and says why a build was refused", async () => {
  const tara = await invite("tara");
  expect(await tara.status()).toMatchObject({ live: null, working: null, earlier: [] });

  await tara.deploy("one");
  expect(await tara.page()).toBe("one");
  await tara.deploy("two");
  expect(await tara.page()).toBe("two");

  const broken = await tara.deploy("broken");
  const refused = await tara.status();
  expect(refused.refused).toEqual({ build: broken, reason: expect.stringContaining("page") });
  expect(refused.working).toBeNull();
  expect(await tara.page()).toBe("two");

  const goBack = () =>
    tara.ask((cloud) =>
      cloud.project.rollBack({ params: tara.params, payload: { release: null } }),
    );
  // All projects share what Cloudflare takes in five minutes.
  await expect(goBack()).rejects.toThrow("3 times a minute");
  await local.advance("2 minutes");
  expect(await goBack()).toMatchObject({ release: 1, from: 2 });
  await local.advance("0 minutes");
  expect(await tara.page()).toBe("one");
  expect((await tara.status()).refused).toBeNull();
  await expect(goBack()).rejects.toThrow("can bring back 2");
});

it("keeps the releases that somebody can go back to, however many previews come", async () => {
  const noa = await invite("noa");
  await noa.deploy("one");
  await noa.deploy("two");
  const { definition, ...manifest } = JSON.parse(inject("builds")["two"]?.manifest ?? "");
  for (let preview = 1; preview <= 13; preview += 1) {
    const payload = {
      manifest: { ...manifest, definition: { ...definition, name: `Preview ${preview}` } },
    };
    await noa.ask((cloud) => cloud.project.offer({ params: noa.params, payload }));
  }

  const { items } = await noa.visitor.run(() =>
    readReleases({ name: noa.params.project, cursor: null }),
  );
  expect(items.map(({ number, canComeBack }) => [number, canComeBack])).toEqual([
    [2, false],
    [1, true],
  ]);
  await local.advance("2 minutes");
  await noa.ask((cloud) => cloud.project.rollBack({ params: noa.params, payload: { release: 1 } }));
  await local.advance("0 minutes");
  expect(await noa.page()).toBe("one");
});
