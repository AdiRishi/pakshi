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

it("names a course and a studio in the email as visitors see them, not as staff are changing them", async () => {
  const site = await openSite(
    siteOf(
      {
        courses: collection("content", { title: { kind: "text", translated: true } }),
        studios: collection("records", { name: text }, { moderated: true }),
        enquiries: collection(
          "form",
          {
            courseId: { kind: "reference", to: "courses" },
            studioId: { kind: "reference", to: "studios" },
          },
          { notify: ["desk@site.example"] },
        ),
      },
      { languages: ["en", "fr"], email: { from: "hello@site.example" } },
    ),
  );
  const course = { collection: "courses", id: "pottery" };
  const write = (language: string, title: string, revision: string | null) =>
    site.staff("content.save_draft", {
      ...course,
      language,
      values: { title },
      seo: null,
      revision,
    });
  const { revision } = await write("fr", "Poterie du soir", null);
  const published = await site.staff("content.publish", {
    ...course,
    languages: ["fr"],
    revision,
  });
  await write("en", "Unannounced glaze week", published.revision);
  const studio = { collection: "studios", id: "dock" };
  await site.write([creating("studios", { name: "Dock Studio" }, "dock")]);
  await site.staff("records.approve", studio);
  await site.update("studios", "dock", { name: "Unapproved Studio" });

  const sent = await site.submit("enquiries", { courseId: "pottery", studioId: "dock" });
  expect(await sent.json()).toMatchObject({ sent: true });
  await site.settle();
  const [email] = site.emails;
  expect.soft(email?.subject).toContain("Poterie du soir");
  expect.soft(email?.text).toContain("Poterie du soir");
  expect.soft(email?.text).toContain("Dock Studio");
  expect.soft(`${email?.subject} ${email?.text}`).not.toMatch(/Unannounced|Unapproved/u);
});

it("keeps a private record title out of the subject and body of a form email", async () => {
  const site = await openSite(
    siteOf(
      {
        classes: collection("records", { note: { kind: "text", private: true }, name: text }),
        enquiries: collection(
          "form",
          { classId: { kind: "reference", to: "classes" } },
          { notify: ["desk@site.example"] },
        ),
      },
      { email: { from: "hello@site.example" } },
    ),
  );
  await site.write([
    creating("classes", { note: "Reserved for Ravi", name: "Evening pottery" }, "clay"),
  ]);
  await site.submit("enquiries", { classId: "clay" });
  await site.settle();
  const [email] = site.emails;
  expect.soft(email?.subject).toContain("Evening pottery");
  expect.soft(email?.text).toContain("Evening pottery");
  expect.soft(`${email?.subject} ${email?.text}`).not.toContain("Reserved for Ravi");
});

it("says that Studio has more when a form has a private link, without the link", async () => {
  const site = await openSite(
    siteOf(
      {
        enquiries: collection(
          "form",
          { name: text, status: { kind: "privateLink", path: "/status/$token" } },
          { notify: ["desk@site.example"] },
        ),
      },
      { email: { from: "hello@site.example" } },
    ),
  );
  await site.submit("enquiries", { name: "Ravi" });
  await site.settle();
  const [email] = site.emails;
  expect(email?.text).toContain("Ravi");
  expect(email?.text).toContain("Some answers are only in Studio.");
  expect(`${email?.subject} ${email?.text}`).not.toContain("/status/");
});
