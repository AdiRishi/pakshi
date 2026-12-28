import { expect, it } from "vitest";

import { chooseBranch, profile } from "../../src/profile";
import { local } from "../local";

it("saves a reader's branch without changing another reader's profile", async () => {
  const jo = await local.visitor({ email: "jo@example.com", name: "Jo" });
  const ada = await local.visitor({ email: "ada@example.com", name: "Ada", branch: "East" });
  await jo.run(() => chooseBranch({ branch: "West" }));
  expect(await jo.run(() => profile())).toMatchObject({
    name: "Jo",
    branch: "West",
    helper: false,
  });
  expect(await ada.run(() => profile())).toMatchObject({ name: "Ada", branch: "East" });
});
