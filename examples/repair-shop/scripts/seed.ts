import type { ContentEntry } from "@pakshi/content";

import type config from "../pakshi.config.ts";

type Service = ContentEntry<typeof config.modules.content, "services">["data"];

export async function seed(
  publish: (collection: "services", data: Service) => Promise<string>,
  site: string,
) {
  await publish("services", {
    name: "Puncture repair",
    price: 18,
    description:
      "We find the cause of the puncture, check the rim tape and fit a fresh inner tube.",
    estimates: [
      { type: "estimate", data: { item: "New tyre and inner tube", price: 42 } },
      { type: "estimate", data: { item: "Two new tyres and tubes", price: 78 } },
    ],
  });
  await publish("services", {
    name: "Brake adjustment",
    price: 28,
    description: "We centre the brakes, set the cable tension and check both wheels for rubbing.",
    estimates: [
      { type: "estimate", data: { item: "New brake pads and cables", price: 56 } },
      { type: "estimate", data: { item: "Hydraulic bleed and new pads", price: 85 } },
    ],
  });
  await publish("services", {
    name: "Gear service",
    price: 35,
    description: "We align the derailleur, set the limit screws and tune each shift under load.",
    estimates: [
      { type: "estimate", data: { item: "New chain and gear cable", price: 65 } },
      { type: "estimate", data: { item: "New chain and cassette", price: 112 } },
    ],
  });
  await publish("services", {
    name: "Annual service",
    price: 80,
    description: "A full check of the wheels, bearings and bolts, plus a brake and gear tune.",
    estimates: [{ type: "estimate", data: { item: "Full service with hub rebuild", price: 140 } }],
  });
  return `Good Nick · ${site}
Book a drop-off at ${new URL("/book", site)} with rider@example.com.
Run the simulated sign-in command above to get your code.
In Studio, open Repairs, check in the bike and issue an estimate.
Refresh My repairs at ${new URL("/repairs", site)} to see the price.`;
}
