import { makeEmail } from "@pakshi/email-runtime";
import { makeForms } from "@pakshi/forms-runtime";
import {
  type FormsConfig,
  type PublishedForm,
  type SiteApi as SiteContract,
  SubmitInput,
  type SubmitResult,
} from "@repo/forms-contract";
import { handleStaff } from "@repo/staff-api";
import { makeTestInbox } from "@repo/test-inbox";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { identifyGuest, initializeGuests, issueGuest } from "./guests.ts";

interface Bindings {
  readonly DB: D1Database;
  readonly CONFIG: FormsConfig;
  readonly RUN_ID: string;
  readonly STAFF_TOKEN: string;
}

function notifications({ DB, CONFIG }: Bindings) {
  if (!CONFIG.notify) return;
  const inbox = makeTestInbox(DB);
  return { inbox, email: makeEmail(DB, inbox) };
}

function assemble(env: Bindings) {
  const delivery = notifications(env);
  const options = { db: env.DB, options: env.CONFIG };
  const forms = makeForms(delivery ? { ...options, email: delivery.email } : options);
  const initialize = Effect.gen(function* () {
    yield* initializeGuests(env.DB);
    if (delivery) {
      yield* delivery.inbox.initialize();
      yield* delivery.email.initialize();
    }
    yield* forms.initialize();
    return env.RUN_ID;
  });
  return { forms, notifications: delivery, initialize };
}

async function runSite<A>(operation: Effect.Effect<A>) {
  try {
    return await Effect.runPromise(operation);
  } catch {
    throw new Error("The Runtime could not complete the request.");
  }
}

const isFormId = Schema.is(Schema.NonEmptyString);
const decodeSubmission = Schema.decodeOption(SubmitInput);

export class SiteApi extends WorkerEntrypoint<Bindings> implements SiteContract {
  override fetch(request: Request) {
    if (request.method === "GET" && new URL(request.url).pathname === "/ready") {
      return new Response(this.env.RUN_ID, { headers: { "Cache-Control": "no-store" } });
    }
    return new Response("Not found", { status: 404 });
  }

  guest(credential?: string) {
    return runSite(issueGuest(this.env.DB, credential));
  }

  async get(formId: string): Promise<PublishedForm | null> {
    if (!isFormId(formId)) return null;
    return runSite(assemble(this.env).forms.get(formId));
  }

  async submit(
    formId: string,
    input: SubmitInput,
    credential: string | undefined,
  ): Promise<SubmitResult> {
    const guest = await runSite(identifyGuest(this.env.DB, credential));
    if (!guest) return { status: "forbidden" };
    const submission = decodeSubmission(input);
    if (!isFormId(formId) || Option.isNone(submission)) {
      return { status: "invalid", errors: { form: "Invalid submission" } };
    }
    const { forms, notifications } = assemble(this.env);
    const result = await runSite(forms.submit(formId, submission.value, guest));
    if (notifications && result.status === "accepted") {
      this.ctx.waitUntil(Effect.runPromise(notifications.email.drain()));
    }
    return result;
  }
}

export default {
  async fetch(request: Request, env) {
    try {
      return await handleStaff(request, env.STAFF_TOKEN, assemble(env));
    } catch {
      return new Response("The Runtime could not complete the request.", { status: 500 });
    }
  },
  async scheduled(_controller, env) {
    const delivery = notifications(env);
    if (delivery) await Effect.runPromise(delivery.email.drain());
  },
} satisfies ExportedHandler<Bindings>;
