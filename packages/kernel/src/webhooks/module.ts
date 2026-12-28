import { job } from "@repo/module/contract";
import { sendJob } from "@repo/module/host";
import {
  Database,
  defineModule,
  doing,
  type Jobs,
  type Module,
  nightly,
  type Site,
  type Studio,
} from "@repo/module/runtime";

import { webhooks } from "../calls/from-site.ts";
import { receivers } from "./contract.ts";
import { received } from "./incoming.ts";
import {
  attention,
  list,
  listMessages,
  receiverThing,
  resolveFailure,
  resume,
  setAddress,
  tidy,
  tryOne,
} from "./receivers.ts";
import { send, sendOwn } from "./send.ts";
import { webhookMigrations } from "./tables.ts";

const tidyJob = job("webhooks.tidy", {});

/** What other services send to the site, and what it sends to them. */
export const webhooksModule: Module<Database | Jobs | Site | Studio> = {
  id: "webhooks",
  texts: "kernel.staff",
  migrations: webhookMigrations,
  // It has what the site sends to others, and a copy of the site must not send it once more.
  backup: { without: ["pakshi_outgoing"] },
  operations: [
    ...defineModule(webhooks, { migrations: [], handlers: { received, send: sendOwn } }).operations,
    ...defineModule(receivers, {
      migrations: [],
      handlers: {
        list,
        set_address: setAddress,
        resume,
        try: tryOne,
        messages: listMessages,
        send_again: (input) => resolveFailure(input, "retry"),
        dismiss: (input) => resolveFailure(input, "dismiss"),
      },
    }).operations,
  ],
  work: [doing(sendJob, send), doing(tidyJob, () => tidy)],
  // Also for a release without them, because the messages of the one before are still there.
  schedules: (site) => [nightly(tidyJob, site)],
  attention,
  things: { receiver: receiverThing },
};
