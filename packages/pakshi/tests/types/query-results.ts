import type { RecordOf } from "pakshi";
import { expectTypeOf } from "vitest";

import { site } from "./sites/bunkhouse/src/site.ts";

const { stays } = site.system.data;
declare const detailed: boolean;
const key = { id: "stay" };
const stay = await stays.get(key, {
  select: { name: true, ...(detailed && { people: true }), version: detailed ? true : undefined },
  include: { dorm: detailed ? true : undefined },
});
if (stay) {
  expectTypeOf(stay.name).toEqualTypeOf<string>();
  expectTypeOf(stay.people).toEqualTypeOf<number | undefined>();
  expectTypeOf(stay.dorm).toEqualTypeOf<
    RecordOf<typeof site.system.data.dorms> | null | undefined
  >();
  // @ts-expect-error A conditional projection can omit the version the editor needs.
  await stays.update(stay, { people: 2 });
}

const editor = await stays.get(key, { select: { version: true } });
if (editor) await stays.update(editor, { people: 2 });
const lookup: Parameters<typeof stays.get> = [key, { select: { name: true } }];
await stays.get(...lookup);
// @ts-expect-error Only a field on the stay can be used for sorting.
await stays.list({ limit: 5, orderBy: { peopel: "asc" } });
declare const column: "name" | "people";
await stays.list({ limit: 5, orderBy: { [column]: "asc" } });
const list = (options: Parameters<typeof stays.list>[0]) => stays.list(options);
const selected = await list({ limit: 5, select: { name: true } });
for (const row of selected.items) expectTypeOf(row.people).toEqualTypeOf<number | undefined>();
const whole = await stays.get(key, { select: {} });
expectTypeOf(whole).toEqualTypeOf<Awaited<ReturnType<typeof stays.get>>>();

declare const options: { include: { dorm: true }; withPrivate: true } | undefined;
const [booking] = await stays.all(options);
if (booking) {
  // @ts-expect-error No private link if the options were omitted.
  booking.link.url.trim();
  // @ts-expect-error A missing include differs from a dorm that is not published.
  if (booking.dorm !== null) booking.dorm.name.trim();
}
declare const page: { limit: number; total?: true };
const bookings = await stays.list(page);
// @ts-expect-error A page without a requested total has no count.
bookings.total.toFixed();

const groups = await stays.sum("people", { by: [detailed ? "dormId" : "name"] });
for (const row of groups) {
  expectTypeOf(row.sum).toEqualTypeOf<number>();
  // @ts-expect-error The report can group by guest instead of dorm.
  row.dormId.trim();
  if ("dormId" in row) expectTypeOf(row.dormId).toEqualTypeOf<string>();
}

declare const period: { month: "arrives"; day?: "arrives" };
declare const report: { by?: readonly [typeof period] };
const arrivals = await stays.count(report);
// @ts-expect-error Without a grouping the count is a number.
arrivals.map((row) => row.month);
if (typeof arrivals !== "number") {
  for (const row of arrivals) {
    expectTypeOf(row.month).toEqualTypeOf<string | null>();
    expectTypeOf(row.day).toEqualTypeOf<string | null | undefined>();
  }
}
