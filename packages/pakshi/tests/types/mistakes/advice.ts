/* oxlint-disable typescript/ban-ts-comment -- checkMistakes removes bare directives to read the advice. */
import { defineSite } from "pakshi";

import { site as school } from "../sites/school/src/site";

const basics = {
  name: "x",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "x@example.com" },
} as const;

// 1. Code writes content
// @ts-expect-error
school.system.data.courses.create({ title: "Raag Yaman" });
// 18. A shop without payments
// @ts-expect-error
defineSite({ ...basics, data: {}, shop: { deliverTo: ["GB"] } });
