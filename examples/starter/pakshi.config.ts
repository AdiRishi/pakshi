import { content } from "@pakshi/content";
import { defineSite } from "pakshi";

import { services } from "./src/collections/services.ts";

export default defineSite({
  modules: {
    content: content({
      locales: ["en"],
      defaultLocale: "en",
      collections: { services },
    }),
  },
});
