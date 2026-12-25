import { expect, it } from "vitest";

import { invite, local } from "./cloud";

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
