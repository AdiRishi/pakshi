import { content, defineSite, field, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A riding school",
  timeZone: "Europe/London",
  languages: ["en-GB", "fr"],
  data: {
    lessons: content({
      fields: { title: field.text({ translated: true }), places: field.number() },
    }),
    riders: records({
      fields: { name: field.text(), lessonId: field.reference({ to: "lessons" }) },
    }),
  },
});
site.studio.button("riders", "greet", {
  label: "Greet",
  needs: "riders.edit",
  input: { on: field.date() },
  run: ({ record, input, staff }) => `${staff.name} greets ${record.name} on ${input.on}.`,
});
site.studio.report("full", {
  label: "Lessons",
  needs: "lessons.read",
  columns: { lesson: field.reference({ to: "lessons" }), riders: field.number() },
  rows: async () => {
    const lessons = await site.system.data.lessons.all({ language: "fr" });
    const count = (lessonId: string) => site.system.data.riders.count({ where: { lessonId } });
    return Promise.all(lessons.map(async ({ id }) => ({ lesson: id, riders: await count(id) })));
  },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

it("lets a test do what staff do: publish, press a button and read a report", async () => {
  const lesson = await local.publish(
    "lessons",
    { title: "Premier galop", places: 4 },
    { language: "fr" },
  );
  const visitor = await local.visitor();
  const rider = await visitor.run(async () => {
    expect(await site.data.lessons.get({ id: lesson.id }, { language: "fr" })).toMatchObject({
      title: "Premier galop",
    });
    return site.system.data.riders.create({ name: "Asha", lessonId: lesson.id });
  });
  expect(await local.press("riders", "greet", rider.id, { on: "2027-03-01" })).toBe(
    "Developer greets Asha on 2027-03-01.",
  );
  expect(await local.report("full")).toEqual([{ lesson: lesson.id, riders: 1 }]);
});
