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
      IMAGES: ImagesBinding;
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
  readonly preview?: boolean;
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
    preview = false,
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
      images: env.IMAGES,
      moduleSecret: "one long secret for each environment",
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
        publicUrl: "https://staff.example/",
        mode: live ? "live" : "simulated",
        preview,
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
  const member = {
    id: "priya",
    email: "priya@walks.example",
    owner: false,
    permissions: ["forms.inbox.read"],
  };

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

  /** What needs a person, as Activity lists it. */
  async function problems() {
    const found = release.findStaffOperation("/api/jobs/health");
    if (!found?.run) throw new Error("The Runtime has no health check.");
    return during(release.runStaff(found.run(null), { ...visit, staff: member }));
  }

  /** What Studio shows beside the inbox. */
  async function unread() {
    const found = release.findStaffOperation("/api/studio/badges");
    if (!found?.run) throw new Error("Studio has no badges.");
    const badges = await during(release.runStaff(found.run(null), { ...visit, staff: member }));
    return Object(badges)["/inbox"];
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

  /** Lets the clock reach the next run of every schedule. */
  async function passTime() {
    await Effect.runPromise(release.tick());
    await env.DB.prepare("UPDATE jobs_schedules SET next_at = '2026-01-01T00:00:00.000Z'").run();
    await Effect.runPromise(release.tick());
    await deliver();
  }

  async function setTestInbox(available: boolean) {
    const found = release.findStaffOperation("/api/email/setTestInbox");
    if (!found?.run) throw new Error("The site has no email.");
    await during(release.runStaff(found.run({ available }), { ...visit, staff: member }));
  }

  /** What staff do under Activity. */
  async function retryJob(id: string) {
    const found = release.findStaffOperation("/api/jobs/retry");
    if (!found?.run) throw new Error("Unknown staff operation.");
    return during(release.runStaff(found.run({ id }), { ...visit, staff: member }));
  }

  return {
    get: (form: string) => invoke("forms", "get", form),
    retryJob,
    /** The IDs of the jobs that the queue holds. */
    waiting: () => queued.map(({ body }) => body.id),
    submit,
    submitRaw: (form: string, input: Json) => submitRaw(form, input, visitor),
    accept,
    upload,
    staff,
    unread,
    problems,
    download,
    issueGuest,
    visitor,
    deliver,
    runSchedule,
    passTime,
    setTestInbox,
  };
}
export type Site = Awaited<ReturnType<typeof open>>;

export async function rows(sql: string) {
  return (await env.DB.prepare(sql).all()).results;
}

export async function sentEmail(): Promise<EmailMessage[]> {
  const sent = await rows("SELECT message FROM email_private_test_messages ORDER BY id");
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

/** Counts the rows that the queries prepared through `db` read when they run again. */
export function countReads() {
  const queries: D1PreparedStatement[] = [];
  const database: Pick<D1Database, "prepare" | "batch"> = {
    prepare(query) {
      const statement = env.DB.prepare(query);
      const bind = statement.bind.bind(statement);
      statement.bind = (...values) => {
        if (/^select/iu.test(query)) queries.push(bind(...values));
        return bind(...values);
      };
      return statement;
    },
    batch: (statements) => env.DB.batch(statements),
  };
  const rowsRead = async () => {
    const results = await env.DB.batch(queries.splice(0));
    return results.reduce((total, { meta }) => total + meta.rows_read, 0);
  };
  // SAFETY: Drizzle and the migrations only prepare statements and run them in batches.
  return { db: database as D1Database, rowsRead };
}

/** Saves requests straight to the table, because submitting hundreds would be slow. */
export const fill = (form: string, count: number) =>
  env.DB.prepare(
    `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
      INSERT INTO forms_submissions
      SELECT format('%08x-0000-4000-8000-000000000000', i), ?1, 1, 'key-' || i, 'guest', '{}',
        unixepoch() * 1000 - i, NULL, 0, 0 FROM n`,
  )
    .bind(form, count)
    .run();
