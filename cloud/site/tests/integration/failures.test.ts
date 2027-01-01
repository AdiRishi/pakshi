import { expect, it } from "vitest";

import { openFailures } from "../../src/pages/failures";
import { intercept, invite } from "../cloud";

it("doesn't say that nothing has stopped when the site's Runtime can't be asked", async () => {
  const pier = await invite("pier");
  await pier.deploy("one");
  const givenUp = async () =>
    (await pier.visitor.run(() => openFailures({ name: "pier-site" }))).givenUp;
  const recover = intercept(({ url }) =>
    url.includes("pier-site--studio.sites.example")
      ? new Response("no", { status: 500 })
      : undefined,
  );
  expect(await givenUp()).toBeNull();
  recover();
  expect(await givenUp()).toEqual([]);
});

it("still shows the log when the host's token can't find the site's Runtime", async () => {
  const quay = await invite("quay");
  await quay.deploy("one");
  intercept(({ url }) =>
    url.includes("api.cloudflare.com") && url.includes("/scripts/")
      ? Response.json(
          { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
          { status: 403 },
        )
      : undefined,
  );
  expect(await quay.visitor.run(() => openFailures({ name: "quay-site" }))).toMatchObject({
    givenUp: null,
    failures: [],
  });
});
