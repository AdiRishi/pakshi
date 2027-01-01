import { type SiteDefinition, siteFormat } from "@repo/definition";
import { readerOf, visitorTexts } from "@repo/definition/texts";
import type { SiteEmailMessage } from "@repo/definition/wire";
import { Files } from "@repo/files";
import { files } from "@repo/files/contract";
import { filesLayer, filesModule } from "@repo/files/runtime";
import { attentionModule, runTaken, takeJobs } from "@repo/kernel";
import type { attention, jobs } from "@repo/kernel/contract";
import type { InputOf, OperationsOf } from "@repo/module/contract";
import { dispatcherOf } from "@repo/module/host";
import { ask, Bucket, defineEmail, Site, type Visitor } from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Struct from "effect/Struct";

import type { email as contract } from "../src/contract/index.ts";
import {
  type Attachment,
  Email,
  type EmailSource,
  StaffAddresses,
  type StaffReader,
} from "../src/index.ts";
import {
  cloudflareDelivery,
  emailModule,
  emailServiceLayer,
  simulatedEmailMigrations,
  simulatedDelivery,
  simulatedEmails,
  siteDelivery,
} from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

const definition: SiteDefinition = {
  format: siteFormat,
  name: "Tom & Asha's school",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  email: { from: "hello@school.example" },
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const editor = {
  id: "edda",
  name: "Edda",
  email: "edda@school.example",
  permissions: ["people.edit", "settings.edit"],
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
} as const;

type EmailOperation = OperationsOf<typeof contract>;

export const asEditor = { staff: editor };

interface Options extends Pick<Parameters<typeof openModules>[0], "inObject"> {
  readonly bucket?: R2Bucket;
  /** Stands for Cloudflare. Without it, and without `answer`, nothing leaves the site. */
  readonly binding?: Parameters<typeof cloudflareDelivery>[0];
  /** Stands for a host that sends from an address of its own. */
  readonly askSender?: Parameters<typeof cloudflareDelivery>[1];
  /** Stands for the site, with a provider that it brings. */
  readonly answer?: (request: Request) => Promise<Response>;
  readonly canReadSource?: (source: EmailSource) => boolean;
  readonly allowed?: (address: string) => boolean;
  readonly staff?: readonly StaffReader[];
  /** Use the kernel queue and retry schedule instead of collecting deliveries by hand. */
  readonly clock?: { now: number };
}

type Send = InputOf<typeof contract, "send">;
type Asks = Pick<Send, "to"> & Partial<Send> & { readonly text?: string };

const en = {
  sent: "Order {number} is on its way",
  heading: "It's on its way",
  text: "We have sent order {number}.",
  track: "See where it is",
  code: "Your code",
} as const;
const words = visitorTexts("test", { en, fr: en, hi: en, mfe: en, ar: en });

export const parcel = defineEmail({
  id: "accounts.parcel",
  title: "A parcel",
  when: "When a parcel leaves.",
  says: words,
  texts: { subject: "sent", heading: "heading", opening: "text", button: "track" },
  labels: { number: "Number" },
  write: ({ number }: { readonly number: string }) => ({
    values: { number },
    url: `https://track.example/${number}`,
    parts: [{ table: [], total: ["Total", "£12"] }],
  }),
  example: Effect.succeed({ number: "ORD-2027-1001282" }),
});
const code = defineEmail({
  id: "accounts.code",
  title: "A code",
  when: "When somebody signs in.",
  isAboutSafety: true,
  says: words,
  texts: { subject: "code", heading: "code", opening: "code" },
  labels: {},
  write: () => ({ values: {}, parts: [] }),
  example: Effect.succeed({}),
});
export const readMedia = (ids: readonly string[]) =>
  ask(files, "lookup", { ids, sight: { theirs: [], others: [] } }).pipe(Effect.orDie);

export const saveMap = Effect.gen(function* () {
  const bytes = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
  );
  const files = yield* Files;
  const id = yield* files.save(new File([bytes], "map.png", { type: "image/png" }), {
    image: true,
  });
  yield* files.keep([{ id, alt: {} }]);
  return id;
});

const room = { places: 10, left: Infinity };
export const takeDue = takeJobs({
  secret: room,
  pakshi: room,
  site: room,
  both: room,
  services: room,
});

