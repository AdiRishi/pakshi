import { expect, it } from "vitest";

import { save } from "../../src/pages";
import { local } from "../local";

it("asks a guest to sign in before saving a book to a personal shelf", async () => {
  const guest = await local.visitor();
  const title = "Dune";
  const page = await guest.fetch("/");
  expect(page.status).toBe(200);
  expect(await guest.run(() => save({ title }))).toMatchObject({ code: "sign_in" });

  const reader = await local.visitor({ email: "jo@example.com" });
  await reader.run(() => save({ title }));
  expect(await (await reader.fetch("/")).text()).toContain(title);
  expect(await (await guest.fetch("/")).text()).not.toContain(title);
});
