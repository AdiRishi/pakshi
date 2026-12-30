import { strictly } from "@repo/definition/schema";
import { handlerName, invoiceAuthority, type SiteInvoiceProvider } from "@repo/definition/wire";
import { RetryJob, Settings, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { type Document, InvoiceAnswer } from "../contract/index.ts";

const readAnswer = Schema.decodeUnknownEffect(InvoiceAnswer, strictly);

export const askAuthority = Effect.fnUntraced(
  function* (provider: SiteInvoiceProvider, request: { submission: string; document?: Document }) {
    const { get } = yield* Settings;
    const secrets = yield* Effect.all(
      Object.fromEntries(
        Object.keys(provider.secrets).map(
          (name) => [name, Effect.map(get(name), Redacted.value)] as const,
        ),
      ),
    );
    const site = yield* Site;
    const reply = yield* site
      .run(handlerName("provider", invoiceAuthority(provider)), { request, secrets })
      .pipe(Effect.timeout("5 seconds"));
    const answer = yield* readAnswer(reply);
    const fields =
      answer.status === "accepted"
        ? [answer.registration.number, answer.registration.code]
        : answer.status === "rejected"
          ? [answer.reason]
          : [];
    if (
      fields.some(
        (field) => field !== undefined && (!field.trim() || Object.values(secrets).includes(field)),
      )
    )
      return yield* Effect.fail("Invalid registration");
    return answer;
  },
  Effect.mapError(
    () => new RetryJob({ message: "Check the invoice provider connection and try again." }),
  ),
);
