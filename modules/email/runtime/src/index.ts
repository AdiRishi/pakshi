import { Email, EmailError } from "@pakshi/email-service";
import {
  Database,
  defineJob,
  defineModule,
  Environment,
  handleJob,
  JobRefused,
  Jobs,
  operation,
  Secrets,
  staffOperation,
} from "@pakshi/runtime";
import { EmailAddress, EmailMessage } from "@repo/email-contract";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { sendWithCloudflare } from "./cloudflare.js";
import { migrations, openTestInbox, privateMigrations } from "./test-inbox.js";

const Deliver = defineJob("deliver", EmailMessage);

const decode = Schema.decodeUnknownEffect(EmailMessage, { onExcessProperty: "error" });
const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();

/** Names the fields only, because the message of an issue can repeat an address. */
function refuse({ issue }: Schema.SchemaError) {
  const fields = new Set(
    formatIssue(issue).issues.flatMap(({ path }) =>
      (path ?? []).slice(0, 1).map((field) => String(field instanceof Object ? field.key : field)),
    ),
  );
  const check = fields.size ? ` Check ${[...fields].join(", ")}.` : "";
  return new EmailError({
    message: "Email does not accept this message." + check,
    permanent: true,
  });
}

const makeDeliver = Effect.gen(function* () {
  const { mode } = yield* Environment;
  if (mode === "simulated") return openTestInbox(yield* Database).deliver;
  const from = yield* (yield* Secrets).get(
    "FROM",
    EmailAddress,
    "an address of a domain that is set up in Cloudflare Email Service",
  );
  return sendWithCloudflare(env.EMAIL, from);
});

export default defineModule({
  name: "email",
  options: Schema.Struct({}),
  provides: [Email],
  migrations,
  privateMigrations,
  permissions: {
    test: {
      label: { en: "Use the test inbox", fr: "Utiliser la boîte de test" },
      help: {
        en: "Read and empty the email that a preview would have sent. It can hold sign-in codes.",
        fr: "Lire et vider les e-mails qu'un aperçu aurait envoyés. Ils peuvent contenir des codes de connexion.",
      },
    },
  },
  layer: () =>
    Layer.effect(
      Email,
      Effect.gen(function* () {
        const jobs = yield* Jobs;
        const deliver = yield* makeDeliver;
        return {
          send: (message) => jobs.send(Deliver, message),
          save: (message) => jobs.save(Deliver, message),
          deliver: (message) =>
            decode(message).pipe(Effect.mapError(refuse), Effect.flatMap(deliver)),
        };
      }),
    ),
  make: Effect.fnUntraced(function* () {
    const email = yield* Email;
    const testInbox = openTestInbox(yield* Database);
    return {
      site: {
        send: operation(EmailMessage, Schema.Null, (message) =>
          Effect.as(email.send(message), null),
        ),
      },
      jobs: [
        handleJob(Deliver, ({ payload }) =>
          Effect.mapError(email.deliver(payload), (error) =>
            error.permanent ? new JobRefused({ message: error.message }) : error,
          ),
        ),
      ],
      staff: {
        testInbox: staffOperation({
          permission: "test",
          input: Schema.Null,
          output: Schema.Array(EmailMessage),
          run: () => testInbox.list,
        }),
        clearTestInbox: staffOperation({
          permission: "test",
          input: Schema.Null,
          output: Schema.Null,
          run: () => Effect.as(testInbox.clear, null),
        }),
        setTestInbox: staffOperation({
          permission: "test",
          input: Schema.Struct({ available: Schema.Boolean }),
          output: Schema.Null,
          run: ({ available }) => Effect.as(testInbox.setAvailable(available), null),
        }),
      },
    };
  }),
});
