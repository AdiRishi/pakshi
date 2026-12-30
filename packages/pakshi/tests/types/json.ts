import { action, defineSite, field, type Json, query, records } from "pakshi";
import { expectTypeOf } from "vitest";

const result = field.json<{ score: number }>();
const site = defineSite({
  name: "School",
  timeZone: "Europe/London",
  languages: ["en"],
  data: { exams: records({ staff: "read", fields: { result } }) },
  events: { "exam.marked": { result } },
});

const mark = action({
  input: { result, subject: field.select({ options: ["Music", "Art"] }) },
  run: async ({ input }) => {
    expectTypeOf(input.subject).toEqualTypeOf<"Music" | "Art">();
    expectTypeOf(input.result).toEqualTypeOf<Json>();
    // @ts-expect-error A browser can send a different shape even with the same field declaration.
    await site.system.data.exams.create({ result: input.result });
  },
});
await mark({ result: { score: 3 }, subject: "Music" });
// @ts-expect-error The action caller must supply a number.
await mark({ result: { score: "three" }, subject: "Music" });

query({
  input: { exam: field.group({ fields: { result } }) },
  run({ input }) {
    expectTypeOf(input.exam.result).toEqualTypeOf<Json>();
  },
});

site.on("exam.marked", {
  name: "Record score",
  run({ result }) {
    expectTypeOf(result).toEqualTypeOf<Json>();
  },
});
// @ts-expect-error A new event must use the declared shape.
await site.emit("exam.marked", { result: { score: "three" } });

const notify = site.workflow("notify", {
  input: { exams: field.list({ fields: { result } }) },
  async run({ input }) {
    expectTypeOf(input.exams).items.toHaveProperty("result").toEqualTypeOf<Json>();
  },
});
// @ts-expect-error Each result in a new workflow needs a numeric score.
await notify.start({ exams: [{ result: {} }] }, { id: "spring" });
