import { expect, it } from "vitest";

import { collection, creating, openSite, siteOf, text } from "../site.ts";

it("names the chosen branch and class in an enquiry email when both have the ID leeds", async () => {
  const site = await openSite(
    siteOf(
      {
        branches: collection("records", { name: text }),
        classes: collection("records", { title: text }),
        enquiries: collection(
          "form",
          {
            name: text,
            branchId: { kind: "reference", to: "branches" },
            classId: { kind: "reference", to: "classes" },
          },
          { notify: ["desk@site.example"] },
        ),
      },
      { email: { from: "hello@site.example" } },
    ),
  );
  await site.write([
    creating("branches", { name: "Leeds Dock" }, "leeds"),
    creating("classes", { title: "Evening pottery" }, "leeds"),
  ]);
  await site.submit("enquiries", { name: "Ravi", branchId: "leeds", classId: "leeds" });
  await site.settle();
  const [email] = site.emails;
  expect(email?.text).toContain("Leeds Dock");
  expect(email?.text).toContain("Evening pottery");
});
