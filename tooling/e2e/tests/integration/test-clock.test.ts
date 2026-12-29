import { defineSite, field, records, single } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { expect, it } from "vitest";

it("starts at midnight in Mauritius and keeps staff publishing after their session expires", async ({
  onTestFinished,
}) => {
  const site = defineSite({
    name: "La Vigie",
    timeZone: "Indian/Mauritius",
    languages: ["fr"],
    email: { from: "redaction@lavigie.example" },
    accounts: { join: "anyone" },
    data: {
      hours: single({ fields: { opens: field.time({ default: "09:00" }) } }),
      readers: records({
        owned: true,
        whenAccountDeleted: "delete",
        fields: { paper: field.text() },
      }),
    },
  });
  const local = await startTestSite(site, { now: "2031-04-20" });
  onTestFinished(() => local.stop());
  expect(site.today()).toBe("2031-04-20");
  const asha = await local.visitor({ email: "asha@example.com" });
  const first = await asha.run(() => site.data.readers.create({ paper: "Saturday" }));
  expect(first.createdAt.toISOString()).toMatch(/^2031-04-19T20:00:/u);
  await local.advance("40 days");
  await local.publish("hours", { opens: "11:00" });
  const visitor = await local.visitor();
  expect(await visitor.run(() => site.data.hours.get())).toMatchObject({ opens: "11:00" });
});
