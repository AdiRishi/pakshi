import { emailHistory, makeEmail } from "@pakshi/email-runtime";
import { makeForms } from "@pakshi/forms-runtime";
import { checkEmail, cloudflareEmail, InvalidEmail } from "@repo/email-provider";
import {
  type FormsConfig,
  type PublishedForm,
  type SiteApi as SiteContract,
  SubmitInput,
  type SubmitResult,
} from "@repo/forms-contract";
import { handleStaff, type StaffBindings } from "@repo/staff-api";
import { initializeStaff } from "@repo/staff-directory";
import { serveStudio } from "@repo/studio-assets";
import { makeTestInbox } from "@repo/test-inbox";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { identifyGuest, initializeGuests, issueGuest } from "./guests.ts";

interface Bindings extends StaffBindings {
  readonly CONFIG: FormsConfig;
  readonly RUN_ID: string;
  readonly STAFF_ORIGIN?: string;
  readonly MODE?: string;
  readonly EMAIL?: SendEmail;
  readonly EMAIL_FROM?: string;
  readonly EMAIL_TO?: string;
  readonly EMAIL_DESTINATION?: string;
}

const hasSender = Schema.is(Schema.Struct({ send: Schema.declare(Predicate.isFunction) }));

function notifications(env: Bindings) {
  const route = checkEmail({
    mode: env.MODE,
    notify: env.CONFIG.notify,
    email: { from: env.EMAIL_FROM, to: env.EMAIL_TO, destination: env.EMAIL_DESTINATION },
  });
  if (!route) return;
  if (route === "simulated") {
    const inbox = makeTestInbox(env.DB);
    return { inbox, email: makeEmail(env.DB, inbox) };
  }
  if (!hasSender(env.EMAIL)) {
    throw new InvalidEmail("Connect Cloudflare Email Service for forms.notify.");
  }
  return { inbox: undefined, email: makeEmail(env.DB, cloudflareEmail(env.EMAIL, route)) };
}

function assemble(env: Bindings) {
  const delivery = notifications(env);
  const forms = makeForms({
    db: env.DB,
    options: env.CONFIG,
    email: delivery?.email ?? emailHistory(env.DB),
  });
  const initialize = Effect.gen(function* () {
    yield* initializeGuests(env.DB);
    if (env.STAFF_PROJECT) yield* Effect.promise(() => initializeStaff(env.DB));
    if (delivery) {
      if (delivery.inbox) yield* delivery.inbox.initialize();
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
  override fetch(request: Request): Response | Promise<Response> {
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

export default class Runtime extends SiteApi {
  async ready() {
    return this.env.RUN_ID;
  }

  override async fetch(request: Request) {
    try {
      const { STAFF_PROJECT: project, STAFF_ORIGIN: origin } = this.env;
      if (project) {
        const url = new URL(request.url);
        const allowed = origin
          ? url.origin === origin
          : project === "local" && url.hostname === "127.0.0.1" && url.protocol === "http:";
        if (!allowed) return new Response("Forbidden", { status: 403 });
        if (url.pathname === "/studio" || url.pathname.startsWith("/studio/")) {
          const asset = serveStudio(request);
          if (asset) return asset;
        }
      }
      return await handleStaff(request, this.env, () => assemble(this.env));
    } catch (error) {
      if (error instanceof InvalidEmail) return new Response(error.message, { status: 400 });
      return new Response("The Runtime could not complete the request.", { status: 500 });
    }
  }

  override scheduled() {
    return this.drain();
  }

  async drain() {
    const delivery = notifications(this.env);
    if (delivery) await Effect.runPromise(delivery.email.drain());
  }
}
