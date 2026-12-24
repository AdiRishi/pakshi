import email from "@pakshi/email-runtime";
import type { EmailMessage } from "@repo/email-contract";
import type {
  FormsOptions,
  SubmitInput,
  SubmitResult,
  UploadInput,
  UploadResult,
} from "@repo/forms-contract";
import type { ModuleOperations } from "@repo/forms-contract/staff";
import type { Json } from "@repo/protocol";
import { openRelease, type JobMessage } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";

import forms from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
    }
  }
}

type InputOf<Operation> = Operation extends { input?: (input: infer Input) => void }
  ? Input
  : never;
type OutputOf<Operation> = Operation extends { output?: infer Output } ? Output : never;

interface Options {
  readonly db?: D1Database;
  readonly files?: Pick<R2Bucket, "put" | "get" | "delete">;
  readonly limiter?: RateLimit;
  readonly live?: boolean;
  readonly secrets?: Readonly<Record<string, string>>;
  readonly withEmail?: boolean;
}

const maxAttempts = 3;

/** Opens a release of a site with these forms, as its visitors, staff and queue see it. */
export async function open(
  options: FormsOptions,
  {
    db = env.DB,
    files = env.FILES,
    limiter = env.LIMITER,
    live = false,
    secrets = {},
    withEmail = true,
  }: Options = {},
) {
  let queued: { body: JobMessage; attempts: number }[] = [];
  const send = async (body: JobMessage) => void queued.push({ body, attempts: 1 });
  const release = await Effect.runPromise(
    openRelease({
      db,
      files,
      limiter,
      secrets,
      queue: {
        send,
        sendBatch: async (messages) => {
          for (const { body } of messages) await send(body);
        },
      },
      environment: {
        id: "walks",
        siteOrigin: "https://walks.example",
        mode: live ? "live" : "simulated",
        preview: false,
        release: null,
      },
      site: { handlers: [], schedules: [] },
      modules: [
        {
          module: forms,
          options: { ...options },
        },
        ...(withEmail ? [{ module: email, options: {} }] : []),
      ],
    }),
  );
  await Effect.runPromise(release.prepare({ hides: false }));

  let later: Promise<unknown>[] = [];
  const visit = { waitUntil: (work: Promise<unknown>) => void later.push(work), callSite: null };
  async function during<A>(work: Effect.Effect<A, Error>) {
    try {
      return await Effect.runPromise(work);
    } finally {
      const waiting = later;
      later = [];
      await Promise.all(waiting);
    }
  }

  const invoke = async <Result>(
    module: string,
    operation: string,
    input: Json,
    credentials: { guest?: string; address?: string } = {},
  ) => {
    const result = await during(release.invoke({ module, operation, input, credentials }, visit));
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as Result;
  };
  const member = { id: "priya", email: "priya@walks.example", owner: false };

  async function staff<Name extends keyof ModuleOperations>(
    operation: Name,
    input: InputOf<ModuleOperations[Name]>,
  ) {
    const found = release.findStaffOperation(`/api/forms/${operation}`);
    if (!found?.run) throw new Error("Unknown staff operation.");
    const json: Json = JSON.parse(JSON.stringify(input));
    const result = await during(release.runStaff(found.run(json), { ...visit, staff: member }));
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as OutputOf<ModuleOperations[Name]>;
  }

  async function download(name: "export" | "attachment", query: Record<string, string>) {
    const found = release.findStaffOperation("/api/forms/" + name);
    if (!found?.raw) throw new Error("Unknown staff request.");
    const url = `https://staff/api/forms/${name}?${new URLSearchParams(query).toString()}`;
    return during(release.runStaff(found.raw(new Request(url)), { ...visit, staff: member }));
  }

  const issueGuest = () => invoke<string>("guests", "issue", { credential: null });
  const visitor = await issueGuest();

  const submitRaw = (form: string, input: Json, guest?: string, address?: string) =>
    invoke<SubmitResult>(
      "forms",
      "submit",
      { form, input },
      { ...(guest && { guest }), ...(address && { address }) },
    );
  const submit = (form: string, input: SubmitInput, guest = visitor, address?: string) =>
    submitRaw(form, JSON.parse(JSON.stringify(input)), guest, address);

  async function accept(form: string, input: SubmitInput, guest?: string) {
    const result = await submit(form, input, guest);
    if (result.status !== "accepted") throw new Error(JSON.stringify(result));
    return result.receipt;
  }

  async function upload(
    form: string,
    input: UploadInput,
    request: Request,
    guest = visitor,
  ): Promise<UploadResult> {
    const url = new URL("https://runtime/upload/" + form);
    url.searchParams.set("input", JSON.stringify(input));
    const response = await during(
      release.request("forms", new Request(url, request), { ...visit, credentials: { guest } }),
    );
    return response.json();
  }

  /** Runs every waiting job until it succeeds or the queue gives up on it. */
  async function deliver() {
    while (queued.length) {
      const taken = queued;
      queued = [];
      for (const { body, attempts } of taken) {
        const dead = attempts > maxAttempts;
        const done = await during(release.deliver({ body, attempts, dead }, visit));
        if (!done && !dead) queued.push({ body, attempts: attempts + 1 });
      }
    }
  }

  async function runSchedule() {
    await send({
      environment: "walks",
      id: crypto.randomUUID(),
      module: "forms",
      name: "schedule:delete-old-requests",
      payload: { scheduledAt: new Date().toISOString(), manual: false },
    });
    await deliver();
    const failures = await rows("SELECT error FROM jobs_failures");
    return failures.map(({ error }) => error);
  }

  async function setTestInbox(available: boolean) {
    const found = release.findStaffOperation("/api/email/setTestInbox");
    if (!found?.run) throw new Error("The site has no email.");
    await during(release.runStaff(found.run({ available }), { ...visit, staff: member }));
  }

  return {
    get: (form: string) => invoke("forms", "get", form),
    submit,
    submitRaw: (form: string, input: Json) => submitRaw(form, input, visitor),
    accept,
    upload,
    staff,
    download,
    issueGuest,
    visitor,
    deliver,
    runSchedule,
    setTestInbox,
  };
}
export type Site = Awaited<ReturnType<typeof open>>;

export async function rows(sql: string) {
  return (await env.DB.prepare(sql).all()).results;
}

export async function sentEmail(): Promise<EmailMessage[]> {
  const sent = await rows("SELECT message FROM email_test_messages ORDER BY id");
  return sent.map(({ message }) => JSON.parse(String(message)));
}

/** Runs `change` just before the first new row of `table`, as another request could. */
export function beforeWrite<A>(table: string, change: () => Promise<A>) {
  let writing = false;
  const database: Pick<D1Database, "prepare" | "batch"> = {
    prepare(query) {
      writing ||= query.startsWith(`insert into "${table}"`);
      return env.DB.prepare(query);
    },
    async batch<Row>(statements: D1PreparedStatement[]) {
      if (writing) {
        writing = false;
        await change();
      }
      return env.DB.batch<Row>(statements);
    },
  };
  // SAFETY: Drizzle and the migrations only prepare statements and run them in batches.
  return database as D1Database;
}
