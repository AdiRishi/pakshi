import { Email, type EmailMessage } from "@pakshi/email-service";
import { Database, defineModule, operation } from "@pakshi/runtime";
import type { Json } from "@repo/protocol";
import { openRelease, type JobMessage } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import email from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
      IMAGES: ImagesBinding;
    }
  }
}

const confirmation = {
  to: "sam@example.com",
  replyTo: "desk@clinic.example",
  subject: "Your visit is confirmed",
  text: "See you on Monday.",
  html: "<p>See you on <b>Monday</b>.</p>",
} satisfies EmailMessage;

/** A module that uses the service: it saves a visit with its email, or sends a code at once. */
const visits = defineModule({
  name: "visits",
  options: Schema.Struct({}),
  needs: [Email],
  migrations: [["CREATE TABLE visits_booked (id TEXT PRIMARY KEY) STRICT"]],
  make: Effect.fnUntraced(function* () {
    const { db, batch } = yield* Database;
    const mail = yield* Email;
    return {
      site: {
        book: operation(
          Schema.String,
          Schema.Null,
          Effect.fnUntraced(function* (id) {
            yield* batch([
              db.run(sql`INSERT INTO visits_booked VALUES (${id})`),
              yield* mail.save(confirmation),
            ]);
            return null;
          }),
        ),
        code: operation(Schema.String, Schema.Null, (code) =>
          Effect.as(
            mail.deliver({ to: "sam@example.com", subject: "Your code", text: code }),
            null,
          ),
        ),
        // A module in plain JavaScript, or one that spreads a visitor's input, can pass anything.
        now: operation(Schema.Any, Schema.Json, (message) =>
          mail.deliver(message).pipe(
            Effect.as("sent"),
            Effect.catch(({ message, permanent }) => Effect.succeed({ message, permanent })),
          ),
        ),
      },
    };
  }),
});

const from = { PAKSHI_EMAIL_FROM: "desk@clinic.example" };

async function open({ live = false, secrets = from }: { live?: boolean; secrets?: object } = {}) {
  let queued: JobMessage[] = [];
  const release = await Effect.runPromise(
    openRelease({
      db: env.DB,
      files: env.FILES,
      limiter: env.LIMITER,
      images: env.IMAGES,
      moduleSecret: "one long secret for each environment",
      secrets: { ...secrets },
      queue: {
        send: async (message) => void queued.push(message),
        sendBatch: async (messages) => void queued.push(...messages.map(({ body }) => body)),
      },
      environment: {
        id: "clinic",
        siteOrigin: "https://clinic.example",
        publicUrl: "https://staff.example/",
        mode: live ? "live" : "simulated",
        preview: false,
        release: null,
      },
      site: { handlers: [], schedules: [] },
      modules: [
        { module: visits, options: {} },
        { module: email, options: {} },
      ],
    }),
  );
  await Effect.runPromise(release.prepare({ hides: false }));
  const visit = { callSite: null };
  async function during<A>(run: (visit: Parameters<typeof release.invoke>[1]) => Promise<A>) {
    const later: Promise<unknown>[] = [];
    const result = await run({ ...visit, waitUntil: (work) => void later.push(work) });
    await Promise.all(later);
    return result;
  }
  const invoke = (module: string, operation: string, input: Json) =>
    during((visit) => Effect.runPromise(release.invoke({ module, operation, input }, visit)));
  const staff = async (path: string, input: Json) => {
    const found = release.findStaffOperation(path);
    if (!found?.run) throw new Error("Unknown staff operation.");
    const member = { id: "mara", email: null, owner: true, permissions: [] };
    const work = found.run(input);
    return during((visit) =>
      Effect.runPromise(release.runStaff(work, { ...visit, staff: member })),
    );
  };
  /** One attempt of everything in the queue. `false` asks Cloudflare for another. */
  async function attempt() {
    const taken = queued;
    queued = [];
    const results = [];
    for (const body of taken)
      results.push(
        await during((visit) =>
          Effect.runPromise(release.deliver({ body, attempts: 1, dead: false }, visit)),
        ),
      );
    return results;
  }
  return {
    send: (message: EmailMessage) =>
      invoke("email", "send", { ...message, to: [message.to].flat() }),
    invoke,
    attempt,
    inbox: () => staff("/api/email/testInbox", null),
    clear: () => staff("/api/email/clearTestInbox", null),
    setAvailable: (available: boolean) => staff("/api/email/setTestInbox", { available }),
    failures: async () => (await env.DB.prepare("SELECT * FROM jobs_failures").all()).results,
  };
}

/** Stands in for Cloudflare Email Service, which only sends from a deployed Worker. */
function cloudflare(code?: string) {
  const sent: EmailMessageBuilder[] = [];
  const binding = {
    async send(message: EmailMessageBuilder) {
      if (code) throw Object.assign(new Error("sam@example.com was refused"), { code });
      sent.push(message);
      return { messageId: "1" };
    },
  };
  Object.assign(env, { EMAIL: binding });
  return sent;
}

it("queues the site's email and shows it in the test inbox", async () => {
  const site = await open();
  await site.send(confirmation);
  expect(await site.inbox()).toEqual([]);
  expect(await site.attempt()).toEqual([true]);
  expect(await site.inbox()).toEqual([{ ...confirmation, to: ["sam@example.com"] }]);
  await site.clear();
  expect(await site.inbox()).toEqual([]);
});

