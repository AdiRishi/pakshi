import { auth } from "@pakshi/auth";
import { content } from "@pakshi/content";
import { email } from "@pakshi/email";
import { action, defineSite, select, text } from "pakshi";

import { repairs, stages } from "./src/collections/repairs.ts";
import { services } from "./src/collections/services.ts";
import { dayKey } from "./src/days.ts";
import { applyOutcome } from "./src/repairs.server.ts";
import { estimateMenu, issueEstimate, moveRepair, setCancelled } from "./src/repairs.ts";
import { shop } from "./src/shop.ts";

const open = { status: { open: true, cancelled: false } } as const;
const cancelled = { status: { open: false, cancelled: true } } as const;

export default defineSite(
  {
    timeZone: shop.timeZone,
    collections: { services, repairs },
    modules: {
      auth: auth(),
      email: email(),
      content: content({ locales: ["en"], defaultLocale: "en" }),
    },
  },
  [
    action("repairs", "move", {
      label: "Move to a stage",
      when: open,
      input: { stage: select(stages, { label: "Stage", required: true }) },
      run: ({ site, record, input }) =>
        applyOutcome(
          site.data.repairs,
          record,
          moveRepair(record, input.stage, dayKey(new Date())),
        ),
    }),
    action("repairs", "estimate", {
      label: "Issue an estimate",
      when: open,
      input: { item: text({ label: "What it covers, from the price list", required: true }) },
      async run({ site, record, input }) {
        const service = await site.content.services.get(record.serviceId);
        const menu = service ? estimateMenu(service.data) : [];
        const outcome = issueEstimate(record, input.item, menu, dayKey(new Date()));
        return applyOutcome(site.data.repairs, record, outcome);
      },
    }),
    action("repairs", "cancel", {
      label: "Cancel this repair",
      when: open,
      run: ({ site, record }) =>
        applyOutcome(site.data.repairs, record, setCancelled(record, true)),
    }),
    action("repairs", "reopen", {
      label: "Reopen this repair",
      when: cancelled,
      run: ({ site, record }) =>
        applyOutcome(site.data.repairs, record, setCancelled(record, false)),
    }),
  ],
);
