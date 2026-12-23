import type { ContentEntry } from "@pakshi/content";

import type config from "../pakshi.config.ts";

type Service = ContentEntry<typeof config.modules.content, "services">["data"];

export async function seed(
  publish: (collection: "services", data: Service) => Promise<string>,
  site: string,
) {
  await publish("services", {
    name: "Mount cutting",
    price: 16,
    description:
      "A window cut to fit your print and an existing frame. Bring both so we can check the fit.",
  });
  await publish("services", {
    name: "Gallery frames",
    price: 48,
    description:
      "A slim ash frame, white mount and clear glass for photographs and prints. Choose natural, black or white ash.",
  });
  await publish("services", {
    name: "Canvas stretching",
    price: 68,
    description: "We stretch your canvas over a made-to-measure timber frame and fit hanging wire.",
  });
  await publish("services", {
    name: "Textile framing",
    price: 95,
    description:
      "We hand-stitch samplers, scarves and shirts to a fabric backing and frame them clear of the glass.",
  });
  return `Mitre · ${site}
In Studio, open Services and change the price of Gallery frames.
Review and publish the change, then refresh the workshop page.`;
}
