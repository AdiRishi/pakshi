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
