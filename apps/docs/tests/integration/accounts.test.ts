import { expect, it } from "vitest";

import { chooseBranch, profile } from "../../src/profile";
import { local } from "../local";

it("sends a guest to sign in with a return path to the desk", async () => {
  const guest = await local.visitor();
  const response = await guest.fetch("/desk");
  const location = response.headers.get("location");
  expect.assert(location);
  const link = new URL(location, "https://library.example");
  expect(link.pathname).toBe("/pakshi/sign-in");
  expect(link.searchParams.get("returnTo")).toBe("/desk");
});

it("shows a reader's saved branch without changing another reader's profile", async () => {
  const jo = await local.visitor({ email: "jo@example.com", name: "Jo" });
  const ada = await local.visitor({ email: "ada@example.com", name: "Ada", branch: "East" });
  await jo.run(() => chooseBranch({ branch: "West" }));
  const desk = await jo.fetch("/desk");
  expect(desk.status).toBe(200);
  expect(await desk.text()).toContain("West");
  expect(await ada.run(() => profile())).toMatchObject({ name: "Ada", branch: "East" });
});
