import { content } from "@pakshi/content";
import { defineSite } from "pakshi";

import { services } from "./src/collections/services.ts";

export default defineSite({
  timeZone: "Europe/London",
  collections: { services },
  modules: {
    content: content({ locales: ["en"], defaultLocale: "en" }),
  },
});
