import { expect, it } from "vitest";

import { readHome } from "../../src/home";
import { local } from "../local";

it("shows separate headlines but shares the updated phone number across languages", async () => {
  await local.publish("home", { heading: "Welcome", phone: "020 0000 0001" }, { language: "en" });
  await local.publish("home", { heading: "Bienvenue", phone: "020 0000 0002" }, { language: "fr" });
  const en = await local.visitor();
  const fr = await local.visitor(undefined, { headers: { "Accept-Language": "fr" } });
  expect(await en.run(() => readHome())).toMatchObject({
    home: { heading: "Welcome", phone: "020 0000 0002" },
  });
  expect(await fr.run(() => readHome())).toMatchObject({
    home: { heading: "Bienvenue", phone: "020 0000 0002" },
  });
});
