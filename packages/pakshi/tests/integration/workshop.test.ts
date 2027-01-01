import { createStaffClient } from "@repo/staff-client";
import { defineSite, field, form } from "pakshi";
import { assert, expect } from "vitest";

import { test } from "../support/local.ts";

test("keeps the workshop desk and the team's saved columns when the form gains Team size", async ({
  local,
}) => {
  const workshop = (withSize: boolean) =>
    defineSite({
      name: "Stillwater",
      timeZone: "Australia/Sydney",
      languages: ["en-AU"],
      data: {
        requests: form({
          fields: {
            company: field.text(),
            email: field.text({ format: "email", private: true }),
            ...(withSize && { teamSize: field.number({ optional: true, min: 1 }) }),
            date: field.date(),
            agreedDate: field.date({ visitor: "hidden", staff: "read", optional: true }),
            confirmed: field.boolean({ visitor: "hidden", staff: "read", default: false }),
          },
          todo: { confirmed: false },
          views: [{ table: ["company", "date", "agreedDate", "confirmed"] }],
        }),
      },
    });
  const { runtime } = await local.site(workshop(false));
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const list = { operation: "records.list", collection: "requests" };
  const asked = {
    collection: "requests",
    show: "all",
    search: null,
    where: {},
    orderBy: [],
  } as const;
  const view = { list: "all", columns: ["confirmed", "date"] };
  await staff.call("staff.save_view", {
    id: "desk",
    list,
    name: "My desk",
    asked,
    view,
    isCounted: false,
  });

  const site = workshop(true);
  const { open, visit } = await local.site(site);
  const response = await open("/pakshi/forms/requests", {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      company: "Willow Labs",
      email: "team@willow.example",
      teamSize: "8",
      date: "2027-01-05",
      "pakshi.waited": "60000",
    }),
  });
  expect(await response.json()).toMatchObject({ sent: true });
  const page = () => staff.call("records.list", { ...asked, limit: 10, cursor: null });
  const [request] = (await page()).items;
  assert.isDefined(request);
  await visit(() => site.system.data.requests.update(request.id, { agreedDate: "2027-01-07" }));
  const { collections } = await staff.call("studio.open", {});
  expect(collections.find(({ name }) => name === "requests")).toMatchObject({
    title: "company",
    views: [{ table: ["company", "date", "agreedDate", "confirmed"] }],
  });
  expect((await page()).items).toMatchObject([
    {
      title: "Willow Labs",
      isWaiting: true,
      values: { teamSize: 8, date: "2027-01-05", agreedDate: "2027-01-07", confirmed: false },
    },
  ]);
  expect(await staff.call("staff.views", { list })).toMatchObject([{ name: "My desk", view }]);
});