/** Starts the module, and the list of problems that staff see. */
export async function openSite({
  binding,
  askSender,
  answer,
  staff = [],
  allowed = () => true,
  canReadSource = () => false,
  clock,
  bucket = env.FILES,
  inObject,
}: Options = {}) {
  const email = emailModule(() => [parcel, code], {
    canReadSource: (source) => Effect.succeed(canReadSource(source)),
    readMedia,
    stillAllowed: ({ email }) => Effect.sync(() => allowed(email)),
  });
  const scheduled = Effect.gen(function* () {
    const jobs = dispatcherOf([], email.work);
    while (true) {
      const due = yield* takeDue;
      for (const job of due) yield* runTaken(job, jobs.run);
      if (!due.length) return;
    }
  });

  const outside = answer
    ? siteDelivery.pipe(
        Layer.provide(Site.layer({ send: answer, address: "https://site.example" })),
      )
    : binding
      ? cloudflareDelivery(binding, askSender)
      : simulatedDelivery;
  const site = await openModules({
    definition,
    ...(inObject && { inObject }),
    ...(clock && { clock, beforeSending: () => false as const }),
    modules: [
      filesModule,
      email,
      { id: "email-simulation", migrations: simulatedEmailMigrations },
      attentionModule([email]),
    ],
    layer: emailServiceLayer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          outside,
          Layer.succeed(StaffAddresses, {
            list: (permission, email) =>
              Effect.succeed(
                staff.filter(
                  (one) =>
                    (!email || one.email === email) &&
                    (!permission || one.permissions?.includes(permission)),
                ),
              ),
            find: (email) =>
              Effect.succeed(
                staff.find((one) => one.email === email) ?? {
                  email,
                  language: null,
                  permissions: null,
                },
              ),
          }),
          filesLayer({ bucket, secret: Redacted.make("secret") }),
          Layer.succeed(Bucket, bucket),
        ),
      ),
    ),
  });
  const { queue, during, ask, asking, deliver, release, runJob, rows } = site;
  const askAttention = asking<OperationsOf<typeof attention | typeof jobs>>();
  const deliverAll = async () => {
    if (clock) return during(scheduled);
    for (const message of queue.splice(0)) await deliver(message);
  };

  return {
    queue,
    rows,
    inObject: site.inObject,
    stopSending: () => release(Struct.omit(definition, ["email"])),
    backUp: async () => {
      const restore = await site.backUp(["email_simulated"], { runAfterwards: true });
      return async () => {
        await restore();
        for (const table of email.backup?.without ?? []) await rows(`DELETE FROM "${table}"`);
      };
    },
    retainFor: (archiveDays: number) =>
      release({ ...definition, email: { from: "hello@school.example", archiveDays } }),
    runJob,
    changeLanguages: (languages: SiteDefinition["languages"]) =>
      release({ ...definition, languages }),
    changeSender: (from: string) => release({ ...definition, email: { from } }),
    publishMessages: (
      messages: Readonly<Record<string, SiteEmailMessage>>,
      name = definition.name,
    ) =>
      release({
        ...definition,
        name,
        languages: ["en", "fr"],
        email: { from: "hello@school.example", messages },
      }),
    /** `site.system.email.send`, from a visitor's request or from the event or job that `run` names. */
    send: (
      { to, subject = "Hello", text = "See you soon.", ...more }: Asks,
      from: { run?: string; extension?: string; browser?: Visitor } = {},
    ) => {
      const nothing = { replyTo: null, unsubscribe: null, once: null, secret: false };
      const input = { to, subject, parts: [{ text }], ...nothing, ...more };
      return ask("email.send", input, from);
    },
    during,
    /** What another module does when a parcel leaves. */
    tell: ({
      to,
      number,
      language = "en",
      attachments = [],
    }: {
      readonly to: string;
      readonly number: string;
      readonly language?: string;
      readonly attachments?: readonly Attachment[];
    }) =>
      during(
        Effect.flatMap(Email, ({ tell }) =>
          tell(
            parcel,
            { number },
            { to, reader: readerOf(language, {}), secret: false, attachments },
          ),
        ),
      ),
    /** What Studio asks for. */
    ask,
    asStaff: asking<EmailOperation>(),
    /** What Studio's first page shows an editor. */
    problems: () => askAttention("attention.list", {}, { staff: editor }),
    /** The button "Try again" beside it. */
    runAgain: (ids: readonly string[]) => ask("jobs.run_again", { ids }, { staff: editor }),
    dismiss: (ids: readonly string[]) => ask("jobs.dismiss", { ids }, { staff: editor }),
    /** Runs one job. `false` means that there will be another attempt. */
    deliver,
    deliverAll,
    /** Runs everything in the queue and returns what has been sent up to now. */
    emails: async () => {
      await deliverAll();
      return during(simulatedEmails(0));
    },
  };
}
