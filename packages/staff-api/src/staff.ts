import type { makeEmail } from "@pakshi/email-runtime";
import type { makeForms } from "@pakshi/forms-runtime";
import { Draft, PublishInput } from "@repo/forms-contract";
import type { makeTestInbox } from "@repo/test-inbox";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

interface StaffServices {
  readonly initialize: Effect.Effect<string, { readonly message: string }>;
  readonly forms: Pick<
    ReturnType<typeof makeForms>,
    "draft" | "saveDraft" | "publish" | "list" | "open"
  >;
  readonly notifications:
    | {
        readonly email: Pick<ReturnType<typeof makeEmail>, "retry">;
        readonly inbox: Pick<ReturnType<typeof makeTestInbox>, "setAvailable" | "list"> | undefined;
      }
    | undefined;
}

const decodeDraft = Schema.decodeEffect(Schema.fromJsonString(Draft));
const decodePublish = Schema.decodeEffect(Schema.fromJsonString(PublishInput));
const decodeAvailability = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ available: Schema.Boolean })),
);
const decodeId = Schema.decodeEffect(Schema.StringFromUriComponent);

function authorized(request: Request, token: string | undefined) {
  if (!token?.trim()) return false;
  const encoder = new TextEncoder();
  const expected = encoder.encode(`Bearer ${token}`);
  const supplied = encoder.encode(request.headers.get("Authorization") ?? "");
  return expected.length === supplied.length && crypto.subtle.timingSafeEqual(expected, supplied);
}

const notFound = () => new Response("Not found", { status: 404 });

function result<A>(value: A | null) {
  return value === null ? notFound() : Response.json(value);
}

const route = Effect.fnUntraced(function* (
  request: Request,
  { initialize, forms, notifications }: StaffServices,
) {
  const { method } = request;
  const { pathname } = new URL(request.url);
  const body = Effect.promise(() => request.text());
  if (pathname === "/initialize" && method === "POST") {
    return yield* Effect.match(initialize, {
      onSuccess: (runId) => new Response(runId),
      onFailure: (error) => new Response(error.message, { status: 400 }),
    });
  }
  if (pathname === "/submissions" && method === "GET") {
    return Response.json(yield* forms.list());
  }
  if (pathname === "/test-inbox" && notifications?.inbox) {
    if (method === "GET") return Response.json(yield* notifications.inbox.list());
    if (method === "PUT") {
      const settings = yield* decodeAvailability(yield* body);
      yield* notifications.inbox.setAvailable(settings.available);
      return Response.json(settings);
    }
  }

  const [, resource, id, action, extra] = pathname.split("/");
  if (!id || extra !== undefined) return notFound();
  if (resource === "submissions") {
    const receipt = yield* decodeId(id);
    if (action === undefined && method === "GET") return result(yield* forms.open(receipt));
    if (action === "retry" && method === "POST" && notifications) {
      return Response.json({ retried: yield* notifications.email.retry(receipt) });
    }
  }
  if (resource === "forms") {
    const name = yield* decodeId(id);
    if (action === "draft" && method === "GET") return result(yield* forms.draft(name));
    if (action === "draft" && method === "PUT") {
      const draft = yield* decodeDraft(yield* body);
      return result(yield* forms.saveDraft(name, draft));
    }
    if (action === "publish" && method === "POST") {
      const input = yield* decodePublish(yield* body);
      return result(yield* forms.publish(name, input));
    }
  }
  return notFound();
});

export async function handleStaff(
  request: Request,
  token: string | undefined,
  services: () => StaffServices,
) {
  if (!authorized(request, token)) {
    return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }
  const response = await Effect.runPromise(
    Effect.match(route(request, services()), {
      onSuccess: (response) => response,
      onFailure: () => new Response("Invalid request", { status: 400 }),
    }),
  );
  response.headers.set("Cache-Control", "no-store");
  return response;
}
