import type { SiteDefinition } from "@repo/definition";
import { attentionLayer, attentionModule } from "@repo/kernel";
import type { AttentionCalls } from "@repo/kernel/contract";
import { Site } from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import { StaffAddresses, type StaffReader } from "../src/index.ts";
import {
  cloudflareDelivery,
  emailLayer,
  emailModule,
  simulatedEmailMigrations,
  simulatedDelivery,
  simulatedEmails,
  siteDelivery,
} from "../src/runtime.ts";

const definition: SiteDefinition = {
  format: 4,
  name: "Tom & Asha's school",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  email: { from: "hello@school.example" },
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const editor = {
  id: "edda",
  name: "Edda",
  email: "edda@school.example",
  permissions: ["people.edit"],
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
} as const;

interface Options {
  /** Stands for Cloudflare. Without it, and without `answer`, nothing leaves the site. */
  readonly binding?: SendEmail;
  /** Stands for the site, with a provider that it brings. */
  readonly answer?: (request: Request) => Promise<Response>;
  readonly staff?: readonly StaffReader[];
}

interface Asks {
  readonly to: string;
  readonly subject?: string;
  readonly text?: string;
  readonly replyTo?: string;
  readonly unsubscribe?: string;
  readonly once?: string;
  readonly secret?: boolean;
}

/** Starts the module, and the list of problems that staff see. */
export async function openSite({ binding, answer, staff = [] }: Options = {}) {
  const outside = answer
    ? siteDelivery.pipe(
        Layer.provide(
          Site.layer({ send: answer, secret: "secret", address: "https://site.example" }),
        ),
      )
    : binding
      ? cloudflareDelivery(binding)
      : simulatedDelivery;
  const { queue, during, ask, asking, deliver, rows } = await openModules({
    definition,
    modules: [
      { ...emailModule, migrations: [...emailModule.migrations, ...simulatedEmailMigrations] },
      attentionModule([emailModule]),
    ],
    layer: Layer.merge(emailLayer, attentionLayer([emailModule])).pipe(
      Layer.provide([
        outside,
        Layer.succeed(StaffAddresses, {
          list: () => Effect.succeed(staff),
          find: (email) =>
            Effect.succeed(staff.find((one) => one.email === email) ?? { email, language: null }),
        }),
      ]),
    ),
  });
  const askAttention = asking<RpcGroup.Rpcs<typeof AttentionCalls>>();
  const deliverAll = async () => {
    for (const message of queue.splice(0)) await deliver(message);
  };

  return {
    queue,
    /** `site.email.send`, from a visitor's request or from the event or job that `run` names. */
    send: (
      { to, subject = "Hello", text = "See you soon.", ...more }: Asks,
      from: { run?: string; extension?: string } = {},
    ) => {
      const nothing = { replyTo: null, unsubscribe: null, once: null, secret: false };
      const input = { to, subject, text, ...nothing, ...more };
      return ask("email.send", input, from);
    },
    /** What Studio's first page shows an editor. */
    problems: () => askAttention("attention.list", {}, { staff: editor }),
    /** The button "Try again" beside it. */
    runAgain: (ids: readonly string[]) => ask("jobs.run_again", { ids }, { staff: editor }),
    dismiss: (ids: readonly string[]) => ask("jobs.dismiss", { ids }, { staff: editor }),
    /** What a backup of the module and of the jobs would have. */
    everythingStored: async () =>
      JSON.stringify([
        await rows("SELECT * FROM pakshi_jobs_saved"),
        await rows("SELECT * FROM pakshi_jobs_failed"),
        await rows("SELECT * FROM email_once"),
      ]),
    /** Runs one job. `false` means that the queue will bring it again. */
    deliver,
    deliverAll,
    /** Runs everything in the queue and returns what has been sent up to now. */
    emails: async () => {
      await deliverAll();
      return during(simulatedEmails(0));
    },
  };
}
