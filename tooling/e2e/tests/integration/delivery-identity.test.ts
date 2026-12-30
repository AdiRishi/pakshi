import { defineSite, field } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A school",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {},
  events: {
    "booking.confirmed": { course: field.text() },
    "ticket.requested": {},
    "seat.taken": { course: field.text() },
  },
  secrets: ["DESK_KEY", "ARCHIVE_KEY", "PRINTER_KEY"],
  webhooks: {
    printer: { secret: "PRINTER_KEY", events: [] },
    desk: { secret: "DESK_KEY", events: ["seat.taken"] },
    archive: { secret: "ARCHIVE_KEY", events: ["seat.taken"] },
  },
});

site.on("booking.confirmed", {
  name: "Reserve seats",
  async run({ course }) {
    for (const once of ["A", "B", "B"]) {
      await site.emit("seat.taken", { course }, { once });
      await site.system.webhooks.desk.send({ course }, { once });
      await site.system.webhooks.archive.send({ course }, { once });
    }
  },
});

const register: string[] = [];
const attendance: string[] = [];
site.on("seat.taken", {
  name: "Register",
  run: ({ eventId }) => void register.push(eventId),
});
site.on("seat.taken", {
  name: "Attendance",
  run: ({ eventId }) => void attendance.push(eventId),
});

site.on("ticket.requested", {
  name: "Print a ticket",
  async run() {
    await site.system.webhooks.printer.send({ course: "Tai Chi" });
    await site.system.webhooks.printer.send({ course: "Tai Chi" });
  },
});

const local = await startTestSite(site);
afterAll(() => local.stop());

it("delivers identical seats once per key to each handler and receiver across runs", async () => {
  const visitor = await local.visitor();
  for (const course of ["Tai Chi", "Yoga"])
    await visitor.run(() => site.emit("booking.confirmed", { course }));

  expect.soft(register).toHaveLength(2);
  expect.soft(attendance).toHaveLength(2);
  expect.soft(new Set([...register, ...attendance]).size).toBe(4);
  for (const receiver of ["desk", "archive"] as const) {
    const messages = Object.groupBy(local.sentTo(receiver), (body) =>
      body && typeof body === "object" && "type" in body ? "events" : "direct",
    );
    const seat = { course: "Tai Chi" };
    const event = expect.objectContaining({ type: "seat.taken", data: seat });
    expect.soft(messages.direct).toEqual([seat, seat]);
    expect.soft(messages.events).toEqual([event, event]);
  }
});

it("deduplicates unkeyed messages within a handler run and prints again for a new request", async () => {
  const visitor = await local.visitor();
  const request = () => visitor.run(() => site.emit("ticket.requested", {}));
  await request();
  expect(local.sentTo("printer")).toEqual([{ course: "Tai Chi" }]);
  await request();
  expect(local.sentTo("printer")).toEqual([{ course: "Tai Chi" }, { course: "Tai Chi" }]);
});
