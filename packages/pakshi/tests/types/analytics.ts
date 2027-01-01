import { defineSite } from "pakshi";

const site = defineSite({
  name: "A school",
  languages: ["en"],
  timeZone: "UTC",
  data: {},
  analytics: { events: { "lesson.started": { level: ["beginner", "advanced"] } } },
});

await site.track("lesson.started", { level: "beginner" });
// @ts-expect-error A custom event cannot declare a purchase.
await site.track("order.paid", {});
// @ts-expect-error Only choices declared for the event are accepted.
await site.track("lesson.started", { level: "unknown" });
// @ts-expect-error A custom event does not accept private form fields.
await site.track("lesson.started", { level: "advanced", email: "reader@example.org" });
