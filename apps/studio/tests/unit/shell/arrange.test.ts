import { expect, it } from "vitest";

import { arrange } from "../../../src/shell/arrange.ts";

const page = (name: "people" | "payments" | "media") => ({ page: name, link: {} });
const list = (collection: string) => ({ link: { params: { collection } } });
const report = (name: string) => ({ link: { params: { report: name } } });

it("follows the order of the site, without a gap for what this person doesn't have", () => {
  const [people, media, lessons, months] = [
    page("people"),
    page("media"),
    list("lessons"),
    report("months"),
  ];
  expect(
    arrange(
      [people, media, lessons, months],
      [
        { report: "months" },
        "payments",
        { group: "Website", items: [{ collection: "news" }, "media"] },
        { group: "Shop", items: ["orders", "stock"] },
        { collection: "lessons" },
        "people",
      ],
    ),
  ).toEqual([
    { group: null, items: [months] },
    { group: "Website", items: [media] },
    { group: null, items: [lessons] },
    { group: null, items: [people] },
  ]);
});