it("sends from the operator's address to every recipient through Cloudflare", async () => {
  const sent = cloudflare();
  const site = await open({ live: true });
  await site.send({ ...confirmation, to: ["sam@example.com", "desk@clinic.example"] });
  await site.attempt();
  expect(sent).toEqual([
    {
      ...confirmation,
      from: "desk@clinic.example",
      to: ["sam@example.com", "desk@clinic.example"],
    },
  ]);
  expect(await site.inbox()).toEqual([]);
});

it("keeps a temporary failure in the queue and stops at once after a refusal", async () => {
  cloudflare("E_RATE_LIMIT_EXCEEDED");
  const busy = await open({ live: true });
  await busy.send(confirmation);
  expect(await busy.attempt()).toEqual([false]);
  expect(await busy.failures()).toMatchObject([
    {
      status: "retrying",
      error: "Cloudflare Email Service could not send the email (E_RATE_LIMIT_EXCEEDED).",
    },
  ]);

  cloudflare("E_RECIPIENT_SUPPRESSED");
  const refused = await open({ live: true });
  await refused.send(confirmation);
  expect(await refused.attempt()).toEqual([true]);
  const failures = await refused.failures();
  expect(failures).toContainEqual(
    expect.objectContaining({
      status: "failed",
      error: "Cloudflare stopped sending to this recipient after a bounce or a complaint.",
    }),
  );
});

it("names the sender setting when Cloudflare only lets it email verified addresses", async () => {
  cloudflare("E_RECIPIENT_NOT_ALLOWED");
  const site = await open({ live: true });
  await site.send(confirmation);
  expect(await site.attempt()).toEqual([true]);
  expect(await site.failures()).toContainEqual(
    expect.objectContaining({
      status: "failed",
      error: expect.stringContaining("PAKSHI_EMAIL_FROM"),
    }),
  );
});

it("sends a module's email only if the change it follows was committed", async () => {
  const site = await open();
  await site.invoke("visits", "book", "monday");
  await expect(site.invoke("visits", "book", "monday")).rejects.toThrow("UNIQUE");
  await site.attempt();
  expect(await site.inbox()).toEqual([confirmation]);
});

it.each([
  { problem: "two addresses in one", change: { to: "ada@a.example, bob@b.example" }, field: "to" },
  { problem: "no recipient", change: { to: [] }, field: "to" },
  {
    problem: "an extra header",
    change: { subject: "Code\r\nBcc: eve@e.example" },
    field: "subject",
  },
  { problem: "another sender", change: { from: "eve@e.example" }, field: "from" },
  { problem: "a hidden recipient", change: { bcc: "eve@e.example" }, field: "bcc" },
])("refuses a direct message with $problem and repeats no address", async ({ change, field }) => {
  const sent = cloudflare();
  const refusal = {
    message: `Email does not accept this message. Check ${field}.`,
    permanent: true,
  };
  for (const live of [true, false]) {
    const site = await open({ live });
    const code = { to: "sam@example.com", subject: "Your code", text: "904512" };
    expect(await site.invoke("visits", "now", { ...code, ...change })).toEqual(refusal);
    expect(await site.inbox()).toEqual([]);
  }
  expect(sent).toEqual([]);
});

it.each([null, "x"])("refuses %j, which has no fields to check", async (message) => {
  const site = await open({ live: true });
  expect(await site.invoke("visits", "now", message)).toEqual({
    message: "Email does not accept this message.",
    permanent: true,
  });
});

it("delivers a code before it answers and leaves no copy of it behind", async () => {
  const sent = cloudflare();
  const site = await open({ live: true });
  await site.invoke("visits", "code", "904512");
  expect(sent).toMatchObject([{ text: "904512" }]);
  expect(await site.attempt()).toEqual([]);
  for (const table of ["jobs_saved", "jobs_failures", "email_private_test_messages"]) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${table}`).all();
    expect(results).toEqual([]);
  }
  cloudflare("E_INTERNAL_SERVER_ERROR");
  const down = await open({ live: true });
  await expect(down.invoke("visits", "code", "904512")).rejects.toThrow("could not send the email");
});

it.each([
  {
    problem: "an address with a name",
    message: { ...confirmation, to: "Sam <sam@example.com>" },
    field: "to",
  },
  { problem: "no recipient", message: { ...confirmation, to: [] }, field: "to" },
  {
    problem: "more recipients than Cloudflare accepts",
    message: { ...confirmation, to: Array.from({ length: 51 }, (_, i) => `p${i}@example.com`) },
    field: "to",
  },
  {
    problem: "a line break in the subject",
    message: { ...confirmation, subject: "Hi\r\nBcc: x" },
    field: "subject",
  },
])("tells the site's author about $problem", async ({ message, field }) => {
  const site = await open();
  await expect(site.invoke("email", "send", message)).rejects.toThrow(field);
  expect(await site.attempt()).toEqual([]);
});

it.each([{}, { PAKSHI_EMAIL_FROM: "Clinic" }])(
  "stops a live release without a usable sender and names the setting",
  async (secrets) => {
    await expect(open({ live: true, secrets })).rejects.toThrow(
      "Set PAKSHI_EMAIL_FROM to an address of a domain that is set up in Cloudflare Email Service.",
    );
  },
);
