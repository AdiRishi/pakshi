import { auth } from "@pakshi/auth";
import { content } from "@pakshi/content";
import { data, defineSite } from "pakshi";

import { services } from "./src/collections/services.ts";

export default defineSite({
  modules: {
    auth: auth(),
    content: content({
      locales: ["en"],
      defaultLocale: "en",
      collections: { services },
    }),
    data: data({
      collections: {
        repairs: {
          label: "Repairs",
          fields: {
            contact: "text",
            phone: "text",
            bike: "text",
            problem: "text",
            serviceId: "text",
            serviceName: "text",
            dropOffOn: "date",
          },
          managed: {
            stage: "text",
            status: "text",
            estimateItem: "text",
            estimatePence: "integer",
            receivedOn: "date",
            estimatedOn: "date",
            startedOn: "date",
            readyOn: "date",
            collectedOn: "date",
          },
        },
      },
    }),
  },
});
