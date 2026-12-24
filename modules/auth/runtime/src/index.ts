import { Email } from "@pakshi/email-service";
import {
  Caller,
  Database,
  defineModule,
  Environment,
  Invocation,
  operation,
  Secrets,
  staffOperation,
  Users,
  type InvocationServices,
  type RequestHandler,
} from "@pakshi/runtime";
import {
  AuthOptions,
  SiteUser,
  TwoStepChoice,
  VisitorChange,
  VisitorChoice,
} from "@repo/auth-contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { accountExists, openAccounts, type Visitor } from "./accounts.js";
import { openEmailFailures } from "./email-failures.js";
import { openSignIn } from "./sign-in.js";
import { migrations, privateMigrations } from "./tables.js";

const signInFor = Effect.fnUntraced(function* (options: typeof AuthOptions.Type) {
  const database = yield* Database;
  const { siteOrigin, serves } = yield* Environment;
  const email = yield* Email;
  const failures = openEmailFailures(database);
  return openSignIn({
    ...options,
    db: database.db.$client,
    origin: siteOrigin,
    serves: (origin) => Effect.runPromise(serves(origin)),
    secret: yield* (yield* Secrets).key("sign-in"),
    send: (message) =>
      Effect.runPromise(
        Effect.match(email.deliver(message), {
          onSuccess: () => null,
          onFailure: (error) => error.message,
        }),
      ),
    countFailure: (reason) => Effect.runPromise(failures.record(reason)),
  });
});

export default defineModule({
  name: "auth",
  options: AuthOptions,
  needs: [Email],
  provides: [Users],
  migrations,
  privateMigrations,
  permissions: {
    read: {
      label: {
        en: "See why sign-in emails failed",
        fr: "Voir pourquoi des e-mails de connexion ont échoué",
      },
      help: {
        en: "Shows each reason, but not who the email was for.",
        fr: "Affiche chaque raison, mais pas le destinataire de l'e-mail.",
      },
    },
    manage: {
      label: {
        en: "Turn off two-step sign-in for visitors",
        fr: "Désactiver la connexion en deux étapes des visiteurs",
      },
      help: {
        en: "For visitors who lost their authenticator and backup codes. Check who they are first.",
        fr: "Pour les visiteurs qui ont perdu leur application et leurs codes de secours. Vérifiez d'abord leur identité.",
      },
    },
    delete: {
      label: { en: "Delete visitors' accounts", fr: "Supprimer les comptes des visiteurs" },
      help: {
        en: "The account can't be brought back. Check who is asking first.",
        fr: "Le compte ne peut pas être récupéré. Vérifiez d'abord qui en fait la demande.",
      },
    },
    visitors: {
      label: {
        en: "See changes to visitors' accounts",
        fr: "Voir les changements des comptes des visiteurs",
      },
      help: {
        en: "Shows when an account was deleted or lost its two-step sign-in, and who did it.",
        fr: "Affiche quand un compte a été supprimé ou a perdu sa connexion en deux étapes, et par qui.",
      },
    },
  },
  layer: (options) =>
    Layer.effect(
      Users,
      Effect.gen(function* () {
        const signIn = yield* signInFor(options);
        return {
          current: (cookie) => Effect.promise(() => signIn.currentUser(cookie)),
          exists: accountExists(yield* Database),
        };
      }),
    ),
  make: Effect.fnUntraced(function* (options) {
    const signIn = yield* signInFor(options);
    const database = yield* Database;
    const failures = openEmailFailures(database);
    const accounts = yield* openAccounts();
    /** Better Auth's routes, under `/__pakshi/auth/`. */
    const http: RequestHandler = Effect.fnUntraced(function* (request) {
      const context = yield* Effect.context<InvocationServices>();
      const { after } = yield* Invocation;
      return yield* Effect.promise(() =>
        signIn.handle(request, {
          after: (work) => after(Effect.promise(work)),
          // If staff were first, the account is gone, which is what the visitor asked for.
          remove: (visitor: Visitor) =>
            Effect.runPromise(
              Effect.asVoid(Effect.provideContext(accounts.remove(visitor), context)),
            ),
        }),
      );
    });

    return {
      site: {
        currentUser: operation(Schema.Null, Schema.NullOr(SiteUser), () =>
          Effect.flatMap(Caller, ({ user }) => user),
        ),
      },
      http,
      studio: [failures.studio],
      schedules: [
        {
          name: "clean-up",
          cron: "0 3 * * *",
          timeZone: "UTC",
          runInPreviews: true,
          run: accounts.cleanUp,
        },
      ],
      staff: {
        turnOffTwoStep: staffOperation({
          permission: "manage",
          input: TwoStepChoice,
          output: Schema.Struct({ visitors: Schema.Int }),
          run: accounts.turnOffTwoStep,
        }),
        deleteVisitor: staffOperation({
          permission: "delete",
          input: VisitorChoice,
          output: Schema.Struct({ deleted: Schema.Boolean }),
          run: accounts.removeChosen,
        }),
        history: staffOperation({
          permission: "visitors",
          input: Schema.Struct({ before: Schema.optionalKey(Schema.Int) }),
          output: Schema.Array(VisitorChange),
          run: accounts.history,
        }),
      },
    };
  }),
});
